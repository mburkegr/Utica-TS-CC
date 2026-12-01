#!/usr/bin/env python3
"""
Builds the live type-curve library the app ships with from the tracked rows.

    python3 data/scripts/build_type_curves.py build \
        data/source/type_curves.csv \
        data/type_curve_library.json

    python3 data/scripts/build_type_curves.py extract <workbook.xlsx> \
        data/source/type_curves.csv      # refresh the rows from a new library

`data/source/type_curves.csv` is the tracked source of truth: one row per curve
per month (tc_name, base_lateral, month, oil, gas), sorted by curve then month,
so a diff shows exactly which curves and months moved. `extract` regenerates it
from a type-curve workbook (sheets `tc_metadata`: tc_name, base_lateral and
`tc_monthly`: tc_name, month, oil, gas) and needs openpyxl; `build` is stdlib
only and is what CI re-runs to prove the committed JSON matches the committed
rows. Oil is bbl/month and gas is Mcf/month of raw wellhead gas, gross per well
at the curve's base lateral.

`extract` applies the owner-approved corrections in CORRECTIONS and records
each one on a comment line in the CSV. Every correction checks that the
workbook still has the error it fixes and stops if it does not, so a corrected
workbook cannot be corrected twice: delete the entry instead.

This library is data, not engine behaviour. The reconciliation suite
deliberately does NOT read it: it reads `data/validation_type_curve_library.json`,
the frozen library the Python golden fixtures were generated from. Refreshing
type curves therefore cannot move a reconciliation result. See
ENGINE_VALIDATION_SUMMARY.md section 9.
"""

import csv
import hashlib
import json
import sys

HEADER = ["tc_name", "base_lateral", "month", "oil", "gas"]
UNITS = {
    "oil": "bbl/month gross per well at base_lateral",
    "gas": "Mcf/month raw wellhead gas gross per well at base_lateral",
}
SHA_PREFIX = "# source_sha256="

# Owner-approved corrections to the 2026-12-01 workbook (sha256 a21a9cee...).
#  - TC 24 and 25 were entered in thousands (Mbbl and MMcf per month) while
#    every other curve is in bbl and Mcf; scaled by 1,000 they match the GIS
#    Type Curve Areas' EURs. The guard: a curve still in thousands peaks below
#    10,000 Mcf/month of gas, where every curve in Mcf peaks far above it.
#  - TC 5's base lateral is 10,000 ft, not the workbook's 15,000; 10,000 is the
#    GIS BASE_LL and makes its EUR per foot match the map.
CORRECTIONS = {
    "24_south_oil": {"scale": 1000},
    "25_south_rich_condensate": {"scale": 1000},
    "5_north_lean_condensate": {"base_lateral": (15000, 10000)},
}
THOUSANDS_PEAK_GAS = 10_000


def clean_tc_name(name):
    """Identical to engine/typecurve.ts cleanTcName and model.clean_tc_name."""
    return str(name).strip().lower().replace(" ", "_")


def positive_finite(v):
    return v == v and v not in (float("inf"), float("-inf")) and v > 0


def read_rows(csv_path):
    """Returns ({raw_name: curve}, source_sha256). Applies the same rules as loadTypeCurveLibrary."""
    with open(csv_path, newline="", encoding="utf-8") as fh:
        lines = fh.read().splitlines()
    sha = ""
    while lines and lines[0].startswith("#"):
        head = lines.pop(0)
        if head.startswith(SHA_PREFIX):
            sha = head[len(SHA_PREFIX):].strip()
    reader = csv.DictReader(lines)
    if reader.fieldnames != HEADER:
        raise SystemExit(f"expected header {HEADER}, got {reader.fieldnames}")

    curves = {}
    for r in reader:
        name = r["tc_name"].strip()
        ll, month, oil, gas = float(r["base_lateral"]), int(r["month"]), float(r["oil"]), float(r["gas"])
        if not positive_finite(ll):
            raise SystemExit(f"{name}: base_lateral must be a positive number, got {ll!r}")
        for label, v in (("oil", oil), ("gas", gas)):
            if v != v or v in (float("inf"), float("-inf")) or v < 0:
                raise SystemExit(f"{name} month {month}: {label} must be a finite non-negative number, got {v!r}")
        c = curves.setdefault(name, {"base_lateral": ll, "months": [], "oil": [], "gas": []})
        if c["base_lateral"] != ll:
            raise SystemExit(f"{name}: base_lateral changes between rows ({c['base_lateral']} vs {ll})")
        c["months"].append(month); c["oil"].append(oil); c["gas"].append(gas)
    if not curves:
        raise SystemExit("the type-curve file does not contain any rows")

    keys = {}
    for name, c in curves.items():
        if c["months"] != list(range(1, len(c["months"]) + 1)):
            raise SystemExit(f"{name}: months must run 1..N in order with no gaps")
        k = clean_tc_name(name)
        if k in keys:
            raise SystemExit(f"{name} and {keys[k]} are the same curve name once cleaned ({k})")
        keys[k] = name
    return curves, sha


def build(csv_path, json_path):
    curves, sha = read_rows(csv_path)
    out = {}
    for name, c in curves.items():
        ll = c["base_lateral"]
        out[clean_tc_name(name)] = {
            "raw_name": name,
            "base_lateral": int(ll) if ll == int(ll) else ll,
            "months": c["months"], "oil": c["oil"], "gas": c["gas"],
        }
    lib = {"source_sha256": sha, "units": UNITS, "curves": out}
    with open(json_path, "w", encoding="utf-8") as fh:
        json.dump(lib, fh, indent=1)
        fh.write("\n")

    lls = sorted({c["base_lateral"] for c in out.values()})
    print(f"wrote {json_path}")
    print(f"  curves       : {len(out)}  ({min(len(c['months']) for c in out.values())}"
          f"..{max(len(c['months']) for c in out.values())} months)")
    print(f"  base laterals: {', '.join(str(x) for x in lls)}")
    print(f"  source       : {sha or '(none recorded)'}")


def apply_corrections(meta, monthly):
    """Mutates meta {name: base_lateral} and monthly {name: [(month, oil, gas)]}; returns the CSV notes."""
    notes = []
    for name, fix in CORRECTIONS.items():
        if name not in meta:
            raise SystemExit(f"correction for {name}: the curve is not in the workbook; delete the entry")
        if "scale" in fix:
            peak = max(g for _, _, g in monthly[name])
            if peak >= THOUSANDS_PEAK_GAS:
                raise SystemExit(f"correction for {name}: gas already peaks at {peak:,.0f} Mcf/month, so the workbook "
                                 f"is no longer in thousands; delete the entry")
            f = fix["scale"]
            monthly[name] = [(m, round(o * f, 6), round(g * f, 6)) for m, o, g in monthly[name]]
            notes.append(f"{name}: oil and gas x{f} (workbook in Mbbl/MMcf per month)")
        if "base_lateral" in fix:
            was, now = fix["base_lateral"]
            if meta[name] != was:
                raise SystemExit(f"correction for {name}: workbook base_lateral is {meta[name]}, not {was}; "
                                 f"delete the entry if it is now {now}")
            meta[name] = now
            notes.append(f"{name}: base_lateral {was} -> {now}")
    return notes


def extract(xlsx_path, csv_path):
    import openpyxl  # only the refresh path needs it

    wb = openpyxl.load_workbook(xlsx_path, read_only=True, data_only=True)
    grids = {}
    for sheet, cols in (("tc_metadata", ["tc_name", "base_lateral"]), ("tc_monthly", ["tc_name", "month", "oil", "gas"])):
        if sheet not in wb.sheetnames:
            raise SystemExit(f"expected a sheet named {sheet!r}, got {wb.sheetnames}")
        rows = list(wb[sheet].iter_rows(values_only=True))
        head = [str(c).strip().lower() if c is not None else "" for c in rows[0][:len(cols)]]
        if head != cols:
            raise SystemExit(f"{sheet}: expected columns {cols}, got {head}")
        grids[sheet] = [r[:len(cols)] for r in rows[1:] if r and r[0] is not None]

    meta = {}
    for name, ll in grids["tc_metadata"]:
        name = str(name).strip()
        if name in meta:
            raise SystemExit(f"tc_metadata lists {name} twice")
        meta[name] = float(ll)
    monthly = {}
    for name, month, oil, gas in grids["tc_monthly"]:
        monthly.setdefault(str(name).strip(), []).append((int(month), float(oil), float(gas)))
    if set(meta) != set(monthly):
        raise SystemExit(f"curves in only one sheet: metadata-only {sorted(set(meta) - set(monthly))}, "
                         f"monthly-only {sorted(set(monthly) - set(meta))}")

    notes = apply_corrections(meta, monthly)
    order = sorted(meta, key=lambda n: (0, int(n.split("_")[0])) if n.split("_")[0].isdigit() else (1, n))

    sha = hashlib.sha256(open(xlsx_path, "rb").read()).hexdigest()
    with open(csv_path, "w", newline="", encoding="utf-8") as fh:
        fh.write(f"{SHA_PREFIX}{sha}\n")
        for n in notes:
            fh.write(f"# correction: {n}\n")
        w = csv.writer(fh, lineterminator="\n")
        w.writerow(HEADER)
        for name in order:
            ll = meta[name]
            for month, oil, gas in sorted(monthly[name]):
                w.writerow([name, int(ll) if ll == int(ll) else ll, month, repr(oil), repr(gas)])

    curves, _ = read_rows(csv_path)  # fail here rather than at build time
    print(f"wrote {csv_path}: {len(curves)} curves, {sum(len(c['months']) for c in curves.values())} rows")
    for n in notes:
        print(f"  correction: {n}")
    print(f"  source sha256: {sha}")


def main():
    args = sys.argv[1:]
    if args[:1] == ["build"] and len(args) == 3:
        build(args[1], args[2])
    elif args[:1] == ["extract"] and len(args) == 3:
        extract(args[1], args[2])
    else:
        raise SystemExit(__doc__)


if __name__ == "__main__":
    main()
