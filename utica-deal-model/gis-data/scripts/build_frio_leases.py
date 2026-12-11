#!/usr/bin/env python3
"""
Builds the Frio Leases layer (the Frio II lease schedule, one polygon per
leased tract) from the lease shapefile alone.

The published layer is now built by build_frio.py, which reads the lease
shapefile the same way (it imports read_dbf, number and text from here),
checks it against the lease schedule workbook and ties each tract to its
unit. Use this script only to read a lease export on its own.

    python3 gis-data/scripts/build_frio_leases.py build \
        "Frio - Lease Shapefile.shp" \
        gis-data/layers/Frio_Leases_EPSG4326.geojson

Standard library only. The source is geographic WGS 84 (GCS_WGS_1984), so the
coordinates are used as they are; the build refuses any other projection.

Every attribute in the source is kept, under its source name, so the layer is
the stored copy of the lease schedule: the map's detail drawer lists all of
them and the layer panel downloads them as a CSV. Values are typed and cleaned,
never reinterpreted:
- numeric fields become numbers; a field of asterisks (how ArcGIS writes a
  null number to a dBASE file) or a blank becomes null;
- text is trimmed and internal runs of spaces collapsed; WELLS_HBP keeps its
  one-well-per-line breaks;
- dates are already ISO (YYYY-MM-DD) in the source and stay text.

No source field is unique (lease numbers repeat across tracts, and some
lease/parcel pairs repeat, 11 rows exactly), so each record gets
FRIO_ID = "<LEASE_NO>-<n>", n counting that lease's records in source order,
and SOURCE_ROW, its 1-based record number in the shapefile. Records are kept
as filed: duplicates and the records that carry no schedule data are not
dropped.
"""
import json
import os
import re
import struct
import sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from build_acreage_position import read_shapes  # noqa: E402
from build_odnr_units import geometry  # noqa: E402


def read_dbf(path):
    """Returns (fields, rows): fields as (name, type) in file order, rows as raw strings."""
    data = open(path, "rb").read()
    n, header_len, rec_len = struct.unpack("<IHH", data[4:12])
    fields, o = [], 32
    while data[o] != 0x0D:
        fields.append((data[o:o + 11].split(b"\0")[0].decode(), chr(data[o + 11]), data[o + 16]))
        o += 32
    rows = []
    for i in range(n):
        rec = data[header_len + i * rec_len:header_len + (i + 1) * rec_len]
        if rec[:1] == b"*":
            raise SystemExit(f"record {i + 1} is marked deleted; re-export the shapefile")
        p, row = 1, {}
        for name, _, length in fields:
            row[name] = rec[p:p + length].decode("utf-8").strip()
            p += length
        rows.append(row)
    return [(name, kind) for name, kind, _ in fields], rows


def number(raw):
    if raw == "" or set(raw) == {"*"}:
        return None
    v = round(float(raw), 10)
    return int(v) if v == int(v) and abs(v) < 2 ** 53 else v


def text(name, raw):
    if name == "WELLS_HBP":
        lines = [" ".join(line.split()) for line in raw.replace("\r\n", "\n").split("\n")]
        v = "\n".join(line for line in lines if line)
    else:
        v = " ".join(raw.split())
    return v or None


def build(shp_path, out_path):
    prj = open(shp_path[:-4] + ".prj", encoding="utf-8").read()
    if not prj.startswith("GEOGCS") or "WGS_1984" not in prj:
        raise SystemExit("expected a geographic WGS 84 (GCS_WGS_1984) source")
    shapes = read_shapes(shp_path)
    fields, rows = read_dbf(shp_path[:-4] + ".dbf")
    if len(shapes) != len(rows):
        raise SystemExit(f"{len(shapes)} shapes but {len(rows)} attribute rows")
    if any(not re.fullmatch(r"[A-Za-z_][A-Za-z0-9_]*", n) for n, _ in fields):
        raise SystemExit("unexpected field name")
    features, per_lease, nulls = [], {}, 0
    for i, (shape, raw) in enumerate(zip(shapes, rows), 1):
        if shape is None or not shape.points:
            nulls += 1
            continue
        props = {n: (number(raw[n]) if kind in "NF" else text(n, raw[n])) for n, kind in fields}
        lease = props["LEASE_NO"]
        if lease is None:
            raise SystemExit(f"record {i} has no LEASE_NO")
        per_lease[lease] = per_lease.get(lease, 0) + 1
        props = {"FRIO_ID": f"{lease}-{per_lease[lease]}", "SOURCE_ROW": i, **props}
        geom, _ = geometry(shape, lambda x, y: (x, y))
        features.append({"type": "Feature", "properties": props, "geometry": geom})
    out = {"type": "FeatureCollection", "name": "Frio_Leases", "features": features}
    with open(out_path, "w", encoding="utf-8") as fh:
        fh.write(json.dumps(out, separators=(",", ":"), ensure_ascii=False) + "\n")
    net = sum(f["properties"]["NET_AC"] or 0 for f in features)
    print(f"wrote {out_path}: {len(features)} tracts from {len(rows)} records ({nulls} without geometry), "
          f"{len(per_lease)} leases, {len(fields)} source fields, {net:,.2f} net acres")


if __name__ == "__main__":
    if len(sys.argv) == 4 and sys.argv[1] == "build":
        build(sys.argv[2], sys.argv[3])
    else:
        raise SystemExit(__doc__)
