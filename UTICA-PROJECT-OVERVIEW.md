# Utica Project Overview

Written 2026-12-16 from the repository at commit `995d83f` (main, after PR #87). It is meant for an engineer who will plan how to connect this project to the reserves, Evaluation and land systems.

How to read it:

- **Fact** means it is in the code, the data or the repo's own docs, and the source is named.
- **Not in the repo** means nothing in this repository records it. Those gaps are collected in section 10 as questions for the owner. I have not filled them with guesses.
- Counts and totals were measured from the committed files on 2026-12-16. No data values are reproduced here, only columns, counts and totals.

---

## 1. Purpose

**What it does.** The project is the "Master Utica Artifact": one self-contained web page with two modules.

- **Deal Model** (subtitle "Acreage underwriting"). It underwrites Utica / Point Pleasant acreage and drilling units. A deal is a set of "slots" (one per unit or drilling location). The model runs type curves through pricing, NGL, costs, taxes, ownership, Dale promote and carry, and returns IRR, MOIC, payback, cash-flow tables and sensitivities. Other tabs cover:
  - Acreage Trade: valuing a swap of acreage
  - PDP Valuation: producing wells from an ARIES forecast
  - Unit Analysis: D&C cost of picked ODNR units
  - Frio Units: a specific acquisition, "Frio II"
  - Archived Deals
- **GIS.** A Leaflet map of the Ohio Utica area with reference geography, type-curve areas, ODNR units and drilling units, the company's own acreage position, the Frio data room layers, and a geology risk overlay.

The engine is a TypeScript port of an earlier Python/Streamlit model (`Utica-Model-V7`, commit `92cad9a5`). It is reconciled to that model line by line (`utica-deal-model/ENGINE_VALIDATION_SUMMARY.md`).

**Who uses the output and for which decisions.** The repository does not name its audience or the decisions it feeds:

- No IC, budget, board or investor-relations use appears anywhere in the code or docs.
- The code supports deal screening and bid setting: $/acre bids, bid at a target IRR, carry value per acre, trade ratios, and PDP value at an offer price.
- The main shareable output is an HTML "Download for export" built for pasting into an email (`ui/export/emailReport.ts`).
- The artifact is shared with named users, not the whole organization (`read: users` on the live artifact).

Who receives what, and whether the numbers go to IC, budget, board or IR, has to come from the owner (section 10).

---

## 2. Folder map

Everything lives under `utica-deal-model/`. Git history in this repo starts 2026-12-07, when the code was imported; earlier history is in the original working repo, which is not here. "Current" means used by today's build or tests. "Old" means a historical snapshot kept for reference.

| Path | What it is | Status |
|---|---|---|
| `CLAUDE.md` | Standing rules for anyone working in the repo: engine locked, branch-and-PR, how publishing works | Current |
| `.github/workflows/ci.yml` | CI. Runs typecheck, GIS digest check, rebuilds the price deck, type curves and `dist/index.html` and fails on any diff, then runs the full test suite | Current |
| `utica-deal-model/README.md` | Layout, commands, price and type-curve refresh, PDP, Frio, Acreage Trade | Current |
| `utica-deal-model/ENGINE_VALIDATION_SUMMARY.md` | Reconciliation to the Python model, approved divergences, later approved methodology additions (sections 10 to 14) | Current (sections 1 to 8 dated 2026-09-18) |
| `utica-deal-model/ARCHITECTURE_GIS.md` | GIS design, every layer's provenance, refresh steps, asset publishing | Current |
| `utica-deal-model/PHASE1_COMPLETION.md` | Phase 1 delivery note, 2026-09-18 | Old (describes the first release; the paths in it, `ts-engine/`, no longer exist) |
| `utica-deal-model/full_suite_report.txt` | Saved output of a full test run | Old snapshot from the 2026-12-07 import; not regenerated since |
| `utica-deal-model/reconciliation_report_all_modules.txt` | Saved reconciliation output | Old snapshot, same date |
| `utica-deal-model/build.mjs` | esbuild script that writes the single HTML file | Current |
| `utica-deal-model/package.json`, `package-lock.json`, `tsconfig.json` | Node toolchain (React 18, Leaflet 1.9.4, esbuild, tsx, TypeScript) | Current |
| `engine/` | The locked calculation engine, 17 modules (`types`, `prepare`, `pricing`, `ngl`, `ownership`, `well`, `layers`, `calendar`, `promote`, `rollup`, `returns`, `sensitivities`, `reporting`, `carryValue`, `pdp`, `deal`, `months`); public surface `engine/index.ts` | Current, locked |
| `ui/` | React interface. `screens/` (one file per tab), `adapters/` (bridges to engine, db, downloads, uploads), `state/` (reducer, defaults, draft autosave), `export/` (email report), `format/` (CSV builders), `charts/`, `gis/` (map module), `shell/` (Deal Model / GIS switch) | Current |
| `gis/` | Framework-free GIS library: layer registry, loaders, hit test, search, Frio unit logic, the Excel writer for the crosswalk | Current |
| `gis-data/base/` | Reference layers: counties, townships, phase windows | Current |
| `gis-data/layers/` | Optional layers (section 4) | Current |
| `gis-data/source/` | Tracked sources: `unit_dc.csv` and the three geology map images | Current |
| `gis-data/scripts/` | Python converters, one per layer, and `manifest.mjs` (digests, asset ids) | Current. `build_frio_leases.py` is superseded by `build_frio.py` but kept as a library |
| `gis-data/manifest.json` | For each layer: file, sha256 and the published asset id | Current |
| `data/source/` | Tracked sources: `price_deck.csv`, `type_curves.csv` | Current |
| `data/scripts/` | `build_price_deck.py`, `build_type_curves.py` (extract from workbook, build JSON) | Current |
| `data/price_file_library.json`, `data/type_curve_library.json` | Generated live deck and curves, inlined into the page | Current |
| `data/validation_price_deck.json`, `data/validation_type_curve_library.json` | Frozen deck and curves the reconciliation suite reads; hashes pinned in tests | Frozen on purpose, not stale |
| `dist/index.html` | The built artifact, about 0.84 MB | Current build of main (CI enforces it) |
| `fixtures/utica_fixtures.zip` | Golden fixtures from the Python model, 14 cases, about 9.5 MB | Frozen |
| `harness/` | Python harness that generated the fixtures from the Python model, plus `TOLERANCES.md` | Old but kept: only needed if the fixtures are ever regenerated |
| `diagnostics/compare_inputs.ts` | Diffs one deal's monthly cash flows against a Python audit export | Occasional-use tool |
| `tests/` | 53 test programs run by `tests/run_all.ts`, plus helpers | Current |

---

## 3. Data sources

The refresh cadence is **not recorded** for any source. The "observed" column below is taken from git history (which starts 2026-12-07), so it reflects one busy month, not a schedule. "Copy in use" is the vintage of the data now built into the page.

| Input | What it is | From whom / where | Format in repo | Copy in use | Observed refreshes |
|---|---|---|---|---|---|
| **Land system export (PAK)**: own Ohio leasehold and minerals | Shapefile `PAK_OH_Leasehold_Minerals_12022026`, Web Mercator | Internal land system. The repo calls it "the land system export"; it does not say who produces it | Built into `Acreage_Position_EPSG4326.geojson`; the shapefile itself is not tracked | 2026-12-02 export | Once (2026-12-08) |
| **Platte River export** | Not in the repo | n/a | n/a | n/a | Nothing references it. The only land data is the PAK export above and the Frio lease schedule |
| **ODNR Unitizations** | Approved and pending drilling units | ODNR Division of Oil and Gas Resources Management, public shapefile | `ODNR_Units_EPSG4326.geojson` | 2026-12-01 extract (821 records, plus 10 units kept by hand) | Once since import; the previous extract is also documented |
| **ODNR Horizontal Drilling Units** | Areas drilled horizontal wells produce from | ODNR, public shapefile | `ODNR_Drilling_Units_EPSG4326.geojson` | Downloaded 2026-12-07 (1,016 records) | Once |
| **Unit D&C workbook** | D&C $/ft, wells and average lateral per unit hearing | Upstream workbook, "outside the repo"; the source is not named. It is probably a running table built from ODNR unit applications and hearing notices (unconfirmed) | `gis-data/source/unit_dc.csv` (402 rows) then `ODNR_Units_DC_EPSG4326.geojson` | Latest hearing in the file is 2026-11-12 | Once (2026-12-07) |
| **Enverus** | Not in the repo | n/a | n/a | n/a | Nothing references it |
| **Operator AFEs** | Not in the repo as AFEs | n/a | n/a | n/a | D&C is entered per slot in $/ft. The only D&C data set is the Unit D&C table above |
| **Type curves** | Monthly oil and gas per well at a base lateral | The owner's type-curve workbook (sheets `tc_metadata`, `tc_monthly`); the author is not named | `data/source/type_curves.csv` then `data/type_curve_library.json` | Workbook of 2026-12-10 (sha256 prefix `1c954553`) | 2026-12-01, 2026-12-02, 2026-12-10 |
| **Price deck** | Monthly WTI and Henry Hub strip | A price workbook (first sheet `month`, `oil_price`, `gas_price`); the provider is not named. The as-of date is typed in, because the workbook does not carry one | `data/source/price_deck.csv` then `data/price_file_library.json` | Strip as of 2026-12-15 | 2026-12-08, 2026-12-11, 2026-12-15 |
| **Type Curve Areas map** | 30 polygons, one per TC number | Owner's GIS file, dated 09/21/2026 in its filename | `Utica_TC_Areas_09212026_EPSG4326.geojson` | 2026-09-21 | None since import |
| **Phase windows, counties, townships** | Reference geography | Phase windows: owner's file. Counties and townships: Census TIGER 2025 | `gis-data/base/` | 2025 TIGER | None |
| **Geology risk maps** | Red/yellow/green zoning, Big Lime 2nd-order residual | EMF Geoscience (AOI 2: 2025-04-14; AOI 3: 2026-08-11); the first map is untitled | Images in `gis-data/source/`, traced to `Geo_Overlay_EPSG4326.geojson` | Those dates | 2026-12-08, 2026-12-09 |
| **Frio II data room** | Lease shapefile and lease schedule, units shapefile, wells shapefile, TenOaks `Frio_Unit_Assessment.xlsx` | Seller's data room; TenOaks prepared the assessment | Three `Frio_*` layers; the sources are not tracked | Lease shapefile export of 2026-12-09 (the 2026-11-30 copy lacks the unit join) | 2026-12-10 to 2026-12-15 |
| **ARIES forecast export** (reserves) | Per-well monthly gross oil and gas, WI, NRI | ARIES, exported by hand. Columns `Propnum, Well, API10, ..., GR_TOTAL_WI, GR_TOTAL_NRI, Prod_Mth, Gross_Oil_Bbls, Gross_Gas_Mcf` | Uploaded or pasted on the PDP tab at run time; never stored in the repo | Whatever the user uploads; saved packages live in the artifact `db` | On demand |
| **Golden fixtures** | Python model outputs for 14 test cases | Generated by `harness/` from `Utica-Model-V7` | `fixtures/utica_fixtures.zip` | 2026-09 | Frozen |

Other model inputs are typed in by the user and have no external feed: NGL component tables, LOE, fees, differentials, taxes, net acres, bids, carry and Dale terms. The defaults are in `ui/state/defaults.ts`.

---

## 4. GIS layers

All layers are GeoJSON, RFC 7946, **EPSG:4326** (lon/lat). Shapefiles are converted outside the browser by the scripts in `gis-data/scripts/`. "Source projection" is what the converter read.

| Layer (registry id) | File | Rows, geometry | Source projection | Key fields | Drawn as |
|---|---|---|---|---|---|
| Counties (`ref.counties`) | `base/Utica_Area_Counties_2025.geojson` | 10 polygons | TIGER, geographic | `GEOID`, `NAME`, `NAMELSAD`, `ALAND`, `AWATER` (7 fields) | Blue outline with name labels. Always on |
| Townships (`ref.townships`) | `base/Utica_Area_Townships_Only_2025.geojson` | 168 (156 Polygon, 12 MultiPolygon) | TIGER, geographic | `GEOID`, `NAME`, `COUNTY_NAME`, `ALAND` (10 fields) | Thin dashed sky-blue outline; labels optional at zoom 10 and above. Always on |
| **General / phase windows** (`ref.phase_windows`) | `base/OH_TC_Areas_EPSG4326.geojson` | 19 polygons | not recorded | `Id` (0 on every row, so not usable), `Area` (for example "North Rich Condensate") | Unfilled white outline; the phase is read from `Area`. Always on |
| **TC Areas** (`opt.tc_areas`) | `layers/Utica_TC_Areas_09212026_EPSG4326.geojson` | 30 polygons | not recorded | `TC_NUMBER` (1 to 30), `NAME`, `AOI`, `SPACING`, `BASE_LL`, `OIL_EUR`, `GAS_EUR`, `CONFIDENCE`, `Shape_Area` | Badge label with the TC number. The popup shows the model curve, base lateral and EURs from the type-curve library, not the map's own EUR fields |
| **ODNR Units** (`opt.odnr_units`) | `layers/ODNR_Units_EPSG4326.geojson` | 829 (828 Polygon, 1 MultiPolygon) | NAD83 StatePlane Ohio South, US ft (from the `.prj`) | `UNIT_ID` (slug made by the build), `UNIT_NAME`, `ORDER_NO`, `OPERATOR`, `STATUS` (EFF 761, PEN 57, COI 11), `FORMATION`, `ACRES`, `EDIT_DATE`, `SOURCE_NOTE` | Filled by status, canvas-drawn. Searchable, filterable by operator, selectable for Unit Analysis |
| Unit D&C (`opt.unit_dc`) | `layers/ODNR_Units_DC_EPSG4326.geojson` | 363 polygons (copied from ODNR Units) | as above | `UNIT_ID`, `UNIT_NAME`, `OPERATOR`, `STATUS`, `ACRES`, `DC_PER_FT`, `HEARING_DATE`, `WELLS`, `AVG_LATERAL_FT` | Heat map in six $/ft bands, labeled with the cost |
| **ODNR Drilling Units** (`opt.drilling_units`) | `layers/ODNR_Drilling_Units_EPSG4326.geojson` | 1,014 (883 Polygon, 131 MultiPolygon) | as ODNR Units | `DU_ID` (made by the build), `PAD_ID`, `API_WELLNO` (961 blank), `ACRES` | One teal style, canvas |
| Geo overlay (`opt.geo_overlay`) | `layers/Geo_Overlay_EPSG4326.geojson` | 22 polygons | Traced from images, fitted to township corners | `GEO_ID`, `ZONE` (red/yellow/green), `MAP` | Shown as high / moderate / good risk |
| **Acreage Position** (`opt.acreage_position`) | `layers/Acreage_Position_EPSG4326.geojson` | 942 (927 Polygon, 15 MultiPolygon): 883 Leasehold, 59 Minerals | Web Mercator (EPSG:3857) | `TRACT_ID` (source `combined`), `CATEGORY`, `EFFECTIVE_DATE`, `NET_ACRES`, `LESSOR`, `LESSEE` | Blue leasehold, magenta minerals; top of the draw order |
| **Frio Leases** (`opt.frio_leases`) | `layers/Frio_Leases_EPSG4326.geojson` | 1,174 tracts on 494 leases (1,137 Polygon, 37 MultiPolygon) | WGS 84 geographic | 61 fields: the full lease schedule (`LEASE_NO`, `LESSOR`, `OGL_DATE`, `PRIM_TERM`, `EXP_DATE`, `LEASE_STAT`, `GROSS_AC`, `NET_AC`, `TRACT_WI`, `TRACT_NRI`, payments, Pugh, pooling and other clauses), plus `FRIO_ID`, `SOURCE_ROW`, `Maj_UnitID`, `All_UnitID`, `UNIT_TYPE`, `UNIT_OPER`, `UNIT_SPLIT` | Orange family by lease status; filters, totals, CSV and the Excel lease-to-unit crosswalk |
| Frio Units (`opt.frio_units`) | `layers/Frio_Units_EPSG4326.geojson` | 184 (181 Polygon, 3 MultiPolygon): 45 named, 139 upside | WGS 84 | 36 fields: `UnitID`, `Operator`, `County`, `Unit Type`, `GrossAcres`, `WI_ppls`, `NRI_ppls`, `NA_ppls`, well counts by category, `FRIO_NET_AC`, `HBP_NET_AC`, `OPEN_NET_AC`, `NEXT_EXP`, `EXP_2026` to `EXP_2035` | Solid for named units, dashed for upside; risk-color fill; tag mode sends a unit to the Deal Model |
| Frio Wells (`opt.frio_wells`) | `layers/Frio_Wells_EPSG4326.geojson` | 572 laterals (564 LineString, 8 MultiLineString) | WGS 84 | 31 fields: `PropNum`, `API10`, `WellName`, `Operator`, `Status`, `Rescat` (PDP 71, DUC 9, permitted 3, not yet permitted 40, upside location 449), `LatLength (ft)`, `UnitID`, `WI (Dec.)`, `NRI (Dec.)` | Lines colored by reserve category |

Two of the layer names the brief asked about need care:

- **"Drilling units"** is ODNR's Horizontal Drilling Units layer.
- **"Leases"** exists only for Frio. The company's own leases appear only as Acreage Position tracts, which carry 6 fields and no lease terms.

The browser loads every layer from the artifact's own asset store (`/_blob/<id>`). The ids are recorded in `gis-data/manifest.json`, and CI checks each file's sha256 against that manifest.

---

## 5. Type curves

- **How many.** 40 curves in the live library (`data/type_curve_library.json`, generated from `data/source/type_curves.csv`, which has 14,400 rows: 40 curves × 360 months; columns `tc_name, base_lateral, month, oil, gas`).
  - 30 are numbered 1 to 30 and match the 30 TC Areas.
  - Ten have no area: `20_core_lean_condensate_s_v2`, `31_marcellus_south_dry_gas_east`, `40_19_plus_60_20_v2`, five `chief_*` curves, `fuchs` and `rfr_oil`.
- **Frozen validation library.** A separate set of 67 curves, the pre-December library, is kept frozen for reconciliation only (`data/validation_type_curve_library.json`).
- **Units.** Oil in bbl/month and raw wellhead gas in Mcf/month, gross per well at the curve's base lateral, 360 months.
- **How they were built.** The repo does not record the forecasting method (decline parameters, analog wells, software). It records only what was done to the delivered workbook:
  - TC 24 and 25 were delivered in thousands and are scaled ×1,000 by an owner-approved correction in `build_type_curves.py`.
  - TC 5's base lateral was corrected at the source in the 2026-12-02 workbook.
  - `40_19_plus_60_20_v2` is a month-by-month blend: 40% TC 19 and 60% TC 20 v2.
  - `20_..._v2` has TC 20's gas and twice its oil (from the test descriptions).
- **Base lateral.** 15,000 ft for 34 curves, 10,000 ft for 4 (TC 5, 6, 7 and 31), 12,500 ft for TC 25, 13,599 ft for `fuchs`. The engine scales volumes linearly from the base lateral to the slot's lateral, then applies the slot's TC risk factor.
- **Mapping to TC Areas.**
  - Each area's `TC_NUMBER` matches the curve with that number prefix. Where a `_v2` exists, the original curve represents the area.
  - `tests/type_curve_library.test.ts` requires every one of the 30 curves' gas EUR per foot to fall within 15% of its area's `GAS_EUR`.
  - The map file's own `BASE_LL`, `OIL_EUR` and `GAS_EUR` disagree with the workbook for TC 7, 8, 20, 24 and 28, so the popup shows workbook figures only. The map's `BASE_LL` is stored in thousands of feet (15, 10, 12).
  - For Frio units, the curve comes from the TC Area under the unit's label point. 128 of 184 Frio units fall in no area and get no curve.
- **Last updated.** Workbook of 2026-12-10, which added one curve; the other 39 curves are unchanged from the earlier December extract. TC Areas map: 2026-09-21.

---

## 6. The underwriting model

All of this is in `engine/` and is locked. Changing a formula needs the owner's approval and a fixture reconciliation.

**Inputs per slot** (`SlotInput` in `engine/types.ts`):

- Type curve, gross wells, lateral length (ft), TC risk multiplier, spud month, flowback delay (months)
- Net acres, unit acres (or calculated as gross wells × lateral / 50), % unitized, lease NRI
- D&C $/ft, bid $/acre
- Oil and gas differentials; oil, gas and NGL opex; fixed LOE $/well/month; NGL yield (GPM)
- Upstream G&P fee and gas transport fee (split-fees method only); optional NGL profile
- Dale flags (promote, unit id, payout group, first-well carry)
- Carry (on/off, %, type `cost` or `wi_given_up`, seller net acres)
- Labels the engine never reads: slot name, trade package, Frio unit id and status

**Inputs per deal** (`DealInputs`):

- Effective date
- Pricing mode (flat or file), flat or terminal prices, strip months
- D&C, bid and carry overrides
- Severance (per unit or %) and ad valorem
- Gas cost method
- Ethane recovery switch and the NGL component tables (content, recovery, shrink, $/gal) with named NGL profiles
- Dale initial interest, reversion % and payout multiple

**Working interest and net wells** (`engine/ownership.ts`):

- unit acres = entered unit acres, or gross wells × lateral ft / 50
- WI = net acres / unit acres × % unitized
- net wells = WI × gross wells
- acquisition cost = net acres × bid (bid floor $1/acre; a deal-level bid override wins when on)

**Dale promote and carry** (`engine/layers.ts`, `engine/promote.ts`). All interests multiply WI; they are not WI points.

1. **Dale initial interest.** On promoted slots, Dale takes its initial share (default 6.25%) of WI first. The "GR parties" keep the rest.
2. **Dale first-well carry.** If on, the GR parties also fund Dale's share of one well's D&C.
3. **Carry, two structures.**
   - *WI given up* (the original): D&C is paid at the full post-Dale WI, and from first production our WI drops by the carry %.
   - *Cost carry* (approved 2026-12-01; the default for new slots): our WI is unchanged, and we also pay the carry % of the seller's D&C share. The seller's WI is seller net acres / unit acres × % unitized. This is booked as a separate D&C line.
4. **Dale back-in (promote).**
   - Per payout group: investment = acquisition + all funded D&C; distributions = positive monthly operating cash flow at the pre-carry interest.
   - When cumulative distributions / cumulative investment reaches the payout multiple, the back-in starts the next month and lasts permanently.
   - From then on our production economics are scaled by (1 − reversion %).

**NGL and pricing** (`engine/pricing.ts`, `engine/ngl.ts`, `engine/well.ts`):

- **Price modes.**
  - Flat mode: one oil and gas price for every month.
  - File mode: the deck price (WTI, Henry Hub) for the strip months, then the flat price. Sensitivities shift the whole deck in parallel.
- **Differentials.** Oil and gas differentials are added to price. There is no NGL differential.
- **Shrink and NGL volume.**
  - Shrink is the sum of component content × recovery × shrink factor.
  - Residue gas = raw gas × (1 − shrink).
  - NGL volume is theoretical: raw gas × GPM / 42.
- **NGL price.** The basket is a recovery-weighted $/gal across ethane, propane, isobutane, butane and pentanes. It is expressed as a fraction of WTI calibrated at a fixed $70 WTI base, and that fraction then moves with the monthly oil price.
- **Gas cost method.**
  - *Split fees* (new deals): the gas differential is basis only; G&P and gas LOE are charged per wellhead Mcf, transport per residue Mcf, and NGL T&F per recovered barrel.
  - *Combined differential* (original, and archived deals saved before 2026-12-14): GP&T is in the differential, gas opex is per residue Mcf, and NGL opex per theoretical barrel.
- **Taxes and economic limit.**
  - Severance is per unit or a % of revenue; ad valorem is a % of revenue.
  - The first month with negative operating cash flow shuts the well in permanently. There is no look-ahead.
- **Timing and horizon.** D&C is booked in the spud month. Production starts after the flowback delay. The horizon is the full type-curve life, with no 360-month cutoff.

**IRR, MOIC, payback** (`engine/returns.ts`), on the deal's monthly net cash flow (acquisition in the effective month, D&C, operating cash flow):

- IRR is XIRR on first-of-month dates, Actual/365, Newton's method with a bisection fallback (mirrors pyxirr).
- MOIC = sum of positive monthly cash flows / sum of negative ones, on the netted monthly series. This method was kept from the Python model and is flagged for later review.
- Payback is the interpolated date cumulative cash flow turns non-negative, in years from the start, over full life.
- Standalone and full-cycle returns run each slot as its own deal.

**Other outputs built on the same engine:**

- Sensitivity grids and a scenario matrix
- Carry value per acre (XNPV to the effective date)
- PDP valuation: per-well NRI revenue, WI costs, always on split fees, PV table by discount rate and price case, IRR at an offer price
- Acreage trade ratios and the bid at a target IRR

---

## 7. The Master Utica Artifact

- **Source.** This repository, `mburkegr/Utica-TS-CC`, folder `utica-deal-model/`. The entry point is `ui/main.tsx`.
- **Build.** `npm run build` runs `build.mjs`:
  - esbuild bundles the engine, the UI and the inlined JSON data into one minified script.
  - Leaflet's CSS and the app CSS are inlined.
  - React 18 is loaded from cdnjs, and Leaflet is loaded on demand when the GIS first opens.
  - The output is one file, `dist/index.html`. The build is deterministic, and CI fails a PR whose `dist/index.html` does not match a fresh build.
- **Files that feed it.**
  - *Inlined at build time:* `data/price_file_library.json`, `data/type_curve_library.json` and `gis-data/manifest.json` (for asset ids).
  - *Fetched at run time from the artifact's asset store:* the 12 GeoJSON layers in section 4, uploaded as `.json`.
  - *Stored in the artifact's own database (`db`) by viewers:* archived deals (`archived_deals`), PDP packages (`archived_pdp`, chunked) and Frio risk colors (`frio_risk`).
  - *Kept per browser in localStorage:* the working draft (`utica-ui-v1`), GIS preferences (`utica-gis-v1`) and the module choice.
- **Publish.** Publishing is manual; merging to `main` changes nothing users see. The steps:
  1. Rebuild.
  2. Read the live page and diff it against the new build. This check has already caught a build that reverted the title.
  3. Republish `dist/index.html` to the existing artifact, keeping `downloads`, `assets` and `db` in its capabilities.
- **The live artifact.** "Master Utica Artifact", https://claude.ai/artifact/KzC7NEQPUjAStZTGfVmkcx, shared with named users, live version `1797440489-94e9` as of today. I did not diff the live page against today's `dist/index.html`, so whether the live copy is behind `main` is unverified.
- **GIS asset changes** follow the procedure in `ARCHITECTURE_GIS.md` section 6:
  1. Add the file.
  2. Record its digest in the manifest.
  3. Upload it to the asset store and record the asset id with `manifest.mjs set-asset`.
  4. Rebuild and republish.

  Asset ids belong to this one artifact; a new artifact needs fresh uploads.

---

## 8. Outputs

Everything leaves the page as a browser download. The viewer confirms each save. Nothing is pushed to another system.

| Output | Format | Contents |
|---|---|---|
| `<Deal>_Export.html` | HTML built for pasting into an email | Headline summary, TC assumptions, quarterly and annual table, carry value tables, trade tables, sensitivity heat maps and scenario matrix as PNG images |
| `<Deal>_Quarterly_Annual.csv`, `_Annual.csv` | CSV | Period cash-flow tables |
| `<Deal>_Monthly_Production_Cash_Flow.csv` | CSV | Full monthly detail, including the seller-carry D&C line |
| `<Deal>_Full_Cycle_Returns.csv` | CSV | Per-slot full-cycle IRR, MOIC, payback and cash-flow totals |
| `<Deal>_TC_Assumptions.csv`, `<Deal>_Deal_Log.csv`, `<Deal>_Inputs` | CSV | Slot assumptions and the input log |
| `<Deal>_<Table>_Sensitivity.csv`, `<Deal>_Scenario_Matrix.csv` | CSV | Two-way grids (IRR and MOIC) and the D&C × price matrix |
| `<Deal>_Acreage_Trade.csv` | CSV | Trade summary, ratios, ratio vs. price, full-trade table |
| `<Deal>_PDP_Wells.csv`, `_PDP_Monthly.csv`, `_PDP_Annual.csv`, `_PDP_PV_Sensitivity.csv` | CSV | PDP results |
| `<Deal>_Unit_Analysis.csv`, `<Deal>_Frio_Units.csv` | CSV | Picked ODNR units with D&C; Frio slots |
| `Frio_Lease_Schedule.csv`, `Frio_Units.csv`, `Frio_Wells.csv` | CSV | GIS layer attributes, filtered |
| `Frio_Lease_to_Unit_Crosswalk.xlsx`, `..._Tagged.xlsx` | Excel (values only) | Read Me, Unit Summary, Lease to Unit, Tract Detail |

**Who receives them: not recorded.** The email-paste design suggests deal teams or management by email. Whether anything goes to IC, budget, the board or IR is an open question (section 10).

---

## 9. Manual steps

How long each step takes is **not recorded** anywhere in the repo. The times below are my rough estimates from the number of steps involved, not measurements.

| Step | What is done by hand | Rough time (estimate) | What breaks or has broken |
|---|---|---|---|
| Price deck refresh | Get the workbook, run `build_price_deck.py extract` with a typed as-of date, `build`, run the tests, rebuild, commit, PR, merge, diff the live page, republish | 30 to 60 min | Forgetting the as-of date stops the build. Not rebuilding `dist` fails CI. Merging without republishing leaves users on old prices |
| Type-curve refresh | Same pattern with `build_type_curves.py`; review the unit corrections | 30 to 60 min, more if the workbook has errors | Units delivered in thousands (TC 24, 25). Wrong base lateral (TC 5). A retired curve name makes saved deals stop with "Type curve not found" |
| ODNR units refresh | Download the shapefile, run `build_odnr_units.py` with `--keep` decisions, `manifest.mjs digest`, upload the asset, `set-asset`, rebuild, republish | 1 to 2 h including owner review | Renamed units fall off the D&C join. Units dropped from the extract need a keep-or-drop decision. ODNR removed the area and edit-date fields in the 2026-12-01 extract |
| Unit D&C additions | Append CSV rows (or `extract` from the workbook), `build_unit_dc.py`, digest, upload, rebuild, republish | 15 to 45 min | 36 rows do not join and 8 needed hand-confirmed aliases. Duplicate hearings need judgment |
| Acreage Position refresh | Export the shapefile from the land system, `build_acreage_position.py`, digest, upload, rebuild, republish | 30 to 60 min | Any projection other than Web Mercator is refused. A blank or repeated tract key stops the build |
| Frio / data-room layers | Run `build_frio.py` on five data-room files; resolve tie-out failures | Hours the first time | Name mismatch between sources (`SMIERCIAK NORTH UNIT` / `O14199`). dBASE truncation and lost "None" values. TenOaks `TractIDs` do not join |
| PDP valuation | Export the ARIES forecast, upload or paste it on the PDP tab, set costs, archive the package | 10 to 30 min | Files without WI/NRI are refused. Zero months before first production are dropped |
| Building a deal | Type net acres, unit acres, NRI, D&C, bid per slot (or tag Frio units) | Varies | No link to the land system, so acres and NRI are re-keyed by hand |
| Republish | Diff the live page, republish with the right capabilities | 10 to 20 min | A republish that passes a new capability set without `db` disconnects archived deals. `downloads` must be restated. Asset ids are per artifact |
| Commit hygiene | Stage files explicitly | n/a | `git add -A` once swept about 2,700 `node_modules` files into a commit |

---

## 10. Known gaps

**Stale or frozen data:**

- ODNR units are from the 2026-12-01 extract. 93 new or changed units have no `EDIT_DATE`. 10 units the extract no longer contains are kept by hand with a `SOURCE_NOTE`.
- Drilling units: downloaded 2026-12-07.
- Unit D&C: the latest hearing is 2026-11-12. 36 workbook rows do not match a unit.
- Acreage Position: the export is from 2026-12-02. 74 of the 942 tracts carry 0 net acres.
- TC Areas map: from 2026-09-21.
- The deck ends 2032-12, so file pricing is flat from 2033 at the latest.
- `full_suite_report.txt` and `reconciliation_report_all_modules.txt` are snapshots from the 2026-12-07 import, not current results.

**Net acres: what does and does not reconcile.**

| Measure | Net acres | Source |
|---|---:|---|
| Company position, all tracts | 10,700.71 | Acreage Position |
| of which Leasehold | 8,644.27 | Acreage Position |
| of which Minerals | 2,056.45 | Acreage Position |
| Frio lease schedule total | 7,520.74 | Frio Leases |
| TenOaks Point Pleasant net acres (`NA_ppls`) | 7,475.13 | Frio Units |
| Frio lease acres inside units, by area share | 7,466.20 | Frio Units |
| Frio lease acres outside every unit | 54.55 | Frio Leases |

- **Company position.** Nothing checks the 10,700.71 against the land system's own reported totals, so that tie-out is unknown.
- **Frio.** The lease schedule (7,520.74) is 45.6 acres above TenOaks' Point Pleasant figure (7,475.13). The difference is not explained in the repo.
- **Frio unit split.** Inside-unit acres plus outside acres (7,466.20 + 54.55) tie back to the 7,520.74 lease total.
- **Frio slot values.** Frio slots use TenOaks' `NA_ppls` and `WI_ppls`, not the lease schedule. A unit's modeled net acres can therefore differ from the lease acres shown beside it.
- **Assumptions in the unit split.** The split assumes net acres are spread evenly across each tract's polygon. TenOaks' `TractIDs` match the schedule row only 807 times in 1,017, so they are not used as a join.
- **Deal slots.** Net acres, unit acres and NRI are typed in, with no link to the land system. WI is derived (net / unit acres × % unitized), so a wrong unit-acre entry silently moves WI.
- **ODNR acres.** `ACRES` is planar area computed from the polygon, not the unit acreage in the order. It is checked against the earlier ODNR field to 0.1 acre where shapes did not change.
- **Acreage Trade "our acreage".** Our rows are typed in by hand; they are not read from Acreage Position.

**Methodology items flagged by the repo for later review** (`ENGINE_VALIDATION_SUMMARY.md` section 7):

- MOIC is computed on the netted monthly series.
- The economic limit has no look-ahead.
- Type curves end at 360 months while most are still economic.
- Promote schedule fields merge across slots that share a payout group name.

**Open questions for the owner:**

1. Who consumes the outputs, and which go to IC, budget, the board or IR? In what format, and do they need an audit trail of the inputs used?
2. What are the reserves, Evaluation and land systems by name? Is "Evaluation" ARIES, or something else? Is PAK the system of record for land, and where does Platte River fit?
3. Is Enverus used (for offsets, type-curve building or D&C)? Are operator AFEs used to set D&C, and should they replace or check the Unit D&C table?
4. Who provides the price strip and the type-curve workbook, and on what schedule? What forecasting method and analog set lie behind each curve?
5. What is the source of the Unit D&C workbook, and who maintains it?
6. What should the company's own net-acre total tie to, and what explains the 45.6-acre Frio gap?
7. Should the 10 kept ODNR units be dropped, and the four renames aliased to carry their D&C over?
8. Is the live artifact current with `main`? A diff has not been run for this document.

---

## What would help most if automated or connected

1. **Land system to the model and map.** Feed Acreage Position from PAK on a schedule (or an API), with tract ids stable over time. Let deal slots pull net acres, unit acres and NRI from it instead of retyping them. This removes the main source of net-acre drift and gives one number to reconcile against.
2. **Reserves system (ARIES) to PDP and type curves.** Read PDP forecasts and the type-curve library from ARIES or the Evaluation system directly, keyed by `PROPNUM`. That replaces the manual export and upload and the workbook-extract-correct cycle, and lets archived PDP packages record which reserves run they came from.
3. **One publish pipeline.** Turn "refresh data, rebuild, diff the live page, upload assets, record ids, republish" into one checked job. Today every data refresh is merged, then republished by hand, so the site can lag `main` without anyone noticing.
4. **Scheduled ODNR pulls with a change report.** Download the Unitizations and Horizontal Drilling Units shapefiles on a schedule. Run the existing converters, list new, renamed and dropped units, and the Unit D&C rows that newly join or fall off, for approval. Pair it with the ODNR unit-application extraction so D&C rows arrive with the unit.
5. **Price deck feed with its as-of date.** Pull the strip from its source system with the as-of date attached, rather than from a workbook with the date typed by hand. Optionally push deal results (summary, inputs, price as-of and type-curve version) to the Evaluation system, so IC and budget numbers trace back to exact inputs.
