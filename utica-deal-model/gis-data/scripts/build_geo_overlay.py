#!/usr/bin/env python3
"""
Builds the Geo overlay layer by tracing the red, yellow and green zones off
map images and placing them on the map with township corners.

    python3 gis-data/scripts/build_geo_overlay.py build \
        gis-data/source \
        gis-data/base/Utica_Area_Townships_Only_2025.geojson \
        gis-data/layers/Geo_Overlay_EPSG4326.geojson

Needs Pillow and numpy only.

Sources. One entry in SOURCES per map image in the source directory; every
feature carries its map's MAP label.
- `geo_overlay.webp`: a section-grid map of Paris (Stark), West (Columbiana),
  Brown, Augusta and Washington (Carroll) townships with diagonal red, yellow
  and green bands. No title or legend.
- `geo_overlay_aoi2.webp`: EMF Geoscience, Grey Rock AOI #2 (Southern AOI),
  green-yellow-red map based on the Big Lime 2nd order residual (BL2OR),
  14 April 2025. Union, Mill, Rush, Perry (Tuscarawas) and Washington
  (Guernsey) townships. Rendered from the PDF at 100 dpi and cropped to the
  map frame, so the north arrow and scale bar (green and red) are left out.
- `geo_overlay_aoi3.webp`: EMF Geoscience, Grey Rock AOI 3, the same map type,
  11 August 2026. Rumley, Archer, German, Green and Cadiz townships
  (Harrison). Rendered and cropped the same way.
The colours are kept as the `ZONE` value exactly as drawn. None of the maps
has a legend; the owner gave the meaning (red high risk, yellow moderate,
green good), which the registry applies at display time.

Placement. Each source pairs township corners read off its image (the heavy
township lines) with the same corners of the TIGER township polygons, and an
affine transform is fitted to them by least squares. The build prints the
residual at each point. At the time of writing: the first map 0.6 to 5.1 px
(about 20 to 160 m), AOI 2 0.0 to 2.7 px (up to about 65 m), AOI 3 0.6 to
2.3 px (about 15 to 60 m). Corners where the map and TIGER disagree are left
out: on AOI 3 the map frame cuts off Archer's west edge; on AOI 2 the Rush NW
corner sits in Gnadenhutten's irregular lines.

Tracing. Pixels are classed by distance to each zone colour, ignoring grey
(text, section lines, the dashed outline). The coloured area is closed and
hole-filled, unclassed pixels inside it take their neighbours' zone, the map
is majority-smoothed, specks under MIN_PIXELS are absorbed, and each zone's
pixel boundary is traced and simplified (Douglas-Peucker, SIMPLIFY_PX). One
feature per connected patch, so a zone may be several features.
"""
import json
import sys
from collections import deque

import numpy as np
from PIL import Image

ZONES = {1: ("red", (192, 112, 112)), 2: ("yellow", (240, 240, 112)), 3: ("green", (112, 165, 112))}
COLOR_TOL = 45
MIN_CHROMA = 35
CLOSE_PX = 7
OPEN_PX = 4
MIN_PIXELS = 400
SIMPLIFY_PX = 1.0

# Control points: (image x, image y), (township NAME, COUNTY_NAME, corner):
# corner is the polygon's extreme vertex toward that compass direction.
# `prefix` keeps the first map's feature ids as they were (geo-<zone>-<n>).
SOURCES = [
    {"image": "geo_overlay.webp", "map": "Paris, West, Brown, Augusta, Washington", "prefix": "geo", "control_points": [
        ((419, 320), ("Paris", "Stark", "SE")),
        ((132, 25), ("Paris", "Stark", "NW")),
        ((716, 25), ("West", "Columbiana", "NE")),
        ((23, 595), ("Brown", "Carroll", "SW")),
        ((419, 598), ("Brown", "Carroll", "SE")),
        ((667, 600), ("Augusta", "Carroll", "SE")),
    ]},
    {"image": "geo_overlay_aoi2.webp", "map": "AOI 2", "prefix": "geo-aoi2", "control_points": [
        ((627.5, 68.5), ("Union", "Tuscarawas", "NE")),
        ((357, 35.5), ("Union", "Tuscarawas", "NW")),
        ((617.8, 734), ("Mill", "Tuscarawas", "SE")),
        ((242, 600.5), ("Warwick", "Tuscarawas", "SE")),
        ((615, 871), ("Rush", "Tuscarawas", "SE")),
        ((68.5, 931), ("Perry", "Tuscarawas", "NW")),
        ((403.5, 940.5), ("Perry", "Tuscarawas", "NE")),
        ((399, 1279.5), ("Perry", "Tuscarawas", "SE")),
        ((66.5, 1609.5), ("Washington", "Guernsey", "SW")),
        ((394.5, 1620.5), ("Washington", "Guernsey", "SE")),
    ]},
    {"image": "geo_overlay_aoi3.webp", "map": "AOI 3", "prefix": "geo-aoi3", "control_points": [
        ((73.7, 64), ("Rumley", "Harrison", "NW")),
        ((392.5, 69), ("Rumley", "Harrison", "NE")),
        ((378, 344.5), ("Rumley", "Harrison", "SE")),
        ((378, 374.5), ("Green", "Harrison", "NW")),
        ((702, 70), ("German", "Harrison", "NE")),
        ((688, 380), ("German", "Harrison", "SE")),
        ((368.5, 808), ("Green", "Harrison", "SW")),
    ]},
]
DIRS = {"NE": (1, 1), "NW": (-1, 1), "SE": (1, -1), "SW": (-1, -1)}


def township_corners(path, control_points):
    fc = json.load(open(path))
    rings = {}
    for f in fc["features"]:
        p, g = f["properties"], f["geometry"]
        rs = g["coordinates"] if g["type"] == "Polygon" else [r for poly in g["coordinates"] for r in poly]
        rings[(p["NAME"], p.get("COUNTY_NAME", ""))] = np.array([c for r in rs for c in r], float)
    k = np.cos(np.radians(40.7))
    out = []
    for px, (name, county, corner) in control_points:
        pts = rings[(name, county)]
        sx, sy = DIRS[corner]
        out.append((px, pts[np.argmax(sx * pts[:, 0] * k + sy * pts[:, 1])]))
    return out


def fit_affine(cps):
    P = np.array([c[0] for c in cps], float)
    G = np.array([c[1] for c in cps], float)
    A = np.hstack([G, np.ones((len(G), 1))])
    M = np.linalg.lstsq(A, P, rcond=None)[0]  # [lon, lat, 1] @ M -> [x, y]
    res = np.linalg.norm(A @ M - P, axis=1)
    return M, res


def box(a, r):
    p = np.pad(a.astype(np.int32), r)
    c = np.pad(p.cumsum(0).cumsum(1), ((1, 0), (1, 0)))
    k = 2 * r + 1
    return c[k:, k:] - c[:-k, k:] - c[k:, :-k] + c[:-k, :-k]


def fill_holes(region):
    H, W = region.shape
    outside = np.zeros_like(region)
    q = deque()
    for y in range(H):
        for x in range(W):
            if (y in (0, H - 1) or x in (0, W - 1)) and not region[y, x]:
                outside[y, x] = True
                q.append((y, x))
    while q:
        y, x = q.popleft()
        for Y, X in ((y + 1, x), (y - 1, x), (y, x + 1), (y, x - 1)):
            if 0 <= Y < H and 0 <= X < W and not region[Y, X] and not outside[Y, X]:
                outside[Y, X] = True
                q.append((Y, X))
    return ~outside


def grow(L, region):
    for _ in range(80):
        miss = region & (L == 0)
        if not miss.any():
            break
        cnt = np.stack([box(L == k, 1) for k in ZONES])
        L = np.where(miss & (cnt.max(0) > 0), cnt.argmax(0) + 1, L)
    return L


def components(mask):
    H, W = mask.shape
    seen = np.zeros(mask.shape, bool)
    for y0, x0 in zip(*np.nonzero(mask)):
        if seen[y0, x0]:
            continue
        stack, px = [(y0, x0)], []
        seen[y0, x0] = True
        while stack:
            y, x = stack.pop()
            px.append((y, x))
            for Y, X in ((y + 1, x), (y - 1, x), (y, x + 1), (y, x - 1)):
                if 0 <= Y < H and 0 <= X < W and mask[Y, X] and not seen[Y, X]:
                    seen[Y, X] = True
                    stack.append((Y, X))
        yield px


def classify(path):
    im = np.array(Image.open(path).convert("RGB")).astype(float)
    D = np.stack([np.linalg.norm(im - np.array(c), axis=2) for _, c in ZONES.values()])
    chroma = im.max(2) - im.min(2)
    lab = np.where((D.min(0) < COLOR_TOL) & (chroma > MIN_CHROMA), D.argmin(0) + 1, 0)
    r = CLOSE_PX
    region = box(lab > 0, r) > 0
    region = fill_holes(box(~region, r) == 0)
    L = grow(np.where(region, lab, 0), region)
    for _ in range(2):
        cnt = np.stack([box(L == k, 3) for k in ZONES])
        L = np.where(region, cnt.argmax(0) + 1, 0)
    r = OPEN_PX
    region = box(box(L > 0, r) == (2 * r + 1) ** 2, r) > 0
    L = np.where(region, L, 0)
    for k in ZONES:
        for c in components(L == k):
            if len(c) < MIN_PIXELS:
                for y, x in c:
                    L[y, x] = 0
    return grow(L, region)


def trace(mask):
    """Pixel-edge boundary rings, interior on the right in image coordinates."""
    m = np.pad(mask, 1)
    edges = {}
    for y, x in zip(*np.nonzero(m)):
        X, Y = x - 1, y - 1
        if not m[y - 1, x]: edges.setdefault((X, Y), []).append((X + 1, Y))
        if not m[y, x + 1]: edges.setdefault((X + 1, Y), []).append((X + 1, Y + 1))
        if not m[y + 1, x]: edges.setdefault((X + 1, Y + 1), []).append((X, Y + 1))
        if not m[y, x - 1]: edges.setdefault((X, Y + 1), []).append((X, Y))
    rings = []
    while edges:
        start = min(edges)
        ring, prev, cur = [start], None, start
        while True:
            nxt = edges[cur]
            if len(nxt) == 1:
                n = nxt.pop()
            else:  # pinch point: take the right turn so touching patches stay separate rings
                d = (cur[0] - prev[0], cur[1] - prev[1])
                want = (cur[0] - d[1], cur[1] + d[0])
                n = want if want in nxt else nxt[0]
                nxt.remove(n)
            if not nxt:
                del edges[cur]
            prev, cur = cur, n
            if cur == start:
                break
            ring.append(cur)
        rings.append(np.array(ring, float))
    return rings


def douglas_peucker(pts, tol):
    keep = np.zeros(len(pts), bool)
    keep[0] = keep[-1] = True
    stack = [(0, len(pts) - 1)]
    while stack:
        i, j = stack.pop()
        if j <= i + 1:
            continue
        seg = pts[j] - pts[i]
        rel = pts[i + 1:j] - pts[i]
        n = np.hypot(*seg)
        d = np.hypot(rel[:, 0], rel[:, 1]) if n == 0 else np.abs(rel[:, 0] * seg[1] - rel[:, 1] * seg[0]) / n
        k = int(np.argmax(d))
        if d[k] > tol:
            keep[i + 1 + k] = True
            stack += [(i, i + 1 + k), (i + 1 + k, j)]
    return pts[keep]


def simplify_ring(r, tol):
    k = int(np.argmax(np.linalg.norm(r - r[0], axis=1)))
    a = douglas_peucker(r[:k + 1], tol)
    b = douglas_peucker(np.vstack([r[k:], r[:1]]), tol)
    return np.vstack([a[:-1], b[:-1]])


def signed_area(r):
    x, y = r[:, 0], r[:, 1]
    return 0.5 * np.sum(x * np.roll(y, -1) - np.roll(x, -1) * y)


def inside(pt, r):
    x, y = pt
    c = False
    for (x1, y1), (x2, y2) in zip(r, np.roll(r, -1, axis=0)):
        if (y1 > y) != (y2 > y) and x < (x2 - x1) * (y - y1) / (y2 - y1) + x1:
            c = not c
    return c


def trace_source(src, source_dir, townships):
    cps = src["control_points"]
    M, res = fit_affine(township_corners(townships, cps))
    print(f"{src['map']} ({src['image']})")
    for (px, (name, county, corner)), e in zip(cps, res):
        print(f"  {name} {corner} at {px}: residual {e:.1f} px")
    A_inv = np.linalg.inv(M[:2, :].T)
    to_geo = lambda p: (p - M[2]) @ A_inv.T
    L = classify(f"{source_dir}/{src['image']}")
    features = []
    for k, (zone, _) in ZONES.items():
        rings = [to_geo(simplify_ring(r, SIMPLIFY_PX)) for r in trace(L == k)]
        rings = [r for r in rings if len(r) >= 3]
        if not rings:
            print(f"  {zone}: 0 features")
            continue
        # The trace keeps interior on one side, so exteriors share a sign; the largest ring is an exterior.
        ext_sign = np.sign(signed_area(max(rings, key=lambda r: abs(signed_area(r)))))
        polys = [[r] for r in rings if np.sign(signed_area(r)) == ext_sign]
        for h in (r for r in rings if np.sign(signed_area(r)) != ext_sign):
            next(p for p in polys if inside(h[0], p[0])).append(h)
        polys.sort(key=lambda p: -abs(signed_area(p[0])))
        for i, p in enumerate(polys, 1):
            coords = []
            for j, r in enumerate(p):
                if (signed_area(r) > 0) != (j == 0):  # RFC 7946: exterior counter-clockwise
                    r = r[::-1]
                c = [[round(float(x), 6), round(float(y), 6)] for x, y in r]
                coords.append(c + [c[0]])
            features.append({"type": "Feature", "properties": {"GEO_ID": f"{src['prefix']}-{zone}-{i}", "ZONE": zone, "MAP": src["map"]},
                             "geometry": {"type": "Polygon", "coordinates": coords}})
        print(f"  {zone}: {len(polys)} feature(s)")
    return features


def build(source_dir, townships, out):
    features = [f for src in SOURCES for f in trace_source(src, source_dir, townships)]
    with open(out, "w") as f:
        json.dump({"type": "FeatureCollection", "features": features}, f, separators=(",", ":"))
        f.write("\n")
    print(f"wrote {out}: {len(features)} features")


if __name__ == "__main__":
    if len(sys.argv) != 5 or sys.argv[1] != "build":
        sys.exit(__doc__)
    build(*sys.argv[2:])
