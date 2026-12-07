#!/usr/bin/env python3
"""
Builds the ODNR Drilling Units layer from ODNR's Horizontal_Drilling_Units shapefile.

    python3 gis-data/scripts/build_drilling_units.py build \
        <Horizontal_Drilling_Units.shp> \
        gis-data/layers/ODNR_Drilling_Units_EPSG4326.geojson

Needs pyshp and pyproj (`pip install pyshp pyproj`); CI does not run this, it
checks the committed GeoJSON against its digest in gis-data/manifest.json.

ODNR: "a horizontal drilling unit shows the boundary of the area a horizontal
well or wells are producing", drawn from As Drilled survey plats or the
unitization boundary. Units of wells on one pad are merged and keyed by the pad;
a well off a pad is keyed by its API number. The source carries nothing else.

Conventions (ARCHITECTURE_GIS.md, "ODNR Drilling Units"), shared with the
ODNR Units converter where they overlap:
- Reprojected with the CRS in the shapefile's own .prj; 6-decimal coordinates;
  rings handled by build_odnr_units.geometry (clockwise outers, holes assigned
  by containment, several outers make a MultiPolygon).
- Records with no geometry, and exact duplicates, are dropped.
- PAD_ID is the source PADAUTO as an integer; 0 means "no pad" and is omitted.
  API_WELLNO is kept exactly as filed (a few values are not API numbers);
  blank is omitted.
- ACRES is the planar area in the source CRS (US survey feet squared) / 43,560.
- DU_ID: PAD-<pad> for a pad unit, API-<api> for a well unit, DU-<n> for the
  rest (n in source order), with _2, _3... on a collision. The source has no
  unique key: eight pad numbers repeat across 17 records.
- create_dat/create_by/edit_date/edit_by are dropped: every record carries the
  export date and an ODNR service account, not an edit history.
"""
import json
import os
import re
import sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from build_odnr_units import geometry  # noqa: E402


def build(shp_path, out_path):
    import shapefile
    from pyproj import CRS, Transformer

    reader = shapefile.Reader(shp_path)
    crs = CRS.from_wkt(open(shp_path[:-4] + ".prj", encoding="utf-8").read())
    to_wgs84 = Transformer.from_crs(crs, "EPSG:4326", always_xy=True).transform

    features, seen, used = [], set(), set()
    nulls = dups = 0
    for sr in reader.iterShapeRecords():
        if not sr.shape.shapeType or not sr.shape.points:
            nulls += 1
            continue
        d = sr.record.as_dict()
        geom, area_ft2 = geometry(sr.shape, to_wgs84)
        pad = int(d.get("PADAUTO") or 0)
        api = re.sub(r"\s+", " ", str(d.get("API_WELLNO") or "")).strip()
        key = json.dumps([pad, api, geom], sort_keys=True)
        if key in seen:
            dups += 1
            continue
        seen.add(key)
        base = f"PAD-{pad}" if pad else f"API-{api}" if api else f"DU-{len(features) + 1}"
        uid, n = base, 1
        while uid in used:
            n += 1
            uid = f"{base}_{n}"
        used.add(uid)
        props = {"DU_ID": uid}
        if pad:
            props["PAD_ID"] = pad
        if api:
            props["API_WELLNO"] = api
        props["ACRES"] = round(area_ft2 / 43560, 1)
        features.append({"type": "Feature", "properties": props, "geometry": geom})

    out = {"type": "FeatureCollection", "name": "ODNR_Drilling_Units",
           "crs": {"type": "name", "properties": {"name": "urn:ogc:def:crs:OGC:1.3:CRS84"}}, "features": features}
    with open(out_path, "w", encoding="utf-8") as fh:
        fh.write(json.dumps(out, separators=(",", ":"), ensure_ascii=False) + "\n")
    print(f"wrote {out_path}: {len(features)} drilling units from {len(reader)} records "
          f"({nulls} without geometry, {dups} exact duplicates dropped)")


def main():
    args = sys.argv[1:]
    if len(args) == 3 and args[0] == "build":
        build(args[1], args[2])
    else:
        raise SystemExit(__doc__)


if __name__ == "__main__":
    main()
