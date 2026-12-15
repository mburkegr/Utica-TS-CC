#!/usr/bin/env python3
"""
Builds the three Frio layers (leases, units, wells) from the Frio II VDR and
ties them to each other.

    python3 gis-data/scripts/build_frio.py build \
        "Frio - Lease Shapefile.shp" "Frio - Units.shp" "Frio - Wells.shp" \
        Frio_Unit_Assessment.xlsx Frio_-_Lease_Schedule.xlsx \
        gis-data/layers

writes Frio_Leases_EPSG4326.geojson, Frio_Units_EPSG4326.geojson and
Frio_Wells_EPSG4326.geojson into the output directory and prints the tie-out.

    python3 gis-data/scripts/build_frio.py units gis-data/layers

recomputes only the units' lease-derived fields (tract_fields) from the
tracked leases layer's UNIT_SPLIT, in place, without the VDR sources.

    python3 gis-data/scripts/build_frio.py split gis-data/layers

recomputes only the leases' UNIT_SPLIT (unit_split) from the tracked leases
and units layers, in place. UNIT_SPLIT needs shapely (pip install shapely);
nothing else in this script does.
Needs openpyxl for the two workbooks; everything else is standard library.
All three shapefiles are geographic WGS 84 and are used as they are.

Sources and what each layer keeps
- Leases: the lease shapefile (the 2026-12-09 export, which carries the
  spatial join to the units: Join_Count, Maj_UnitID, All_UnitID). Every field
  is kept as build_frio_leases.py describes. The lease schedule workbook is the
  same table row for row; the build checks that, value by value, and fills the
  one thing the shapefile loses: a text cell of "None" or "NA" in the workbook
  is blank in the shapefile, and is put back; a text cell longer than dBASE's
  254 bytes is cut short in the shapefile, and the whole cell is put back. Added: UNIT_TYPE and UNIT_OPER,
  the type and operator of the tract's majority unit (Maj_UnitID).
- Units: the units shapefile (UnitID, Operator, County, State) joined by
  UnitID to the Unit Summary tab of the TenOaks unit assessment, every column
  kept under its workbook name (its County as SUMMARY_COUNTY: four units that
  cross a county line are filed under different counties in the two sources). Added, from the other two sources: well counts
  by reserve category, and the Frio tracts with any part in it, each counted by
  its share of area there (UNIT_SPLIT on the leases, unit_split): their net
  acres, held and not yet held by production, the earliest expiration among
  those, and the extension payments on primary-term tracts.
- Wells: the wells shapefile (one lateral per well) joined by PropNum to the
  Unit Assessment tab, every column of both kept; the four columns that appear
  in both (API10, Operator, County, State) are checked equal and kept once.

Unit Type in the assessment is EXISTING (an operator-named unit) or ASSUMED
(a unit TenOaks expects to be formed: upside locations only). The units
shapefile and the Unit Summary name every unit the same way except one, which
the shapefile calls by an operator name and the summary by a TenOaks id; the
build pairs a single leftover on each side only when every well of the
summary unit lies inside the shapefile polygon, keeps both names
(UnitID from the shapefile, SUMMARY_ID from the workbook) and reports it.

Raw values stay as filed; labels are applied in the browser.
"""
import collections
import datetime
import json
import os
import struct
import sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from build_acreage_position import read_shapes  # noqa: E402
from build_odnr_units import geometry, inside  # noqa: E402
from build_frio_leases import read_dbf, number, text  # noqa: E402

RESCATS = ["1PDP", "2DUC", "3PERM", "4PREPERM", "5LOC"]
RESCAT_FIELD = {"1PDP": "WELLS_PDP", "2DUC": "WELLS_DUC", "3PERM": "WELLS_PERM", "4PREPERM": "WELLS_PREPERM", "5LOC": "WELLS_LOC"}
OPEN_STATUS = ("PRM Term", "EXT Term")
HELD_STATUS = ("HBP", "PT HBP")
TRACT_FIELDS = ("FRIO_TRACTS", "FRIO_LEASES", "FRIO_NET_AC", "OPEN_NET_AC", "NEXT_EXP", "PRM_EXT_PMT")


def expiry_years(leases):
    """Every year in which an open (primary or extended term) tract expires. A unit gets an
    EXP_<year> field for each, zero where none of its tracts expires that year, so every
    unit has the same fields. An open tract with no expiration date stops the build."""
    years = set()
    for p in leases:
        if p.get("LEASE_STAT") in OPEN_STATUS:
            if not p.get("EXP_DATE"):
                raise SystemExit(f"lease tract {p['FRIO_ID']}: {p['LEASE_STAT']} with no EXP_DATE")
            years.add(p["EXP_DATE"][:4])
    return sorted(years)


def tract_parts(leases, unit_ids):
    """Each unit's (tract, share) pairs from the tracts' UNIT_SPLIT: every tract that has
    any part in the unit, with the share of its area there. OUTSIDE parts belong to no unit."""
    parts = collections.defaultdict(list)
    for p in leases:
        if not p.get("UNIT_SPLIT"):
            raise SystemExit(f"lease tract {p['FRIO_ID']}: no UNIT_SPLIT (run the split step first)")
        for part in p["UNIT_SPLIT"].split(";"):
            u, v = part.rsplit("=", 1)
            if u == SPLIT_OUTSIDE:
                continue
            if u not in unit_ids:
                raise SystemExit(f"lease tract {p['FRIO_ID']}: unit {u} in UNIT_SPLIT is not a Frio unit")
            parts[u].append((p, float(v)))
    return parts


def tract_fields(t, years):
    """A unit's fields from the Frio tracts with any part in it, each counted by its
    share of area in the unit (UNIT_SPLIT): tract and lease counts, net acres, net acres
    held by production (HBP, PT HBP), net acres not held (primary or extended term) with
    the earliest expiration among them and how they split by the year they expire
    (EXP_<year>: the end of the term as filed, before any extension), and the extension
    payments on the primary-term tracts. t is a list of (tract properties, share)."""
    ac = lambda xs: round(sum((p.get("NET_AC") or 0) * w for p, w in xs), 4)
    open_t = [(p, w) for p, w in t if p.get("LEASE_STAT") in OPEN_STATUS]
    props = {}
    props["FRIO_TRACTS"] = len(t)
    props["FRIO_LEASES"] = len({p["LEASE_NO"] for p, _ in t})
    props["FRIO_NET_AC"] = ac(t)
    props["OPEN_NET_AC"] = ac(open_t)
    exps = sorted(p["EXP_DATE"] for p, _ in open_t if p.get("EXP_DATE"))
    props["NEXT_EXP"] = exps[0] if exps else None
    props["PRM_EXT_PMT"] = round(sum((p.get("EXT_PMT") or 0) * w for p, w in t if p.get("LEASE_STAT") == "PRM Term"), 2)
    props["HBP_NET_AC"] = ac([(p, w) for p, w in t if p.get("LEASE_STAT") in HELD_STATUS])
    for y in years:
        props[f"EXP_{y}"] = ac([(p, w) for p, w in open_t if p["EXP_DATE"][:4] == y])
    return props


def require_wgs84(shp):
    base = shp[:-4]
    prj = next((base + e for e in (".prj", ".PRJ") if os.path.exists(base + e)), None)
    if not prj or not open(prj, encoding="utf-8").read().startswith("GEOGCS") or "WGS_1984" not in open(prj, encoding="utf-8").read():
        raise SystemExit(f"{shp}: expected a geographic WGS 84 (GCS_WGS_1984) source")


def dbf_path(shp):
    base = shp[:-4]
    return next(base + e for e in (".dbf", ".DBF") if os.path.exists(base + e))


def read_lines(path):
    """Polyline (type 3) records as lists of parts, each a list of (x, y)."""
    data = open(path, "rb").read()
    out, o = [], 100
    while o < len(data):
        _, words = struct.unpack(">ii", data[o:o + 8])
        body = data[o + 8:o + 8 + words * 2]
        o += 8 + words * 2
        (kind,) = struct.unpack("<i", body[:4])
        if kind == 0:
            out.append(None)
            continue
        if kind != 3:
            raise SystemExit(f"shape type {kind} is not a polyline")
        nparts, npts = struct.unpack("<ii", body[36:44])
        parts = list(struct.unpack(f"<{nparts}i", body[44:44 + 4 * nparts])) + [npts]
        flat = struct.unpack(f"<{2 * npts}d", body[44 + 4 * nparts:44 + 4 * nparts + 16 * npts])
        pts = list(zip(flat[0::2], flat[1::2]))
        out.append([pts[parts[i]:parts[i + 1]] for i in range(nparts)])
    return out


def line_geometry(parts):
    coords = [[[round(x, 6), round(y, 6)] for x, y in p] for p in parts]
    return {"type": "LineString", "coordinates": coords[0]} if len(coords) == 1 else {"type": "MultiLineString", "coordinates": coords}


def midpoint(parts):
    pts = [p for part in parts for p in part]
    seg = [((x2 - x1) ** 2 + (y2 - y1) ** 2) ** 0.5 for (x1, y1), (x2, y2) in zip(pts, pts[1:])]
    half, run = sum(seg) / 2, 0.0
    for (a, b), s in zip(zip(pts, pts[1:]), seg):
        if run + s >= half and s > 0:
            t = (half - run) / s
            return (a[0] + t * (b[0] - a[0]), a[1] + t * (b[1] - a[1]))
        run += s
    return pts[0]


def in_polygon(pt, geom):
    polys = [geom["coordinates"]] if geom["type"] == "Polygon" else geom["coordinates"]
    return any(inside(pt, [tuple(c) for c in p[0]]) and not any(inside(pt, [tuple(c) for c in h]) for h in p[1:]) for p in polys)


def cell(v):
    """Workbook cell to JSON: dates to ISO, whole floats to int, text trimmed, blanks to null."""
    if v is None:
        return None
    if isinstance(v, datetime.datetime):
        return v.date().isoformat()
    if isinstance(v, float):
        v = round(v, 10)
        return int(v) if v == int(v) else v
    if isinstance(v, str):
        v = " ".join(v.split())
        return v or None
    return v


def sheet(wb, name):
    rows = list(wb[name].iter_rows(values_only=True))
    head = [h for h in rows[0] if h is not None]
    return head, [dict(zip(head, r)) for r in rows[1:] if any(c not in (None, "") for c in r[:len(head)])]


def schedule_value(v):
    if isinstance(v, datetime.datetime):
        return v.date().isoformat()
    if isinstance(v, (int, float)):
        return float(v)
    return " ".join(str(v).split()) if v is not None else None


def build(lease_shp, units_shp, wells_shp, assess_xlsx, sched_xlsx, out_dir):
    import openpyxl

    for s in (lease_shp, units_shp, wells_shp):
        require_wgs84(s)

    # ---- leases: the shapefile, checked against the schedule workbook ----
    shapes = read_shapes(lease_shp)
    lfields, lrows = read_dbf(dbf_path(lease_shp))
    if len(shapes) != len(lrows):
        raise SystemExit("lease shapes and rows differ in count")
    for need in ("Maj_UnitID", "All_UnitID"):
        if need not in [n for n, _ in lfields]:
            raise SystemExit(f"lease shapefile has no {need}: use the export with the unit join (2026-12-09)")
    sched_ws = openpyxl.load_workbook(sched_xlsx, read_only=True, data_only=True).worksheets[0]
    sched = [r for r in list(sched_ws.iter_rows(values_only=True))[1:] if r[0] not in (None, "")]
    if len(sched) != len(lrows):
        raise SystemExit(f"schedule has {len(sched)} rows, shapefile {len(lrows)}")
    sched_fields = [n for n, _ in lfields][:52]
    kinds = dict(lfields)  # LEASE_NO .. ADD_PROV, in workbook column order
    leases, per_lease, filled, differ = [], {}, collections.Counter(), []
    for i, (shape, raw, srow) in enumerate(zip(shapes, lrows, sched), 1):
        props = {n: (number(raw[n]) if kind in "NF" else text(n, raw[n])) for n, kind in lfields}
        for j, name in enumerate(sched_fields):
            a, b = schedule_value(srow[j]), props[name]
            if a in (None, "") and b is None:
                continue
            if isinstance(a, str) and isinstance(b, (int, float)):
                try:
                    a = float(a)
                except ValueError:
                    pass
            if isinstance(a, float) and isinstance(b, str):
                try:
                    b = float(b)
                except ValueError:
                    pass
            if isinstance(a, str) and isinstance(b, str) and len(a) > len(b) and " ".join(a.split()).startswith(" ".join(b.split())[:240]):
                # dBASE text stops at 254 bytes; the workbook has the whole cell.
                props[name] = text(name, str(srow[j]))
                filled[name + " (cut at 254 in the shapefile)"] += 1
                continue
            if isinstance(a, float) and isinstance(b, (int, float)) and abs(a - b) <= max(2e-4, abs(a) * 1e-6):
                continue
            if isinstance(a, str) and b is None and a in ("None", "NA"):
                if kinds[name] == "C":  # a number column keeps null: "NA" there is no amount
                    props[name] = a
                    filled[name] += 1
                continue
            if isinstance(a, str) and isinstance(b, str) and " ".join(a.split()) == " ".join(b.split()):
                continue
            differ.append((i, name, a, b))
        lease = props["LEASE_NO"]
        per_lease[lease] = per_lease.get(lease, 0) + 1
        props = {"FRIO_ID": f"{lease}-{per_lease[lease]}", "SOURCE_ROW": i, **props}
        geom, _ = geometry(shape, lambda x, y: (x, y))
        leases.append({"type": "Feature", "properties": props, "geometry": geom})
    if differ:
        for d in differ[:20]:
            print("schedule differs:", d)
        raise SystemExit(f"{len(differ)} schedule cells differ from the shapefile")

    # ---- unit assessment workbook ----
    wb = openpyxl.load_workbook(assess_xlsx, read_only=True, data_only=True)
    a_head, assess = sheet(wb, "Unit Assessment")
    u_head, summary = sheet(wb, "Unit Summary")
    summary_by = {r["UnitID"]: r for r in summary}
    if len(summary_by) != len(summary):
        raise SystemExit("Unit Summary repeats a UnitID")

    # ---- wells ----
    wlines = read_lines(wells_shp)
    _, wrows = read_dbf(dbf_path(wells_shp))
    if len(wlines) != len(wrows):
        raise SystemExit("well shapes and rows differ in count")
    assess_by = {r["PROPNUM"]: r for r in assess}
    if len(assess_by) != len(assess) or len(assess) != len(wrows):
        raise SystemExit(f"{len(wrows)} wells in the shapefile, {len(assess)} assessment rows")
    wells = []
    for parts, raw in zip(wlines, wrows):
        a = assess_by.get(raw["PropNum"])
        if a is None:
            raise SystemExit(f"well {raw['PropNum']} is not in the Unit Assessment")
        if not parts:
            raise SystemExit(f"well {raw['PropNum']} has no geometry")
        props = {"PropNum": raw["PropNum"], "LeaseName": raw["LeaseName"]}
        for k in a_head:
            if k != "PROPNUM":
                props[k] = cell(a[k])
        props["API10"] = str(props["API10"])
        for k in ("API10", "Operator", "County", "State"):
            if str(props[k]) != raw[k]:
                raise SystemExit(f"well {raw['PropNum']}: {k} {props[k]!r} in the workbook, {raw[k]!r} in the shapefile")
        if props["WellName"] != raw["LeaseName"] or props["Status"] != raw["Rescat"]:
            raise SystemExit(f"well {raw['PropNum']}: name or status differs between workbook and shapefile")
        del props["LeaseName"]
        for k in ("LatLenMI", "Field", "Reservoir", "Rescat", "WIStart", "WIEnd", "RIStart", "RIEnd"):
            props[k] = number(raw[k]) if k in ("LatLenMI", "WIStart", "WIEnd", "RIStart", "RIEnd") else (raw[k] or None)
        if props["UnitID"] not in summary_by:
            raise SystemExit(f"well {raw['PropNum']}: unit {props['UnitID']} is not in the Unit Summary")
        if props["Unit Type"] != summary_by[props["UnitID"]]["Unit Type"]:
            raise SystemExit(f"well {raw['PropNum']}: unit type differs from the summary")
        wells.append({"type": "Feature", "properties": props, "geometry": line_geometry(parts), "_mid": midpoint(parts)})

    # ---- units ----
    ushapes = read_shapes(units_shp)
    _, urows = read_dbf(dbf_path(units_shp))
    if len(ushapes) != len(urows):
        raise SystemExit("unit shapes and rows differ in count")
    ugeom = {r["UnitID"]: geometry(s, lambda x, y: (x, y))[0] for s, r in zip(ushapes, urows)}
    left_shp = [r["UnitID"] for r in urows if r["UnitID"] not in summary_by]
    left_sum = [u for u in summary_by if u not in ugeom]
    pairing = {}
    if left_shp or left_sum:
        if len(left_shp) != 1 or len(left_sum) != 1:
            raise SystemExit(f"units do not tie: shapefile only {left_shp}, summary only {left_sum}")
        s, m = left_shp[0], left_sum[0]
        mine = [w for w in wells if w["properties"]["UnitID"] == m]
        if not mine or not all(in_polygon(w["_mid"], ugeom[s]) for w in mine):
            raise SystemExit(f"cannot pair shapefile unit {s} with summary unit {m}: its wells are not inside")
        pairing[s] = m
    summary_id = {r["UnitID"]: pairing.get(r["UnitID"], r["UnitID"]) for r in urows}
    shp_id_of = {v: k for k, v in summary_id.items()}

    # leases → majority unit attributes
    for f in leases:
        p = f["properties"]
        u = p.get("Maj_UnitID")
        s = summary_by.get(summary_id.get(u)) if u else None
        if u and s is None:
            raise SystemExit(f"lease tract {p['FRIO_ID']}: majority unit {u} is not a Frio unit")
        p["UNIT_TYPE"] = s["Unit Type"] if s else None
        p["UNIT_OPER"] = s["Unit Operator"] if s else None

    wells_in = collections.defaultdict(collections.Counter)
    for w in wells:
        wells_in[w["properties"]["UnitID"]][w["properties"]["Status"]] += 1
    outlines = [{"properties": {"UnitID": r["UnitID"]}, "geometry": ugeom[r["UnitID"]]} for r in urows]
    for f, v in zip(leases, unit_split(leases, outlines)):
        f["properties"]["UNIT_SPLIT"] = v
    tracts_in = tract_parts([f["properties"] for f in leases], {r["UnitID"] for r in urows})

    years = expiry_years(f["properties"] for f in leases)
    units = []
    for shape_row in urows:
        uid = shape_row["UnitID"]
        sid = summary_id[uid]
        s = summary_by[sid]
        if s["Unit Operator"] != shape_row["Operator"]:
            raise SystemExit(f"unit {uid}: operator differs between shapefile and summary")
        # A unit can straddle a county line, and the two sources then name different counties: keep both.
        props = {"UnitID": uid, "SUMMARY_ID": sid, "Operator": shape_row["Operator"], "County": shape_row["County"],
                 "SUMMARY_COUNTY": s["County"], "State": shape_row["State"]}
        for k in u_head:
            if k not in ("UnitID", "Unit Operator", "County", "State"):
                props[k] = cell(s[k])
        c = wells_in.get(sid, collections.Counter())
        props["WELLS"] = sum(c.values())
        for rc in RESCATS:
            props[RESCAT_FIELD[rc]] = c.get(rc, 0)
        props.update(tract_fields(tracts_in.get(uid, []), years))
        units.append({"type": "Feature", "properties": props, "geometry": ugeom[uid]})

    # ---- checks reported, not enforced ----
    well_inside = sum(1 for w in wells if in_polygon(w["_mid"], ugeom[shp_id_of[w["properties"]["UnitID"]]]))
    pooled = sum(1 for w in wells if abs((w["properties"]["WI (Dec.)"] or 0) - (summary_by[w["properties"]["UnitID"]]["WI_ppls"] or 0)) < 1e-9)
    na_ok = sum(1 for s in summary if abs((s["WI_ppls"] or 0) * (s["GrossAcres"] or 0) - (s["NA_ppls"] or 0)) < 1e-6 * max(1, s["NA_ppls"] or 0))

    for w in wells:
        del w["_mid"]
    os.makedirs(out_dir, exist_ok=True)
    for name, feats in (("Frio_Leases", leases), ("Frio_Units", units), ("Frio_Wells", wells)):
        path = os.path.join(out_dir, f"{name}_EPSG4326.geojson")
        write_layer(path, name, feats)
        print(f"wrote {path}: {len(feats)} features")

    types = collections.Counter(u["properties"]["Unit Type"] for u in units)
    print(f"leases: {len(leases)} tracts on {len(per_lease)} leases tie to the schedule cell for cell; "
          f"filled from the workbook: {dict(filled)}")
    print(f"units: {len(units)} ({dict(types)}); paired by geometry: {pairing}")
    print(f"wells: {len(wells)} ({dict(collections.Counter(w['properties']['Status'] for w in wells))}); "
          f"lateral midpoint inside its unit: {well_inside}; WI equal to the unit pooled WI: {pooled}")
    print(f"units filed under a different county in the summary: "
          f"{[u['properties']['UnitID'] for u in units if u['properties']['County'] != u['properties']['SUMMARY_COUNTY']]}")
    print(f"unit summary NA_ppls = WI_ppls x GrossAcres on {na_ok} of {len(summary)} units")


SPLIT_OUTSIDE = "OUTSIDE"
SPLIT_SLIVER = 0.01


def unit_split(lease_feats, unit_feats):
    """Each tract's share of its mapped area inside each Frio unit, as
    "UNIT=share;UNIT=share" (largest first, six decimals), with OUTSIDE for the
    part inside no unit. A share is an area ratio within one tract, so plain
    lon/lat areas give it (a linear scale leaves ratios unchanged). Where unit
    outlines overlap, shares are scaled to the area inside any unit, so a tract
    is never counted twice; a unit share or an outside part under 1% (boundary
    slivers between the two shapefiles) goes to the tract's largest unit.
    Shares add to exactly 1 on every tract (the rounding remainder goes to the largest)."""
    from shapely.geometry import shape
    from shapely.ops import unary_union
    from shapely.strtree import STRtree
    ug = [shape(f["geometry"]).buffer(0) for f in unit_feats]
    uid = [f["properties"]["UnitID"] for f in unit_feats]
    tree = STRtree(ug)
    out = []
    for f in lease_feats:
        g = shape(f["geometry"]).buffer(0)
        a = g.area
        hits = list(tree.query(g))
        sh = {}
        for i in hits:
            v = g.intersection(ug[i]).area / a if a > 0 else 0
            if v > 0:
                sh[uid[i]] = v
        inside = min(1.0, g.intersection(unary_union([ug[i] for i in hits])).area / a) if a > 0 and hits else 0.0
        tot = sum(sh.values())
        if tot > 0:
            sh = {k: v * inside / tot for k, v in sh.items()}
        big = max(sh, key=sh.get) if sh else None
        for k in [k for k, v in sh.items() if v < SPLIT_SLIVER and k != big]:
            sh[big] += sh.pop(k)
        if 1 - inside >= SPLIT_SLIVER or not sh:
            sh[SPLIT_OUTSIDE] = 1 - inside
        else:
            sh[big] += 1 - inside
        t = sum(sh.values())
        parts = sorted(((k, round(v / t, 6)) for k, v in sh.items()), key=lambda kv: (-kv[1], kv[0]))
        parts[0] = (parts[0][0], round(1 - sum(v for _, v in parts[1:]), 6))  # rounding remainder to the largest, so shares add to 1
        out.append(";".join(f"{k}={v:.6f}" for k, v in parts))
    return out


def split(layer_dir):
    """Recompute UNIT_SPLIT (unit_split) on the tracked leases layer, in place."""
    lpath = os.path.join(layer_dir, "Frio_Leases_EPSG4326.geojson")
    upath = os.path.join(layer_dir, "Frio_Units_EPSG4326.geojson")
    llayer = json.load(open(lpath, encoding="utf-8"))
    units_fc = json.load(open(upath, encoding="utf-8"))["features"]
    for f, v in zip(llayer["features"], unit_split(llayer["features"], units_fc)):
        f["properties"]["UNIT_SPLIT"] = v
    write_layer(lpath, llayer.get("name", "Frio_Leases"), llayer["features"])
    fs = [f["properties"] for f in llayer["features"]]
    multi = sum(1 for p in fs if ";" in p["UNIT_SPLIT"])
    outside = round(sum((p.get("NET_AC") or 0) * float(x.split("=")[1]) for p in fs for x in p["UNIT_SPLIT"].split(";") if x.startswith(SPLIT_OUTSIDE + "=")), 4)
    print(f"wrote {lpath}: {len(fs)} tracts; {multi} split across more than one part; net acres outside every unit {outside}")


def write_layer(path, name, feats):
    with open(path, "w", encoding="utf-8") as fh:
        fh.write(json.dumps({"type": "FeatureCollection", "name": name, "features": feats}, separators=(",", ":"), ensure_ascii=False) + "\n")


def units(layer_dir):
    """Recompute every unit field that comes from the lease tracts (tract_fields) from the
    tracked Frio_Leases layer, in place in the tracked Frio_Units layer. Needs none of the
    VDR sources: the leases layer already carries each tract's UNIT_SPLIT (run split
    first if the outlines changed)."""
    lpath = os.path.join(layer_dir, "Frio_Leases_EPSG4326.geojson")
    upath = os.path.join(layer_dir, "Frio_Units_EPSG4326.geojson")
    leases = [f["properties"] for f in json.load(open(lpath, encoding="utf-8"))["features"]]
    ulayer = json.load(open(upath, encoding="utf-8"))
    tracts_in = tract_parts(leases, {f["properties"]["UnitID"] for f in ulayer["features"]})
    years = expiry_years(leases)
    for f in ulayer["features"]:
        props = f["properties"]
        for k in [k for k in props if k in TRACT_FIELDS or k == "HBP_NET_AC" or k.startswith("EXP_")]:
            del props[k]
        props.update(tract_fields(tracts_in.get(props["UnitID"], []), years))
    write_layer(upath, ulayer.get("name", "Frio_Units"), ulayer["features"])
    tot = {k: round(sum(f["properties"][k] for f in ulayer["features"]), 4) for k in ["FRIO_NET_AC", "HBP_NET_AC", "OPEN_NET_AC"] + [f"EXP_{y}" for y in years]}
    print(f"wrote {upath}: {len(ulayer['features'])} units; net acres {tot}")


if __name__ == "__main__":
    if len(sys.argv) == 8 and sys.argv[1] == "build":
        build(*sys.argv[2:])
    elif len(sys.argv) == 3 and sys.argv[1] == "units":
        units(sys.argv[2])
    elif len(sys.argv) == 3 and sys.argv[1] == "split":
        split(sys.argv[2])
    else:
        raise SystemExit(__doc__)
