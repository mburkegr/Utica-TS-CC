# GIS / Map module: architecture

Status: GIS v1 (reference geography, Type Curve Areas) plus the ODNR Units layer.

## 1. Master artifact navigation

One published artifact hosts the whole Utica platform. Modules are peers:

```
Deal Model | GIS            (future: Deal Library, Offset Analysis, Production, ...)
```

- `ui/shell/moduleRegistry.ts` lists the modules. `ui/shell/ModuleNav.tsx` is the
  segmented switch that appears in every module's rail, under the brand.
- `ui/shell/AppShell.tsx` mounts both modules and hides the inactive one
  (`.app.hidden`). Nothing is unmounted on a switch, so Deal Model inputs,
  results and sensitivities survive a trip through GIS, and the GIS keeps its
  map instance and loaded layers. The GIS is mounted the first time it is
  opened, so the Deal Model's startup path is unchanged.
- The Deal Model (`ui/App.tsx`) received presentation-only hooks: a
  `moduleNav` slot, a `hidden` flag and brand text. Its reducer, engine calls
  and downloads are untouched. `engine/` is unchanged.
- Adding a module: one entry in `moduleRegistry.ts`, one component, one line in
  `AppShell.tsx`. Module preference persists in `localStorage["utica-master-module"]`.

## 2. GIS module architecture

Two layers, mirroring the engine/ui split:

| Path | Role |
|---|---|
| `gis/` | Framework-free GIS library (no React, no engine). Runs in Node tests. |
| `gis/layers/types.ts` | `LayerDefinition`, style, popup, label and source schema |
| `gis/layers/registry.ts` | The Layer Library: `REFERENCE_LAYERS`, `OPTIONAL_LAYERS`, validation |
| `gis/data/loaders.ts`, `layerStore.ts` | Fetch + index GeoJSON; session cache with a status machine |
| `gis/geo/geometry.ts`, `hitTest.ts` | bbox, point-in-polygon, label anchors, EPSG:4326 validation, click hit test |
| `gis/map/MapAdapter.ts` | The interface the UI talks to |
| `gis/map/leafletAdapter.ts`, `leafletLoader.ts`, `style.ts` | Leaflet 1.9.4 implementation, on-demand script load, token → color resolution |
| `gis/format.ts` | Popup HTML and attribute formatting |
| `gis/search.ts` | Unit lookup: search index + ranked query, and the operator filter |
| `gis/index.ts` | Public surface; `ui/` imports only from here (enforced by `tests/ui_boundary.test.ts`) |
| `ui/gis/` | React: `GisModule` (state + reconciliation), `UticaMap`, `LayerPanel`, `UnitSearch`, `UnitFilter`, `FeaturePanel`, `state/` (reducer, persistence), `gis.css` |
| `gis-data/` | Data: `base/` reference GeoJSON, `layers/` optional datasets (Type Curve Areas, ODNR Units, Unit D&C), `source/` tracked source rows, `manifest.json`, `scripts/` |

Data flow: `LayerStore.loadEager()` on first open → store status changes
re-render `GisModule` → an effect reconciles the `MapAdapter` (`setLayer`,
`setLabels`, `setHighlight`) with `GisState` → map click → `hitTest` across the
visible, loaded polygon layers → `SELECT` (all hits, priority order) → popup
(concise, one section per layer) + detail drawer (tabs, full attributes).

Polygons are drawn non-interactive; hit testing lives in `gis/geo/hitTest.ts`
so one click reports the township, county and phase window together and the
map library does not decide selection. Point and line layers will add a pixel
tolerance rule there when they arrive.

## 3. GeoJSON conventions

- RFC 7946 `FeatureCollection`, **EPSG:4326** (`urn:ogc:def:crs:OGC:1.3:CRS84`),
  coordinates `[lon, lat]`. Shapefiles are converted before they enter the
  repo; the browser never parses shapefiles.
- Every feature must have a stable identity: `feature.id`, or the registry's
  `idField` property. `Id = 0` on every phase-window polygon, so that layer uses
  `Area` as its identity.
- No null geometries. Geometry class per layer is uniform (`polygon`, `line`, `point`).
- Property names are taken as delivered (TIGER fields such as `GEOID`, `NAME`,
  `NAMELSAD`, `ALAND`); the registry maps them to labels and formats. Land acres
  are derived from `ALAND` (m²) at display time; files are not modified.
- Files are tracked as `.geojson`; they are uploaded to the artifact asset store
  as `.json` because the store does not accept the `.geojson` extension.
- `tests/gis_data.test.ts` enforces: file exists, manifest sha256 matches,
  coordinates are lon/lat inside the project region (`OHIO_REGION_BBOX`),
  expected counts and geometry types, unique ids, popup/label attributes present,
  label anchors fall inside their polygons, union bbox covers every layer.

Simplification: assessed in the Milestone 0 spike. Townships (168 features,
56,772 vertices, 1.53 MB) parse in 11 ms and render in 26 ms in SVG. No
simplification is applied; the three files are byte-identical to the delivered
data. Revisit only if a future layer measures poorly, and then simplify a copy
in `gis-data/`, never the source.

## 4. Layer registry schema

```ts
interface LayerDefinition {
  id: "ref.counties";                       // "<group>.<name>"
  name; category; description; attribution;
  tier: "reference" | "optional";           // permanent vs Layer Library
  geometry: "polygon" | "line" | "point";
  source: { kind: "asset"; manifestKey } | { kind: "url"; url } | { kind: "inline"; elementId };
  loading: "eager" | "lazy";                // reference = eager, optional = lazy (validated)
  defaultVisible: boolean;                  // reference = true, optional = false (validated)
  renderer: "svg" | "canvas";               // svg by default; canvas once a layer is dense (ODNR units)
  zIndex: number;                           // draw order; phase 10 < townships 20 < counties 30 < tc 40 < units 50
  idField; nameField; selectable; selectionPriority;   // units 50 > tc 40 > townships 30 > counties 20 > phase 10
  popup: { title(props), fields: [{ key, label, format?, derive? }] };  // fields may be empty: name only
  label?: { field, derive?, defaultOn, toggleLabel?, minZoom?, className,
            avoidCollisions?, priority?, fontPx?, paddingPx? };
  attributeLabels?: Record<rawKey, string>; // drawer names for raw keys (Frio)
  attributeDownload?: { filename };         // layer-panel CSV of the features drawn (Frio)
  group?: string;                           // collapsible layer-panel section ("Frio")
  filters?: LayerFilter[];                  // checkbox filters under the layer (gis/filters.ts)
  totals?: { key, label, format }[];        // sums over the features drawn
  style: { kind: "static", style, legendLabel }
       | { kind: "categorical", field, classify?, classes, fallback, order? };
}
```

Style colors are CSS tokens (`--gis-...`) defined in `ui/gis/gis.css` for
light, system-dark and forced-dark. The adapter resolves them with
`getComputedStyle` at render time and re-resolves on theme change, so map and
legend always agree. `tests/gis_registry.test.ts` fails if a token is missing
from any theme block.

Phase windows draw as an **unfilled white outline**, one static style rather
than six filled classes: the coloured fills made the map too busy once the
unit layers went on top of them. The phase is read from the popup title, which
is the full area name. `phaseOf` and `regionOf` still derive the phase and
region from `Area` (`North Rich Condensate` → `Rich Condensate`, `Core Dry Gas
East` → `Dry Gas`) and `PHASE_ORDER` is still the geological order, for
anything that needs to list or group phases; nothing draws from them today.

White is 17.5:1 against the dark map surface and **1.26:1 against the light
one**, so in the light theme the outline is deliberately faint rather than
absent. That is the intended recession, not an oversight; a light-theme value
with real contrast would have to stop being white.

Counties use a saturated blue (`#1E5FA8` light, `#6BA6E8` dark, 5.1:1 and
6.9:1 against their map surfaces) rather than the near-white `pale-300` the
dark theme used before. Townships stay on the muted sky tokens and are thin
and dashed, so the two read apart by hue and by weight.

**A popup may have no fields.** Townships, counties and phase windows identify
by name alone: a click there is asking "which one is this", and repeating
GEOID, land area or the region and phase the title already spells out only
crowds the answer. `popup.title` is still required and `validateRegistry`
enforces it; the detail drawer's full attribute list carries every raw value,
so nothing is lost. `regionOf` and `phaseOf` remain — they classify the legend
even though no popup row reads them.

## 5. Reference vs optional layers

| | Reference | Optional (Layer Library) |
|---|---|---|
| Examples | Counties, Townships, Phase windows | Type Curve Areas (shipped), ODNR Units (shipped), Unit D&C (shipped), Producing wells, Dale wells, Estimated future units, Evaluation areas, Active opportunities, Ownership, Laterals, Operator datasets |
| Loading | Eager on first GIS open, in parallel | Lazy on first toggle |
| Default | Visible | Off |
| Cache | Session | Session; `LayerStore.evict` available |
| Panel | "Reference layers" | "Layer library" (shows an explainer while empty) |

Labels are separate from layer visibility: `state.labels[id]` never hides the
layer. County names are on by default; "Show Township Names" is off by default
and labels appear only at zoom ≥ 10.

Label collision handling (`gis/geo/labels.ts`, `placeLabels`): a layer whose
LabelSpec sets `avoidCollisions` re-places its labels on every map move.
Candidates are projected to screen space, ordered by `priority` (default:
polygon bbox area, largest first) and kept greedily when the estimated label box
lies inside the viewport and does not overlap a kept label. Readability wins
over completeness: small or overlapping polygons lose their label until the
user zooms in. Anchors are the area-weighted centroid of the largest ring.

**Type Curve Areas** (`opt.tc_areas`, `gis-data/layers/Utica_TC_Areas_09212026_EPSG4326.geojson`,
30 polygons) is the first Layer Library entry: off by default, lazy, labeled by
`TC_NUMBER` in a badge with collision avoidance (the number only, at the
owner's request), `selectionPriority` 40 so a
click opens the TC polygon first with the reference layers as tabs. Popup:
NAME, AOI, TC_NUMBER, SPACING, CONFIDENCE, plus the model type curve, base
lateral and oil and gas EUR **from the owner's type-curve workbook** (the
model's curve library), matched by TC number; where a curve has a `_v2`, the
original represents the area. The owner set the workbook as the source of
truth, so the map file's own `BASE_LL`, `OIL_EUR` and `GAS_EUR` are not
displayed as figures (they disagree for TC 7, 8, 20, 24 and 28; TC 24's
`OIL_EUR` is total Mbbl, not bbl/ft). The shell computes the figures from
the library (`ui/adapters/tcAreaCurves.ts`) and hands plain numbers to the GIS
library (`gis/tcCurves.ts`, `setTcCurveStats`), which keeps `gis/` free of
engine imports; with none handed in, the rows read n/a rather than falling
back to the map file. The drawer still lists every raw attribute under "All
attributes in the map file" (including `Shape_Area`).

**ODNR Units** (`opt.odnr_units`, `gis-data/layers/ODNR_Units_EPSG4326.geojson`,
829 polygons) is the second Layer Library entry: off by default, lazy,
unlabeled, `selectionPriority` 50 and `zIndex` 50 so a unit draws over the type
curve areas and identifies first. It is the one `renderer: "canvas"` layer;
829 interactive SVG paths make panning sluggish, and the units carry no labels,
which is what SVG would otherwise buy. Styled categorically on `STATUS`, so
pending units read differently from effective ones.
Popup: OPERATOR, ORDER_NO, STATUS, FORMATION, ACRES, EDIT_DATE (optional:
units without one show n/a; see the 2026-12-01 notes below).

**Codes in, names out.** The tracked GeoJSON holds what ODNR filed; the
registry translates at display time, so no lookup is ever baked into the data.

`UNIT_STATUS_LABELS` maps the order status to its official ODNR expansion:
`PEN` Pending, `EFF` Effective, `COI` Chief's Order Issued, `NLE` No Longer
Effective. The legend, popup and drawer show the expansion; `STATUS` keeps the
raw code, which is also what keys the style. Legend order follows an
application through the process. `NLE` has no features in the current extract
but is registered with a style, dashed as well as grey so "no longer
effective" reads as inactive without relying on hue alone, so a refresh that
introduces it renders properly instead of dropping to the fallback. An
unrecognised code shows verbatim rather than being hidden.

`OPERATOR_ALIASES` / `operatorOf` canonicalize the operator name, which ODNR
files free-form. Keys are the filed value, whitespace-collapsed and
lower-cased, so matching tolerates case and spacing:

| Filed | Canonical |
|---|---|
| `Gulfport Energy Transferred to Gulfport Appalachia`, `Gulfport Appalachia`, `Gulfport Energy` | Gulfport Appalachia |
| `INR Onio`, `INR Ohio` | INR Ohio |
| any name starting with the word `EOG` or `EAP` (`EOG Ohio`, `EOG Resources`, ...), `Encino Acquisition Partners`, `Eclipse`, `OG Resources` | EOG |
| `Rice Drilling D` | EQT |
| `Grenadier`, `Grenadier Energy`, `Grenadier Energy III` | Grenadier Energy |
| `Tiburon Oil & Gas Ohio`, `Tiburon Oil and Gas Ohio` | Tiburon Oil and Gas Ohio |

EOG is the one prefix rule rather than a list, on the owner's instruction that
anything EOG or EAP lists as EOG: EAP (Encino Acquisition Partners) is now
EOG's, so a new EOG or EAP filing folds in without a new alias. The rule needs
a whole word, so a look-alike such as `EOGX Energy` passes through as filed.
The Eclipse unit is now EOG's and `OG Resources` is a dropped leading E. EQT
acquired Rice Energy in 2017.

The canonical name is what display, legends and grouping use; `OPERATOR`
itself is never rewritten and the drawer's full attribute list shows it as
filed, so the 24 filed values reduce to 15 for display while the file still
round-trips to the source.

A blank filing (Alabaster NE STC NB in the 2026-12-01 extract) displays as
`OPERATOR_NOT_FILED`, "Operator not filed", rather than an empty string. That
is a label for a missing value, not an alias: without it the operator filter
drops the unit, and "selecting every operator" covers 828 of 829 units.

Aliases are added only on explicit approval, never inferred from a name that
merely resembles another. `Tiburon` (1 unit) is deliberately absent: it is an
active operator in its own right, not a short spelling of `Tiburon Oil and Gas
Ohio`. The Grenadier and `Tiburon Oil & Gas Ohio` spellings, new in the
2026-12-01 extract, were merged on the owner's approval (2026-12-07).

Provenance: ODNR Division of Oil and Gas Resources Management `Unitizations`
shapefile, NAD83 / StatePlane Ohio South FIPS 3402 (US survey feet),
reprojected to EPSG:4326 using the CRS in the shapefile's own `.prj` rather
than EPSG:3735, whose false easting differs by ~1.2 m. Conversion notes:

- Two exact duplicate rows in the source (Guthrie HN FRA East, order 2024-149,
  and Guthrie HN FRA West, order 2025-14 — identical attributes and identical
  geometry) are dropped: 821 records in the 2026-12-01 extract give 819
  features (791 gave 789 in the previous one).
- `UNIT_ID` is a slug of the unit name, collision-suffixed. The source has no
  usable key: `OrderNo` is blank for 56 units and repeats across 5. A refresh
  keeps the id of every unit whose name is unchanged, so ids never re-key.
- `OPERATOR` is the source `company` with whitespace collapsed (it embeds CR/LF
  and non-breaking spaces). The name itself is left exactly as filed; variants
  are reconciled at display time by `OPERATOR_ALIASES`, above, never here.
- `FORMATION` is title-cased; the source mixes `Utica`/`UTICA`.
- `ACRES` is the planar area in the source CRS (ft²) over 43,560. ODNR used to
  ship this as `Shape_STAr`; the 2026-12-01 extract dropped the field, and the
  computed area matches the old value to 0.1 acre on every unit whose shape
  did not change. `gis_data`
  re-derives area from the reprojected rings and fails if any unit disagrees by
  more than 2%, which is the check that would catch a bad reprojection: wrong
  CRS output can still validate as lon/lat inside the region bbox.
- The ODNR editing fields `create_by` and `edit_by` (internal staff ids) are
  dropped; `create_dat` is empty for every record. `edit_date` was kept as
  `EDIT_DATE`, the data vintage. The 2026-12-01 extract no longer has it: a unit
  unchanged from the previous layer keeps its date, and the 93 new or changed
  units have none rather than an invented one.

**Refreshing the layer.** `gis-data/scripts/build_odnr_units.py` (pyshp and
pyproj; CI does not run it) applies all of the above to a new `Unitizations`
shapefile, reading the current layer for ids and dates. Units missing from
the new extract are dropped unless named with `--keep`, which copies them
unchanged and adds a `SOURCE_NOTE`.

2026-12-01 refresh (821 records): 42 new units, 829 in all. Twelve units of the
previous layer are not in the extract. On the owner's instruction the two
Pidgeon A units (East, West) were dropped and the other ten kept with
`SOURCE_NOTE`: `Begley East 2`, `Breitenstine W`, `Chaney South II`, `Chaney
South III` (each the same polygon now filed as `Begley IV`, `Breitenstine
West`, `Chaney Southwest`, `Chaney Southeast`), `Whitacre CBN 4B` (inside
`Whitacre CBR NE`), `Rubel SE Unit` (inside `Justice N`), and `Claugus West`,
`Gazelle NSH`, `Oryx NSH`, `Reed I` (no overlapping unit). While the old names
stay, Unit D&C keeps joining on them, so no `NAME_ALIASES` were added; when the
kept units are dropped, alias the four renames to carry their D&C over.

**ODNR Drilling Units** (`opt.drilling_units`,
`gis-data/layers/ODNR_Drilling_Units_EPSG4326.geojson`, 1,014 polygons) shows
where horizontal wells have been drilled. ODNR describes each polygon as "the
boundary of the area a horizontal well or wells are producing", taken from the
as-drilled survey plat or the unitization boundary; boundaries are approximate
and the plat is the authority. Units of wells on one pad are merged and keyed
by the pad, a well off a pad by its API number. Off by default, lazy, canvas,
unlabeled, one static teal style (`--gis-du-*`). `zIndex` and
`selectionPriority` 45 put it under ODNR Units and over Type Curve Areas, so a
click inside a unit still identifies the unit first and the drilling unit
resolves beneath it. Of the 1,014, 700 have less than 10% of their area
inside any ODNR unit of the 2026-12-01 layer (138 overlap partly, 176 lie
mostly inside one): drilled acreage that was never unitized. Category `wells`, not `units`: select mode keys picks on `UNIT_ID`,
which a drilling unit does not have, so it neither loads nor picks them.
Popup: title "Well pad N", else "Well <API>", else "Drilling unit"; PAD_ID and
API_WELLNO (both optional), ACRES.

Built by `gis-data/scripts/build_drilling_units.py` from ODNR's
`Horizontal_Drilling_Units` shapefile (downloaded 2026-12-07; 1,016 records).
The source carries only `PADAUTO`, `API_WELLNO` and ODNR's export stamps, so:
the 2 records with no geometry are dropped; `PAD_ID` is `PADAUTO` (0 means no
pad and is omitted); `API_WELLNO` stays as filed, blank omitted (961 are blank,
and two values, `Marcellus` and `1692`, are not API numbers); `ACRES` is the
planar area in the source CRS, which agrees with the geodesic area of the
reprojected polygon to 0.25% on every feature; `DU_ID` is `PAD-<pad>`,
`API-<api>` or `DU-<n>`, collision-suffixed, because eight pad numbers repeat
across 17 records. `create_dat`, `create_by`, `edit_date` and `edit_by` are
dropped: every record carries the export date and an ODNR service account.

**Geo** (`opt.geo_overlay`, `gis-data/layers/Geo_Overlay_EPSG4326.geojson`,
22 polygons) is the red, yellow and green zoning from three section-grid map
images, traced into polygons rather than pinned as pictures, so it uses the
categorical style, popup and legend like any other layer. `MAP` names the
image each feature came from, and the popup shows it:

| `MAP` | Source image | Townships | Features | Fit |
|---|---|---|---|---|
| Paris, West, Brown, Augusta, Washington | `geo_overlay.webp` (no title) | Paris (Stark), West (Columbiana), Brown, Augusta, Washington (Carroll) | 9 | 0.6 to 5.1 px, about 20 to 170 m |
| AOI 2 | `geo_overlay_aoi2.webp`, EMF Geoscience, Grey Rock AOI #2 Southern AOI, 14 April 2025 | Union, Mill, Rush, Perry (Tuscarawas), Washington (Guernsey) | 6 | 0.0 to 2.7 px, up to about 65 m |
| AOI 3 | `geo_overlay_aoi3.webp`, EMF Geoscience, Grey Rock AOI 3, 11 August 2026 | Rumley, Archer, German, Green, Cadiz (Harrison) | 7 | 0.6 to 2.3 px, about 15 to 60 m |

AOI 2 and AOI 3 are titled "Green-Yellow-Red map based on BL2OR" (the Big
Lime 2nd order residual). None of the three images has a legend; the owner
gave the meaning (2026-12-09): red is high risk, yellow moderate risk, green
good. `ZONE` keeps the colour as drawn (`red`, `yellow`, `green`) and the map
translates it at display time (`GEO_ZONE_LABELS`, `geoRiskLabel`): the legend
and popup title show the rating, and the popup also shows the colour
(`zoneLabel`). An unrecognised colour shows as itself. Off by default, lazy, svg; `zIndex` and
`selectionPriority` 35, under Type Curve Areas and over every reference layer.
Tokens `--gis-geo-<zone>-line` and `-fill`.

Built by `gis-data/scripts/build_geo_overlay.py` from the tracked images in
`gis-data/source/` and the townships layer. Each image has its own affine fit
to township corners (`SOURCES`, about 26 m a pixel for AOI 2 and 3, 33 m for
the first). The AOI images are the PDFs rendered at 100 dpi and cropped to the
map frame, which leaves out the north arrow and scale bar (they are green and
red). The township south of Perry on AOI 2 is Washington in Guernsey County,
not Washington in Tuscarawas, which lies west of Perry.

Corners where the image and TIGER disagree are left out of the fits: on AOI 3
the map frame cuts off Archer's west edge, and on AOI 2 the Rush NW corner
sits among Gnadenhutten's irregular lines (5.4 px when included). Checked
outside the fits: AOI 3's Archer SE corner lands within about 2 px, and
AOI 2's Washington SE corner predicted 1 px from where the map draws it before
it was added. AOI 3 has a thin red sliver at its NE edge, east of German's
line (about 6 by 30 px), below the speck threshold, so it is absorbed into
the yellow beside it.

On the first map the coloured area follows the image, not TIGER: it extends
one section column east of Washington into Fox township (Carroll), as drawn.
Adjacent zones are simplified separately (1 px tolerance), so their shared
edges can differ by up to about 60 m. The first map's nine features are
unchanged from when it was the only one, apart from the added `MAP`.

**Acreage Position** (`opt.acreage_position`,
`gis-data/layers/Acreage_Position_EPSG4326.geojson`, 942 tracts: 883
Leasehold, 59 Minerals, 10,700.7 net acres in total) is our own Ohio position
from the land system export `PAK_OH_Leasehold_Minerals_12022026`. Off by
default, lazy, canvas, categorical by `CATEGORY` (`--gis-pos-lease-*`,
`--gis-pos-min-*`, blue and magenta). `zIndex` and `selectionPriority` 70, the
top of both stacks, since it is the position everything else is read against.
Category `ownership`, so select mode neither loads nor picks it. Popup: title
"<category> <tract>", net acres, effective date, lessee and lessor (both
optional).

Built by `gis-data/scripts/build_acreage_position.py`, standard library only:
the source is Web Mercator, whose inverse is closed-form, so the shapefile and
DBF are read directly and any other projection is refused. One feature per
record keyed by `combined` (`TRACT_ID`, unique; the build fails on a blank or
repeated key). Attributes as filed: `effectived` becomes ISO `EFFECTIVE_DATE`,
`totalnetac` is `NET_ACRES` (74 tracts carry 0). The shapefile itself is not
tracked; rebuild from a new export with the command in the script.

### Frio

Three layers from the Frio II VDR, listed together under a collapsible
**Frio** section of the layer panel (`group: "Frio"`), each off by default,
lazy and canvas-drawn, each with its own filters and running totals:

| Layer | File | Features | Colored by | z / pick |
|---|---|---|---|---|
| Frio Units (`opt.frio_units`) | `Frio_Units_EPSG4326.geojson` | 184 unit outlines | `Unit Type`: named (solid) or upside (dashed) | 62 |
| Frio Leases (`opt.frio_leases`) | `Frio_Leases_EPSG4326.geojson` | 1,174 tracts on 494 leases | `LEASE_STAT`, one orange family | 65 |
| Frio Wells (`opt.frio_wells`) | `Frio_Wells_EPSG4326.geojson` | 572 laterals | `Status`, the TenOaks reserve category | 68 |

All three sit under Acreage Position (70) and over every other layer, and
none is in the `units` category, so select mode ignores them (their unit ids
are TenOaks' and do not match ODNR's). Frio units reach the Deal Model through
tag mode instead ("Frio units for the Deal Model", below).

**Sources.** `Frio - Lease Shapefile` (the 2026-12-09 export, which carries the
exporter's spatial join to the units: `Join_Count`, `Maj_UnitID`,
`All_UnitID`; the 2026-11-30 export in the VDR is the same file without
them), `Frio - Units`, `Frio - Wells`, `Frio_-_Lease_Schedule.xlsx` and
TenOaks' `Frio_Unit_Assessment.xlsx` (tabs *Unit Assessment*, one row per
well or location, and *Unit Summary*, one row per unit). All three shapefiles
are geographic WGS 84. None of the sources is tracked; rebuild from them with
`gis-data/scripts/build_frio.py` (command in the script; needs openpyxl).

**Tie-out.** The build refuses to write anything that does not tie, and
`tests/gis_data.test.ts` re-checks the result:

- The lease schedule workbook is the lease shapefile, row for row and cell for
  cell (numbers within 0.0002). Where they differ it is the shapefile losing
  something, and the build puts it back: text "None"/"NA" that dBASE stored as
  blank (957 `UNIT_PMT_O`, 276 `OGL_OBLIG`, 147 `EXT_PMT_DT` and others), and
  8 cells cut at dBASE's 254 characters (7 `LEGAL_DESC`, 1 `WELLS_HBP`). "NA"
  in a number column stays null.
- Wells: all 572 in the shapefile are the 572 rows of *Unit Assessment*
  (PropNum = PROPNUM); API, name, status, operator, county and state agree.
  Every well's `UnitID` is a unit in *Unit Summary* of the same type, and each
  lateral's halfway point lies inside that unit's outline.
- Units: 183 of 184 unit names match between the shapefile and *Unit
  Summary*. The one that does not is `SMIERCIAK NORTH UNIT` in the shapefile,
  `O14199` (ASSUMED) in the summary; the build pairs them only because every
  O14199 location lies inside that outline, and keeps both names (`UnitID`,
  `SUMMARY_ID`). Four units straddle a county line and are filed under
  different counties in the two sources; both are kept (`County`,
  `SUMMARY_COUNTY`). `NA_ppls` = `WI_ppls` × `GrossAcres` on every unit, and
  every well's modeled WI is its unit's pooled WI.
- Leases to units: every tract's `Maj_UnitID` is a Frio unit. The build adds
  `UNIT_TYPE` and `UNIT_OPER` (that unit's type and operator) to each tract,
  so "named unit or upside" is a lease filter: 1,210.06 net acres in named
  units, 6,310.69 in upside units, 7,520.74 in all. TenOaks' Point Pleasant
  net acres total 7,475.13.
- Units carry their well counts by category (`WELLS`, `WELLS_PDP` ...
  `WELLS_LOC`) and the Frio tracts with any part in them, each counted by its
  share of area there (`UNIT_SPLIT`, below): `FRIO_TRACTS`, `FRIO_LEASES`,
  `FRIO_NET_AC` (7,466.20 over all units; with the 54.55 outside every unit
  that is the lease total, 7,520.74), the net acres not held by production
  (`OPEN_NET_AC`: primary or extended term), the earliest expiration among
  those tracts (`NEXT_EXP`) and the scheduled extension payments on the
  primary-term ones (`PRM_EXT_PMT`, $19,242,907.46 in units of the
  $19,254,370 scheduled). Every unit has some Frio acreage this way. Until
  this change a tract counted whole toward the one unit it mostly lies in,
  which moved acreage between neighbours (O14130 then showed 104.39 net
  acres; by split it holds 38.57).
- Units also split their Frio net acres into held by production
  (`HBP_NET_AC`: `HBP` and `PT HBP`, 2,321.71) and not held, and the not-held
  acres by the year the term ends (`EXP_<year>`, one field per year in which
  any open tract's `EXP_DATE` falls, zero where the unit has none: 2026 to
  2032 and 2035, listed in the registry as `FRIO_EXP_YEARS`). The years add
  back to `OPEN_NET_AC`, and held plus not held to `FRIO_NET_AC`, on every
  unit. `EXP_DATE` is the end of the term as filed (lease date plus primary
  term on 969 of 978 dated tracts), before any extension the lease allows;
  an open tract without one stops the build. These fields, like the others
  that come from the tracts, are written by `tract_fields` in
  `build_frio.py` from the tracts' `UNIT_SPLIT` (`tract_parts`), and
  `build_frio.py units gis-data/layers` recomputes them in place from the
  tracked leases layer, so they can be rebuilt without the VDR sources.
- Each lease tract carries `UNIT_SPLIT`: the share of its mapped area inside
  each unit, largest first, `OUTSIDE` for the part in no unit
  (`O14130=0.693353;O14131=0.138810;...`). Where unit outlines overlap the
  shares are scaled so a tract counts once; a part under 1% (a sliver where
  the two shapefiles' boundaries disagree) goes to the tract's largest unit.
  Shares add to exactly 1; the largest unit is `Maj_UnitID` on all 1,174
  tracts; every unit in a split is one `All_UnitID` lists. 372 tracts split
  across more than one part, and 54.55 net acres fall outside every unit
  (most of it tract 41-1, 55.7% outside O14572). The Frio Leases popup shows
  the tract's net acres by unit from it (`frioUnitSplitText`), which assumes
  net acres are spread evenly over the outline; the unit totals above use the
  same split. Written by `unit_split` in `build_frio.py`, in the full build
  (before the unit fields) and by `build_frio.py split gis-data/layers` on the
  tracked layers (run `units` after it); it is the one step that needs
  shapely. `Maj_UnitID`, and the lease filters on unit type and operator,
  still name the unit a tract mostly lies in.
- The Frio Leases panel offers **Download lease-to-unit crosswalk (Excel)**
  (`workbookDownload` on the layer: a label, a filename, the other layers it
  `needs`, loaded on click, and a `sheets` builder). The workbook is built in
  the page from the two layers, unfiltered (`gis/frioCrosswalk.ts`): Read Me,
  Unit Summary (one row per unit, PDP first, then outside and a total), Lease
  to Unit (one row per lease number and unit) and Tract Detail (one row per
  schedule row and unit, `Sched Row` = `SOURCE_ROW` + 1). Values, not
  formulas. `gis/xlsx.ts` writes it (stored zip, inline strings, Arial,
  number and date formats, frozen header with a filter); no library is
  added. `tests/gis_crosswalk.test.ts` checks the writer and that every
  unit row equals the Frio Units layer's own fields.

TenOaks' `TractIDs` (`L<lease>-R<row>`) are not used as a join: the lease
numbers match, but the row numbers follow another version of the schedule
(they run past its last row) and land on a row of the same lease only 807
times in 1,017.

**Display.** Raw codes stay in the data. `frioStatusLabel` shows Primary term
(`PRM Term`), Extended term (`EXT Term`) and Held by production (`HBP`);
`PT HBP` shows as filed, since no source expands it. `frioUnitTypeLabel`:
EXISTING → Named unit, ASSUMED → Upside (assumed unit), per the TenOaks
README. `frioRescatLabel`: 1PDP Producing (PDP), 2DUC Drilled, uncompleted
(DUC), 3PERM Permitted, not spud, 4PREPERM Named unit, not yet permitted,
5LOC Upside location.

**Every source field is kept**, under its source name, so each layer is the
stored copy of its table: the drawer lists every field, named through
`attributeLabels` (`FRIO_ATTRIBUTE_LABELS`, `FRIO_UNIT_ATTRIBUTE_LABELS`,
`FRIO_WELL_ATTRIBUTE_LABELS`) beside the raw key, and `attributeDownload`
saves the layer as a CSV. The download follows the filters. Lease values are
typed as `build_frio_leases.py` describes (asterisk nulls, line-per-well
`WELLS_HBP`, `FRIO_ID` = `<LEASE_NO>-<n>` in source order, `SOURCE_ROW`).

**Filters and totals** are registry options, not Frio code (`gis/filters.ts`):

- `filters: [{ id, label, field, derive?, optionLabel?, blankLabel?, order?, sortByValue? }]`.
  Each feature falls in one option (the value, or `derive`'s, with blank as
  its own option); ticking options keeps any of them; filters on one layer
  combine with AND. Options and counts come from the loaded data, and the
  counts are faceted: each option counts what the layer's other filters keep.
  Leases: status, expiration year, named or upside, payment owed at
  unitization, unit operator, county. Units: PDP (has a producing well) or
  not, named or upside, earliest open expiration year, operator, county. Wells: reserve category, named or upside,
  operator, county.
- `totals: [{ key, label, format }]`, summed over what is drawn. Leases: net
  and NRI net acres, scheduled extension and unitization payments (the sums
  are as scheduled; filter to Primary term for payments still to come).
  Units: gross acres, Point Pleasant net acres, Frio net acres, held and not
  held, not held by the year the term ends (one line per `FRIO_EXP_YEARS`),
  wells, PDP wells, primary-term extension payments. Filter to "No producing
  wells" to read how the non-PDP acreage rolls off by year. Wells: lateral feet.

The module reads every filtered layer through `dataFor`, as it does the units
operator filter, so the map, the hit test, the highlight, zoom to layer, the
feature count ("807 of 1,174") and the download all see the same subset.
Changing a filter drops the selection. Filters persist with the other GIS
preferences; on load, any filter the registry no longer declares is dropped.

**Wells are lines.** `hitTest` takes a tolerance for line layers: the module
passes 6 screen pixels converted to degrees at the current zoom
(`pixelToleranceDeg`), and the nearest lateral comes first, since laterals on
one pad run side by side. Without a tolerance lines are never picked, so the
polygon behaviour is unchanged. The highlight draws a selected line thicker
and unfilled.

### Unit search and operator filter

829 units cannot be picked out by eye, so `gis/search.ts` indexes them and
`ui/gis/UnitSearch.tsx` puts a box at the top of the GIS rail. Search is scoped
to units on purpose: the reference layers are found by looking at the map.

- Matches the three things that identify a unit in conversation: `UNIT_NAME`,
  the operator, and `ORDER_NO`. Both the canonical operator and the name as
  ODNR filed it are indexed, so "Gulfport Energy" finds units the UI labels
  Gulfport Appalachia.
- Queries are folded to lower case with punctuation as a separator, so
  `2016-237` and `2016 237` are the same query. Every term has to match, so
  extra words narrow the result set instead of widening it.
- Ranking: whole-name match, then name prefix, then name substring, then a
  match in another field; ties break alphabetically, so a given query always
  returns the same order. Capped at 20 rows in the UI.
- The units layer is lazy, so the first query asks for it and the box reports
  "Loading units…" rather than "No matching unit" for data it has not fetched.
- Picking a result switches the layer on, then selects the unit exactly as a
  map click would (highlight, popup, detail drawer) and fits the map to its
  bounds. Selecting before the layer has rendered is safe: the reconcile effect
  applies the highlight once the data is on the map.

The **operator filter** (`operatorOptions`, `filterUnitsByOperators`,
`ui/gis/UnitFilter.tsx`) narrows the layer to any number of operators, so two
can be compared side by side. Options are the canonical operators present in
the data with their unit counts, ordered by count, so the Gulfport and EOG
spellings appear once each and the list leads with whoever holds the most
acreage.

- Checkboxes in a collapsed list, not a `<select multiple>`: the rail already
  uses checkboxes for layer visibility, a multi-select hides the choice behind
  a scroll and makes deselecting one of several a modifier-click, and
  collapsing keeps fourteen operators from pushing the layer panel off screen.
- `filterUnitsByOperators` returns the layer re-indexed on the subset, so its
  bbox, `byId` and feature count all describe what is drawn: "zoom to layer"
  frames the selection's acreage and the status line counts its units. An
  empty selection means every operator and returns the original data
  untouched, so the unfiltered case allocates nothing.
- `GisModule.dataFor()` is the single place that decides what a layer renders
  from. The map, the hit test, the selection, the feature count and zoom to
  layer all read through it, so they cannot disagree about what is filtered
  out — a unit hidden by the filter is also unclickable. It reads the filtered
  view through a ref, because `events` is memoized and a handler captured on
  the first render would otherwise hold a stale view.
- Search is narrowed by the same selection, so a result can never be a unit
  the map is hiding.
- Changing the filter clears the selection, rather than leaving the drawer open
  on a unit that is no longer drawn.
- The choice persists with the other GIS preferences under
  `localStorage["utica-gis-v1"]`; a stored operator that no longer exists after
  a data refresh still shows as ticked, reading 0, so it can be unticked rather
  than being stuck. A preference saved while the filter was single-select
  carries `unitOperator` instead of `unitOperators`, and is migrated on load
  rather than dropped.

### Unit D&C

**Unit D&C** (`opt.unit_dc`, `gis-data/layers/ODNR_Units_DC_EPSG4326.geojson`,
363 polygons) is the subset of units that carry a drilling-and-completion cost,
labeled with it. Off by default, lazy, canvas-rendered, `zIndex` and
`selectionPriority` 60 so it draws and identifies above the plain units layer.
Unlike every other layer its **labels are on by default**: seeing the number
without clicking is the point of the layer, and collision avoidance drops the
rest, largest unit first. Popup: D&C, hearing date, wells, average lateral,
operator, status.

The geometry is the unit polygon copied verbatim from the units layer, keyed on
`UNIT_ID`, so the two layers can never disagree about where a unit is;
`gis_data` asserts the polygons are identical rather than re-derived.

**The heatmap.** Units are filled by cost band (`DC_BANDS`, `dcBand`), cheapest
first, with an exclusive upper bound so $600/ft is a 600-700 unit:

| Band | Units |
|---|---:|
| < $500/ft | 0 |
| $500 - 600/ft | 37 |
| $600 - 700/ft | 106 |
| $700 - 800/ft | 140 |
| $800 - 900/ft | 42 |
| $900+/ft | 38 |

The `< $500` band has no units in the current workbook but is registered so a
refresh that introduces one renders with a style instead of the fallback.

The ramp is deliberately multi-hue — dark green through yellow to red — rather
than the single-hue light-to-dark a sequential scale would normally use,
because cheap-to-expensive reads as green-to-red for this audience. That
choice costs the automatic separation a one-hue ramp gives, so the steps were
picked against `scripts/validate_palette.js` from the dataviz skill rather
than by eye: every adjacent pair clears a normal-vision OKLab ΔE of 15 and the
colour-vision-deficient floor, against each theme's own map surface
(`#DCE6F0` light, `#121A24` dark). The dark ramp is its own set of steps, not
a flip of the light one — the darkest green has to lift to stay visible on a
dark map.

Two consequences worth keeping:

- **Every unit is labeled with its exact cost**, so colour is never the only
  encoding. That is also what satisfies the relief requirement for the bands
  whose fill sits under 3:1 against the map.
- **Bands share one outline token** (`--gis-dc-line`) and differ only in fill.
  Six competing stroke colours would muddy the value the fill is carrying.
- The label is a **badge** with its own background, not haloed text: one text
  colour cannot contrast with six different fills beneath it.

**`gis-data/source/unit_dc.csv` is the tracked source of truth** - one row per
unit hearing, sorted by date then name so a diff reads cleanly. The workbook
it came from stays upstream and outside the repo; the CSV is the checked-in
extract, which is what makes the layer reproducible without hunting for a
spreadsheet, and what makes a single new unit a one-line change:

```
hearing_date,unit,wells,avg_lateral_ft,dc_per_ft
2026-11-12,Beardsley South Unit,2,21155,699.6
```

`build_unit_dc.py` has two commands. `build` joins the rows to the units layer
and needs nothing but the standard library; `extract` regenerates the whole
CSV from a full workbook and needs openpyxl.

```
# a new unit: append its row to the CSV, then
python3 gis-data/scripts/build_unit_dc.py build \
    gis-data/source/unit_dc.csv \
    gis-data/layers/ODNR_Units_EPSG4326.geojson \
    gis-data/layers/ODNR_Units_DC_EPSG4326.geojson
node gis-data/scripts/manifest.mjs digest

# a full workbook refresh: regenerate the rows first, then build as above
python3 gis-data/scripts/build_unit_dc.py extract <workbook.xlsx> \
    gis-data/source/unit_dc.csv
```

A row whose unit is not yet in the ODNR shapefile stays in the CSV and shows
up in the script's unmatched list; it joins on its own the next time the
shapefile is refreshed, with no further edit.

- **Matching** is on a normalized name: whitespace collapsed, a trailing
  " Unit" dropped, case folded, punctuation as a separator. That alone joins
  358 of 402 rows, and the script refuses to run if two shapefile units ever
  share a normalized key.
- **`NAME_ALIASES`** adds eight rows where the two files spell one unit
  differently (`Cheetah NSH C` / `Cheetah NHS C`, `Rogue HWS18 A` /
  `Rogue HWS 18A`, and so on). Each was confirmed individually. The
  shapefile's spelling is authoritative, so the output always carries it.
  Everything else is left unmatched rather than guessed: the remaining 36
  workbook rows are units that are genuinely not in the shapefile.
- **Duplicates** keep the latest hearing date, on the basis that a later
  hearing supersedes an earlier one. An alias can also collapse two
  differently named rows onto one unit; the script reports those separately,
  because they are not simple re-hearings and deserve a look. Two do at
  present, both re-hearings of the same well count.

  This is why `Bearcats NB BUF 210H Unit` is deliberately *not* aliased onto
  `Bearcats NB BUF`: it is a later single-well hearing, and aliasing it let
  one well's cost supersede the unit's own three-well row. The unit keeps the
  three-well hearing and the 210H row is left unmatched. `gis_data` asserts
  it, so the decision cannot quietly revert.
- **D&C is dollars per lateral foot** (508 - 1308 across the current file) and
  `LL` is the average lateral per well, which is why it is fractional when
  `Wells` > 1. `dcPerFt`, `lateralFt` and `hearingDate` in the registry format
  them; `hearingDate` parses the ISO string directly rather than through
  `Date`, which would shift the day across a timezone for a date-only value.

### Unit selection for analysis

A **Select units** switch in the GIS toolbar turns map clicks into picks:
while it is on, a click on a unit adds it to the analysis list or removes it,
instead of identifying features. Picks are outlined in magenta
(`--gis-marked-*`, a hue no status or D&C band uses) on their own pane, under
the click highlight. Turning the switch on shows ODNR Units and loads every
`units`-category layer, so the D&C fields are there even with Unit D&C hidden.
In select mode a unit search result adds that unit (never removes it) and
flies to it, since search is how one unit is found among 829.

The list opens in the Deal Model's **Unit Analysis** tab ("Open in Deal
Model"): operator, hearing year, wells, average lateral, D&C $/ft and unit
acres per unit, a summary row, and a CSV. `gis/unitSelection.ts` does the
work, framework-free:

- **Join.** `unitAnalysisRows` merges a unit's properties across every unit
  layer by `UNIT_ID`, first non-empty value wins: operator from ODNR Units,
  hearing date, wells, lateral and $/ft from Unit D&C. A unit the D&C workbook
  does not cover keeps those fields blank; nothing is borrowed or defaulted.
  "Year" is the hearing year, by the owner's choice; the filing date is not in
  the data.
- **Summary.** Units with D&C data only. Lateral is per well
  (`sum(wells x lateral) / sum(wells)`) and D&C is total cost over total
  lateral feet (`sum(wells x lateral x $/ft) / sum(wells x lateral)`), so a
  four-well unit and a long lateral weigh accordingly.

The shell (`ui/shell/AppShell.tsx`) owns the picked ids, so the tab's Remove
and Clear all also un-outline units on the map; the GIS builds the rows
because it holds the layers. Session only: rows need the unit layers, which
load when the GIS opens, and the GIS persists preferences, never feature data.
Nothing here touches the engine.

### Frio units for the Deal Model

A **Tag Frio units** switch, exclusive with Select units (`tagMode`, not
persisted), turns clicks on a Frio unit into tags: each tagged unit is a slot
in the Deal Model, so tagging adds a slot and tagging again removes it.
Turning it on shows Frio Units and loads Frio Wells and Type Curve Areas
without drawing them, because a slot needs its wells' laterals and its area's
curve. Tagged units share the magenta outline with picks.

`gis/frioUnits.ts` (`frioUnitInfo`) reads one unit into the figures a slot
needs from the unfiltered layers, so a Frio filter never changes them: TenOaks'
gross and net acres, WI and NRI, well counts by reserve category, the average
lateral of the unit's undeveloped wells, and the Type Curve Area under the
unit's label point (`labelAnchor` + `pointInGeometry`), named through
`tcCurveStats`. 56 of the 184 units sit in an area; the rest get no curve
rather than a guess. The mapping to slot inputs and the statuses are in the
README ("Frio units").

The model owns the tags, since they are slots: the shell passes a clicked
unit's figures down to the Deal Model (`frioToggle`, a new `n` per click) and
the model reports the tagged ids back up (`onFrioUnitIds`) for the outline.

**Risk colors.** Selecting a Frio unit (outside tag mode) adds a green /
yellow / red picker to the selection drawer (`FeaturePanel`'s `actions`
slot). Colors are drawn through `MapAdapter.setTinted(groups)`: each group is
a tone and its features, filled from the tokens `--gis-tint-<tone>-line` and
`--gis-tint-<tone>-fill` (light and dark in `gis.css`) on a pane under the
magenta outline, so a tagged colored unit shows both. Only units the Frio
Units layer currently draws are tinted (layer on, after its filters). The
shell owns the colors (`useFrioRiskValue`: the page's `db`, collection
`frio_risk`, one document per unit) and passes them to the map and the model;
the model applies them to tagged units' TC risk (README, "Risk colors").

## 6. Asset, loading and caching strategy

- All GIS data is served from the artifact's **asset store** (`/_blob/<id>`),
  reference layers included. The page declares `capabilities: {downloads: true,
  assets: {}}`. Declaring `assets` makes the artifact organization-internal,
  which is the intended sharing model for proprietary GIS data.
- `gis-data/manifest.json` maps each layer key to its tracked file, sha256 and
  published asset `{id, url}`. The build imports the manifest, so asset ids are
  never hardcoded in the registry. Publishing a new dataset:
  1. add the `.geojson` under `gis-data/base/` or `gis-data/layers/`;
  2. add a manifest entry and run `node gis-data/scripts/manifest.mjs digest`;
  3. upload the file (as `.json`) to the artifact's asset store and record the
     id with `node gis-data/scripts/manifest.mjs set-asset <key> <id>`;
  4. `npm run build`, publish `dist/index.html`.
  A layer whose manifest url is empty shows "not published" in the panel.
- `LayerStore` holds one in-flight request per layer, caches parsed data for
  the session and exposes `idle | loading | ready | error` with a retry.
  `GisModule` calls `load` the first time an idle layer is switched on; toggling
  it off removes it from the map but keeps the cached data.
- Leaflet (147 KB) is injected from cdnjs (jsdelivr fallback) the first time
  GIS opens; its CSS is inlined by `build.mjs` with the two rules that reference
  remote PNGs removed.

## 7. Map state

`ui/gis/state/gisReducer.ts`: `visible`, `labels`, `view`, `unitOperators`,
`filters` (per layer, per filter id, the ticked values), `selection`
(`{at, hits[], primary}`), `detailOpen`, `selectMode` and `tagMode` (not persisted). Persisted per browser under
`localStorage["utica-gis-v1"]` (visibility, labels, view, operator and layer filters; never data), and
restored on top of registry defaults so a newly registered layer gets its
default. The Deal Model draft key and schema are untouched.

## 8. Adding a new GIS dataset

1. Convert to EPSG:4326 GeoJSON outside the repo; confirm a stable id property.
2. Drop it in `gis-data/layers/`, register it in `manifest.json` (step list above).
3. Add one `LayerDefinition` to `OPTIONAL_LAYERS` in `gis/layers/registry.ts`
   (`tier: "optional"`, `loading: "lazy"`, `defaultVisible: false`).
4. Add its style tokens to all three theme blocks in `ui/gis/gis.css`.
5. Add the expected count/geometry to `EXPECTED` in `tests/gis_data.test.ts`.
6. `npm test`. No map code changes are expected. Line layers are picked
   within a pixel tolerance (Frio Wells); point layers should set
   `renderer: "canvas"` and will need a point rule in `hitTest`.
7. Optional: `group` lists it in a collapsible section; `filters` and `totals`
   add checkbox filters and sums under it (section 5, Frio).

## 9. Testing

`npm test` runs the engine reconciliation and UI suites unchanged, then:

| Test | Covers |
|---|---|
| `ui_boundary.test.ts` | ui → engine only via `engine/index`; ui → gis only via `gis/index`; `gis/` free of engine, ui and React; engine free of gis/ui |
| `ui_shell.test.tsx` | peer navigation, both modules stay mounted, Deal Model results survive a switch |
| `gis_registry.test.ts` | registry validation, manifest keys, draw and selection order, legend order, tokens in every theme block, asset resolution |
| `gis_data.test.ts` | the four GeoJSON files (see §3), hit test at a known point, TC_NUMBER 1..30, label placement drops collisions |
| `gis_store.test.ts` | eager vs lazy, in-flight dedupe, cache, error and `not_published`, retry, evict |
| `gis_unit_selection.test.ts` | unit join across ODNR Units and Unit D&C, blanks outside the workbook, all 363 D&C units round-trip, footage-weighted summary (hand-computed), toggling |
| `gis_ui.test.tsx` | jsdom + fake `MapAdapter` + file-backed fetch: eager load, toggles, township-name toggle is labels-only, optional layer lazy-loads on toggle with labels and is primary on click, click → popup and detail panel, highlight, zoom-to-feature/layer, empty click clears, select units → outline → Unit Analysis tab → remove/clear, hidden/visible relayout |

Leaflet itself is not run in jsdom; the `MapAdapter` interface is the seam. The
Milestone 0 spike (a disposable artifact) verified the real runtime: Leaflet
dynamic load, `/_blob` fetch, render timing.

## 10. Artifact/runtime limitations discovered

- **CSP**: scripts only from cdnjs / jsdelivr; no remote tiles, images, fonts or
  fetches. Hence vector-only, Leaflet CSS inlined, `circleMarker`/SVG icons
  instead of Leaflet's PNG markers. A basemap, if ever wanted, would be a
  georeferenced raster uploaded as an asset and shown with `L.imageOverlay`.
- **Asset store** accepts `.json` but not `.geojson`; 20 MiB per asset.
- **Declaring `assets`** makes the artifact organization-internal (never public).
- **Capabilities are a full-set declaration**: republishing with a non-empty
  `capabilities` object must restate `downloads: true`.
- **Asset ids are per artifact**: a second artifact (or a re-created one) needs
  its own uploads and manifest values.
- **One JS bundle**: only data is lazy; Leaflet is the one deferred script.
- **Hidden modules do not lay out**: the adapter calls `invalidateSize()` when
  the GIS becomes visible again.
- **Blocked browser dialogs** (already known from the Deal Model): no
  `confirm`/`alert` in the artifact iframe.
- **Sandbox is ephemeral**: the repository is the source of truth; every session
  ends with a commit and a push (or a bundle handed over for pushing).
