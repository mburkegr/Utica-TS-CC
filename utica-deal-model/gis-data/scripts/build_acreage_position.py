#!/usr/bin/env python3
"""
Builds the Acreage Position layer (our leasehold and mineral tracts) from the
internal land shapefile.

    python3 gis-data/scripts/build_acreage_position.py build \
        PAK_OH_Leasehold_Minerals_12022026.shp \
        gis-data/layers/Acreage_Position_EPSG4326.geojson

Standard library only. The source is in Web Mercator (EPSG:3857, "WGS 1984 Web
Mercator Auxiliary Sphere"), whose inverse is closed-form, so the shapefile is
read directly rather than through pyshp and pyproj. The build refuses any other
projection.

One feature per source record, keyed by `combined` (the tract key, unique in
the source). Attributes are kept as filed: CATEGORY (Leasehold or Minerals),
EFFECTIVE_DATE (ISO), NET_ACRES (the source's total net acres), LESSOR, LESSEE.
Records without geometry are dropped and counted.
"""
import json
import math
import os
import struct
import sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from build_odnr_units import geometry  # noqa: E402

R = 6378137.0


def mercator_to_wgs84(x, y):
    return math.degrees(x / R), math.degrees(2 * math.atan(math.exp(y / R)) - math.pi / 2)


class Shape:
    def __init__(self, points, parts):
        self.points, self.parts = points, parts


def read_shapes(path):
    data = open(path, "rb").read()
    shapes, o = [], 100
    while o < len(data):
        _, words = struct.unpack(">ii", data[o:o + 8])
        body = data[o + 8:o + 8 + words * 2]
        o += 8 + words * 2
        (kind,) = struct.unpack("<i", body[:4])
        if kind == 0:
            shapes.append(None)
            continue
        if kind != 5:
            raise SystemExit(f"shape type {kind} is not a polygon")
        nparts, npts = struct.unpack("<ii", body[36:44])
        parts = list(struct.unpack(f"<{nparts}i", body[44:44 + 4 * nparts]))
        flat = struct.unpack(f"<{2 * npts}d", body[44 + 4 * nparts:44 + 4 * nparts + 16 * npts])
        shapes.append(Shape(list(zip(flat[0::2], flat[1::2])), parts))
    return shapes


def read_dbf(path):
    data = open(path, "rb").read()
    n, header_len, rec_len = struct.unpack("<IHH", data[4:12])
    fields, o = [], 32
    while data[o] != 0x0D:
        fields.append((data[o:o + 11].split(b"\0")[0].decode(), chr(data[o + 11]), data[o + 16]))
        o += 32
    rows = []
    for i in range(n):
        rec = data[header_len + i * rec_len:header_len + (i + 1) * rec_len]
        p, row = 1, {}
        for name, kind, length in fields:
            row[name] = rec[p:p + length].decode("utf-8").strip()
            p += length
        rows.append(row)
    return rows


def ws(v):
    return " ".join(str(v or "").split())


def build(shp_path, out_path):
    prj = open(shp_path[:-4] + ".prj", encoding="utf-8").read()
    if "Web_Mercator" not in prj and "Pseudo-Mercator" not in prj:
        raise SystemExit("expected a Web Mercator (EPSG:3857) source")
    shapes, rows = read_shapes(shp_path), read_dbf(shp_path[:-4] + ".dbf")
    if len(shapes) != len(rows):
        raise SystemExit(f"{len(shapes)} shapes but {len(rows)} attribute rows")
    features, seen, nulls = [], set(), 0
    for shape, d in zip(shapes, rows):
        if shape is None or not shape.points:
            nulls += 1
            continue
        tract = ws(d["combined"])
        if not tract or tract in seen:
            raise SystemExit(f"tract key {tract!r} is blank or repeated")
        seen.add(tract)
        geom, _ = geometry(shape, mercator_to_wgs84)
        eff = d.get("effectived", "")
        props = {
            "TRACT_ID": tract,
            "CATEGORY": ws(d.get("category")),
            "EFFECTIVE_DATE": f"{eff[:4]}-{eff[4:6]}-{eff[6:8]}" if len(eff) == 8 else None,
            "NET_ACRES": round(float(d["totalnetac"]), 6) if d.get("totalnetac") else None,
            "LESSOR": ws(d.get("lessor")) or None,
            "LESSEE": ws(d.get("lessee")) or None,
        }
        features.append({"type": "Feature", "properties": props, "geometry": geom})
    out = {"type": "FeatureCollection", "name": "Acreage_Position", "features": features}
    with open(out_path, "w", encoding="utf-8") as fh:
        fh.write(json.dumps(out, separators=(",", ":"), ensure_ascii=False) + "\n")
    print(f"wrote {out_path}: {len(features)} tracts from {len(rows)} records ({nulls} without geometry)")


if __name__ == "__main__":
    if len(sys.argv) == 4 and sys.argv[1] == "build":
        build(sys.argv[2], sys.argv[3])
    else:
        raise SystemExit(__doc__)
