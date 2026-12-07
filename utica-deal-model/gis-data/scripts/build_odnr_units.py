#!/usr/bin/env python3
"""
Builds the ODNR Units layer from ODNR's Unitizations shapefile.

    python3 gis-data/scripts/build_odnr_units.py build \
        <Unitizations.shp> \
        gis-data/layers/ODNR_Units_EPSG4326.geojson \
        gis-data/layers/ODNR_Units_EPSG4326.geojson \
        [--keep "Unit Name" ...]

The second path is the current layer (read first, for stable ids and EDIT_DATE),
the third is where the refreshed layer is written; they may be the same file.
Needs pyshp and pyproj (`pip install pyshp pyproj`); CI does not run this, it
checks the committed GeoJSON against its digest in gis-data/manifest.json.

Conventions (ARCHITECTURE_GIS.md, "ODNR Units"):
- Reprojected to EPSG:4326 with the CRS in the shapefile's own .prj, never an
  EPSG code (EPSG:3735's false easting differs by about 1.2 m). Coordinates are
  rounded to 6 decimals.
- Exact duplicate records (same attributes, same geometry) are dropped.
- OPERATOR is the source `company` with whitespace collapsed, otherwise as filed;
  aliases are applied at display time, never here. FORMATION is title-cased.
- ACRES is the polygon's planar area in the source CRS (US survey feet squared)
  over 43,560. ODNR used to deliver this as Shape_STAr; the 2026-12-01 extract
  dropped that field, and the computed area equals it to 0.1 acre on every unit
  whose shape did not change.
- UNIT_ID is an uppercase slug of the unit name, `_2`, `_3`... on a collision. A
  unit already in the current layer keeps its id, so a refresh never re-keys it.
- EDIT_DATE: the 2026-12-01 extract no longer carries ODNR's edit date. A unit
  whose attributes and geometry are unchanged from the current layer keeps the
  date it had; a new or changed unit gets none, rather than an invented one.
  When an extract does carry `edit_date`, it is used.

Rings follow the shapefile: clockwise rings are outer boundaries, counter-
clockwise rings are holes, each assigned to the outer ring that contains it.
One outer ring makes a Polygon, several a MultiPolygon.

--keep: units the owner wants kept although the extract no longer has them.
Each is copied unchanged from the current layer, with SOURCE_NOTE saying which
extract it is missing from, and appended after the extract's units. Every other
unit missing from the extract is dropped. A --keep name that is in the extract,
or not in the current layer, stops the build. As of the 2026-12-01 refresh the
owner kept ten (all but the two Pidgeon A units); see ARCHITECTURE_GIS.md.
"""
import json
import re
import sys


def ws(v):
    return re.sub(r"\s+", " ", str(v if v is not None else "").replace(" ", " ")).strip()


def slug(name):
    return re.sub(r"[^A-Z0-9]+", "_", name.upper()).strip("_")


def signed_area(ring):
    return 0.5 * sum(x1 * y2 - x2 * y1 for (x1, y1), (x2, y2) in zip(ring, ring[1:] + ring[:1]))


def inside(pt, ring):
    x, y = pt
    hit = False
    for (x1, y1), (x2, y2) in zip(ring, ring[1:] + ring[:1]):
        if (y1 > y) != (y2 > y) and x < (x2 - x1) * (y - y1) / (y2 - y1) + x1:
            hit = not hit
    return hit


def geometry(shape, transform):
    pts, parts = shape.points, list(shape.parts) + [len(shape.points)]
    rings = [[tuple(p) for p in pts[parts[i]:parts[i + 1]]] for i in range(len(parts) - 1)]
    outers, holes = [], []
    for r in rings:
        (outers if signed_area(r) < 0 else holes).append(r)
    if not outers:
        raise SystemExit("a record has no outer ring")
    polys = [[o] for o in outers]
    for h in holes:
        home = next((p for p in polys if inside(h[0], p[0])), polys[0])
        home.append(h)
    area = sum(-signed_area(p[0]) - sum(signed_area(h) for h in p[1:]) for p in polys)
    proj = [[[[round(c, 6) for c in transform(x, y)] for x, y in r] for r in p] for p in polys]
    geom = {"type": "Polygon", "coordinates": proj[0]} if len(proj) == 1 else {"type": "MultiPolygon", "coordinates": proj}
    return geom, area


def build(shp_path, current_path, out_path, keep=()):
    import shapefile
    from pyproj import CRS, Transformer

    reader = shapefile.Reader(shp_path)
    crs = CRS.from_wkt(open(shp_path[:-4] + ".prj", encoding="utf-8").read())
    to_wgs84 = Transformer.from_crs(crs, "EPSG:4326", always_xy=True).transform

    current = json.load(open(current_path, encoding="utf-8"))["features"]
    prev_by_name = {}
    for f in current:
        prev_by_name.setdefault(f["properties"]["UNIT_NAME"], []).append(f)
    used = {f["properties"]["UNIT_ID"] for f in current}

    features, seen, dropped = [], set(), []
    for sr in reader.iterShapeRecords():
        d = sr.record.as_dict()
        geom, area_ft2 = geometry(sr.shape, to_wgs84)
        props = {
            "UNIT_ID": None,
            "UNIT_NAME": ws(d.get("unit_name")),
            "ORDER_NO": ws(d.get("OrderNo")),
            "OPERATOR": ws(d.get("company")),
            "STATUS": ws(d.get("status")).upper(),
            "FORMATION": ws(d.get("formation")).title(),
            "ACRES": round(area_ft2 / 43560, 1),
            "EDIT_DATE": None,
        }
        key = json.dumps([props, geom], sort_keys=True)
        if key in seen:
            dropped.append(f'{props["UNIT_NAME"]} ({props["ORDER_NO"] or "no order"})')
            continue
        seen.add(key)
        features.append({"type": "Feature", "properties": props, "geometry": geom, "_edit": d.get("edit_date")})

    taken = set()
    for f in features:
        p = f["properties"]
        prev = [x for x in prev_by_name.get(p["UNIT_NAME"], []) if x["properties"]["UNIT_ID"] not in taken]
        if prev:
            # Same unit name as the current layer: keep its id. Prefer the one with identical geometry.
            match = next((x for x in prev if x["geometry"] == f["geometry"]), prev[0])
            p["UNIT_ID"] = match["properties"]["UNIT_ID"]
            same = all(match["properties"].get(k) == p[k] for k in ("UNIT_NAME", "ORDER_NO", "OPERATOR", "STATUS", "FORMATION", "ACRES")) and match["geometry"] == f["geometry"]
            if same:
                p["EDIT_DATE"] = match["properties"].get("EDIT_DATE")
        else:
            base, n = slug(p["UNIT_NAME"]), 1
            p["UNIT_ID"] = base
            while p["UNIT_ID"] in used or p["UNIT_ID"] in taken:
                n += 1
                p["UNIT_ID"] = f"{base}_{n}"
        taken.add(p["UNIT_ID"])
        edit = f.pop("_edit")
        if edit:
            p["EDIT_DATE"] = edit.isoformat() if hasattr(edit, "isoformat") else ws(edit)[:10]
        if not p["EDIT_DATE"]:
            del p["EDIT_DATE"]

    extract_names = {f["properties"]["UNIT_NAME"] for f in features}
    vintage = re.search(r"(\d{8})", shp_path.replace("\\", "/"))
    tag = f"{vintage.group(1)[4:]}-{vintage.group(1)[:2]}-{vintage.group(1)[2:4]}" if vintage else "the current"
    for name in keep:
        if name in extract_names:
            raise SystemExit(f"--keep {name!r}: that unit is in the extract; nothing to keep")
        olds = prev_by_name.get(name)
        if not olds:
            raise SystemExit(f"--keep {name!r}: not in the current layer")
        for o in olds:
            props = dict(o["properties"])
            props.setdefault("SOURCE_NOTE", f"Not in ODNR's {tag} Unitizations extract; kept from the previous extract at the owner's request")
            features.append({"type": "Feature", "properties": props, "geometry": o["geometry"]})
            print(f"  kept (missing from extract): {name}")
    missing = sorted({f["properties"]["UNIT_NAME"] for f in current} - extract_names - set(keep))
    for name in missing:
        print(f"  dropped (missing from extract): {name}")

    out = {"type": "FeatureCollection", "name": "ODNR_Units",
           "crs": {"type": "name", "properties": {"name": "urn:ogc:def:crs:OGC:1.3:CRS84"}}, "features": features}
    with open(out_path, "w", encoding="utf-8") as fh:
        fh.write(json.dumps(out, separators=(",", ":"), ensure_ascii=False) + "\n")
    print(f"wrote {out_path}: {len(features)} units from {len(reader)} records")
    for d in dropped:
        print(f"  dropped exact duplicate: {d}")


def main():
    args = sys.argv[1:]
    if len(args) >= 4 and args[0] == "build" and (len(args) == 4 or args[4] == "--keep"):
        build(*args[1:4], keep=args[5:])
    else:
        raise SystemExit(__doc__)


if __name__ == "__main__":
    main()
