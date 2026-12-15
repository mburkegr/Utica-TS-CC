# Utica platform

One self-contained HTML artifact hosting peer modules: the **Deal Model** (a
deterministic TypeScript engine reconciled against the original Python/Streamlit
model, plus its React interface) and **GIS** (Leaflet map over EPSG:4326
reference geography with a registry-driven Layer Library). See
`ARCHITECTURE_GIS.md` for the GIS design.

## Layout

| Path | Contents |
|---|---|
| `engine/` | The calculation engine (17 modules). No UI imports. Public surface is `engine/index.ts`. |
| `ui/` | React interface. Imports the engine only through `engine/index`. `ui/shell/` is the master `Deal Model | GIS` navigation; `ui/gis/` the GIS module. |
| `gis/` | Framework-free GIS library: layer registry, loaders, geometry, map adapter. No engine or React imports. |
| `gis-data/` | Browser-ready GeoJSON (`base/` reference layers, `layers/` optional datasets), `manifest.json` with published asset ids, maintenance script. |
| `tests/` | 53 test programs: Python-fixture reconciliation, regressions, price decks, type-curve libraries, % unitized and NRI sensitivities, standalone carry sensitivity, carry value per acre, full-cycle slot returns, deal log, monthly detail CSV, cost carry, email export, chart layout, archived deals, slot names, slot include flags across Del/Dup/slot count, acreage trade, pricing inputs and table tab order, UI integration, master shell, GIS data/registry/store/search/unit selection/UI, Type Curve Areas from the workbook, Frio units tagged into the model, gas and NGL cost method (split fees vs combined diff), PDP valuation (engine and tab), PDP packages (ARIES forecast upload, full-length forecasts, archive), Frio risk colors (map colors stored in db, TC risk per color), the Frio lease-to-unit crosswalk workbook (xlsx writer, totals against the units layer). |
| `data/` | Type-curve libraries and price decks as JSON. `price_file_library.json` and `type_curve_library.json` are the live deck and curves the app bundles, generated from the tracked rows in `source/price_deck.csv` and `source/type_curves.csv` by `scripts/build_price_deck.py` and `scripts/build_type_curves.py`; `validation_price_deck.json` and `validation_type_curve_library.json` are the frozen copies the reconciliation suite reads (ENGINE_VALIDATION_SUMMARY.md section 9). |
| `diagnostics/` | `compare_inputs.ts`: runs a deal in full-life and 360-month parity mode and diffs the monthly cash flows against a Python audit export. |
| `harness/` | Python harness that generated the golden fixtures from the pinned reference model. |
| `fixtures/` | `utica_fixtures.zip`: the golden fixture set (14 cases, L00-L12 exports, manifests). |
| `dist/` | The built artifact (`index.html`), published with `capabilities: {downloads: true, assets: {}}`. |

## Commands

```bash
npm install
npm run typecheck     # tsc
npm test              # full suite: engine reconciliation + UI tests
npm run build         # writes dist/index.html
```

`npm test` expects the fixtures unzipped; point it at them with
`FIXTURE_ROOT=/path/to/utica_fixtures`.

## Refreshing the price deck

A new price strip is a data change, not an engine change. The reconciliation
suite reads a frozen deck, so new prices cannot move a reconciliation result
(ENGINE_VALIDATION_SUMMARY.md section 9).

```bash
python3 data/scripts/build_price_deck.py extract <workbook.xlsx> data/source/price_deck.csv <as-of YYYY-MM-DD>
python3 data/scripts/build_price_deck.py build data/source/price_deck.csv data/price_file_library.json
npm test && npm run build      # then commit, including dist/index.html
```

`extract` needs openpyxl and expects a first sheet with `month`, `oil_price`,
`gas_price` columns; `build` is stdlib only. The as-of date is when the strip
was struck. The workbook does not carry it, so `extract` takes it as an
argument and writes it to the CSV beside the rows; `build` refuses a CSV
without one. It ships in the deck JSON as `as_of`, and the Pricing tab shows
it ("Price file strip as of 12/8/26"). The deck is bundled into
`dist/index.html` rather than fetched, so the artifact shows new prices only
after a rebuild and a republish.

## PDP valuation

The **PDP Valuation** tab values producing wells from monthly gross volumes.
Upload a CSV or paste rows from Excel: one row per well per month, with a header
row naming `Well`, `Month`, `Oil` (bbl), `Gas` (Mcf, raw wellhead), `WI` and
`NRI` (decimal or percent). Each well's WI and NRI are the file's own: there are
no default interests, a file or well without them is refused, and the tab shows
them read-only (change the file and load it again to change one). The reader (`ui/adapters/pdpUpload.ts`) accepts common header
spellings and month formats and refuses a file row by row rather than guessing.
An ARIES forecast export (`Propnum, Well, API10, ..., GR_TOTAL_WI, GR_TOTAL_NRI,
Prod_Mth, Gross_Oil_Bbls, Gross_Gas_Mcf`) reads as is: wells are named by the
`Well` column and listed in well-name order, other columns are ignored.

Every month of a forecast is valued, however long it runs: PDP has no 360-month
cutoff (that cutoff is the development model's master calendar). Each well runs
from its first month with volume to its last; the zero months a forecast export
puts before first production are dropped, because a zero month carries fixed LOE
and no revenue, so with the economic limit on it would shut the well in before
it produced.

Pricing, the NGL profile and taxes come from the Pricing & NGL and Costs &
Taxes tabs; differentials, NGL yield, LOE and fees are set on the PDP tab.
PDP always uses split fees (upstream G&P, gas LOE, gas transport, NGL T&F on
recovered barrels, a basis-only gas diff), on the same volume basis as a
split-fee development slot, whatever gas cost method the deal uses; the
deal's method applies to its development slots only. The tab shows PV
at a headline rate, a PV table by discount rate and price case, the IRR at a
purchase price, and annual cash flow, each with a CSV. The calculation is
`engine/pdp.ts` (ENGINE_VALIDATION_SUMMARY.md section 14). The setup is kept in
the browser's working draft.

The wells on the tab are one **PDP package**, named at the top of the tab (e.g.
FRIO). **Archive Package** saves it, wells, every month of their volumes and the
tab's assumptions, to the page's `db` beside the archived deals, and the list
below it opens or deletes saved packages. Pricing, NGL and taxes are not saved
with a package; they come from the deal on screen. A package's volumes are larger
than one db document (256 KiB), so `ui/adapters/pdpArchive.ts` stores a header at
`archived_pdp/<name>` and the volumes in about 180 KB chunks under
`archived_pdp/<name>/volumes/`, each stamped with its save; a package whose chunks
don't match its header is refused rather than half loaded.

## Refreshing the type-curve library

The same pattern. The reconciliation suite reads a frozen copy of the curves,
so a new library cannot move a reconciliation result.

```bash
python3 data/scripts/build_type_curves.py extract <workbook.xlsx> data/source/type_curves.csv
python3 data/scripts/build_type_curves.py build data/source/type_curves.csv data/type_curve_library.json
npm test && npm run build      # then commit, including dist/index.html
```

`extract` needs openpyxl and expects two sheets: `tc_metadata` (`tc_name`,
`base_lateral`) and `tc_monthly` (`tc_name`, `month`, `oil`, `gas`), with oil
in bbl/month and raw gas in Mcf/month per well at the base lateral. Corrections
the owner approved for a workbook live in `CORRECTIONS` in the script (the
December 2026 workbook: TC 24 and 25 scaled from thousands; TC 5's base
lateral, once corrected to 10,000 ft, is now fixed in the workbook itself); each refuses to apply once the workbook no longer has the
error, so delete an entry when the source is fixed. The library replaces the
previous one entirely: a draft that names a retired curve stops with "Type
curve not found" until the slot is given a current curve.
`tests/type_curve_library.test.ts` checks every curve is in bbl/Mcf and that
TC 1-30 match the GIS Type Curve Areas' gas EUR per foot within 15%.

## Archived deals

The Archived Deals tab (after Frio Units) saves and reloads named deals.
Archive Deal saves every model input under the opportunity name typed on the
Development tab; archiving a name again replaces that deal after a confirm.
Load Deal puts a saved deal's inputs back on screen; press Run Model for its
results. Fields added to the model after a deal was saved load with their
defaults.

Deals are stored in the published artifact's own database (the `db` runtime
capability), one document per deal in the `archived_deals` collection. They
survive reloads, other devices and republishes, and everyone who can open the
page sees the same archive; only people with interact or edit access can
save or delete. The artifact must keep `db` in its declared capabilities:
a republish that omits `capabilities` carries it forward, but one that passes
a new set must include `db: {}`. Outside the published page (tests, a local
file) the tab says the archive is not available.

## Frio units

Frio units can be tagged on the map and run as slots. In the GIS, turn on
**Tag Frio units** (exclusive with Select units): clicking a Frio unit adds
it to the deal as a new slot, clicking it again removes that slot, and
tagged units are outlined. **Open Frio units** goes to the **Frio Units**
tab (after Unit Analysis).

Each slot is made from TenOaks' figures when the unit is tagged
(`gis/frioUnits.ts`, `ui/adapters/frioUnits.ts`):

| Slot input | From |
|---|---|
| Unit name | `UnitID` |
| Unit acres, net acres, % unitized | `GrossAcres`, `NA_ppls`, 100%: the slot's WI is TenOaks' `WI_ppls` |
| NRI | `NRI_ppls / WI_ppls` |
| Gross wells | wells and locations less producing (PDP) ones, times the status below |
| Lateral | average `LatLength (ft)` of the unit's undeveloped Frio wells (all its wells if it has none) |
| Type curve | the library curve of the Type Curve Area under the unit's label point; blank where no area covers it (128 of 184 units), set on the tab |

Every other input starts at the slot defaults. The first tag drops slots
still exactly as "Number of slots" made them.

**Status** sets only the slot's gross wells:

- **Standard**: every well still to drill.
- **Risked**: those wells times the risked factor (default 50%, set on the
  tab), so capital, production and costs scale together, like a chance of
  development. Changing the factor moves every Risked unit.
- **No value**: no wells. The slot stays included, so the acres and their
  acquisition cost remain in the deal; a low $/acre on the slot gives minimal value.

The slot carries the link and status (`frioUnitId`, `frioStatus`: labels
the engine never reads, like `slotName`); the tagged units' figures and the
factor are saved with the working draft and archived deals. The engine is
unchanged: these are ordinary slot inputs.

### Risk colors

Any Frio unit can be colored **green**, **yellow** or **red** on the map:
click the unit (outside tag mode), then pick its color in the selection
panel; pick it again or press Clear to remove it. Colored units are filled in
their color while the Frio Units layer is on.

On the **Frio Units** tab each color has a **TC risk** (defaults: green 100%,
yellow 75%, red 50%). A tagged unit with a color runs at its color's factor
through its slot's TC Risk input, so it scales production, not the wells
drilled (that is the status). Changing a factor moves every slot of that
color. A colored unit's TC risk follows its color; clear the color to set it
by hand. A unit whose color is cleared goes back to 100%; a unit that never
had a color keeps whatever TC risk it has (`ui/adapters/frioRisk.ts`,
`applyRiskColors`).

Colors are a view of the unit, not of one deal, so they are stored in the
artifact's `db`, one document per unit in the `frio_risk` collection, and
everyone who opens the page sees the same map. A copy of the page with no
`db` keeps them in that browser's localStorage and says so. The factors, and
the color each slot was last given, are saved with the working draft and
archived deals.

## Acreage trade

The **Acreage Trade** tab sets the acreage being analyzed (the other
company's slots) against acreage of ours offered in exchange. Modeled on the
Towe trade workbook (`Towe_trade_02.18.26.xlsx`, Trade Table).

- **Packages.** Each slot is put in a package from a dropdown on the tab (or
  left out of the trade). The package is a label on the slot
  (`tradePackageId`), like the slot name: the engine never reads it and the run
  signature leaves it out, so packaging never marks results stale. It travels
  with the slot through duplicate, archive and load. The same table edits each
  slot's $/acre bid (the slot input Development edits; read-only while the
  deal bid override is on) and shows each slot's individual full-cycle IRR,
  MOIC, net cash flow and payback from the model run, greyed once inputs change
  until *Recalculate slot returns* re-runs the model in place. *Value
  packages* re-runs the model first when it is out of date.
- **Valuation** (*Value packages*). Each package runs through the engine as
  its own deal, as the standalone slot runs do. *At bid*: the value is the
  run's acquisition cost at the slots' bids (or the deal's bid override), with
  that run's IRR and MOIC. *At target IRR*: the flat $/net acre bid at
  which the package earns the target IRR, found by bisecting the bid override
  to $1/acre. No economics are computed outside the engine; the rest is
  arithmetic on those values (`ui/adapters/acreageTrade.ts`).
- **Our acreage**, two ways that add together. Rows typed in with net acres,
  NRI and $/acre (kept as entered under either valuation); and our own slots
  put in the fixed **Our acreage** package from the slot table's package list,
  valued by the engine exactly as their packages are, at bid and at the
  target IRR. Ratios at bid then use our at-bid $/acre, ratios at the target
  IRR our target-IRR $/acre, so modeled acreage meets the same hurdle as
  theirs. If our modeled acreage cannot reach the target, the target-IRR
  figures read n/a rather than fall back to the typed rows alone. Each row,
  and the modeled acreage, has its own **% to trade** (the workbook's "% of
  Towe Acreage Traded", row by row). Ratios and balancing use the acreage
  traded at its blended $/acre; with one % on every row that is the same as
  the workbook's single %. Setups saved with the old single % apply it to
  every row that has none of its own.
- **Acre basis.** Net acres by default. The NRI basis normalizes to a
  reference NRI (80% by default): NRI acres = net acres x NRI / 80%. At 80% the
  two bases agree exactly; a different NRI moves that block's acres, and so the
  ratio. The $/acre entered for our acreage is kept when switching.
- **Outputs.** Trade ratio = their acres per one of ours at equal value = our
  $/acre / their $/acre, at bid and at the target IRR. Balancing: the value gap,
  our acres that equal their package, and their acres our traded acreage buys
  (the workbook's "Total Acreage Acquired"). Package returns. A ratio vs. price
  table (the workbook's $5,000-11,000 strip, in two directions). Ratios round
  halves up as Excel's `FIXED` does.
- **Cash boot.** A cash amount on our side of the trade, entered as *We pay*
  or *They pay* (stored signed: positive when we pay). It adds to what we give
  in the balancing figures: the gap after cash, our acres that with the cash
  equal their package, and their acres our acreage plus the cash buys. *Cash to
  balance* is the boot that evens the trade by itself, and *Balance with cash*
  sets the boot to it. The ratio of prices does not move; the *effective
  ratio* (their acres at parity per our acre traded) shows the trade with the
  cash.
- **Trade summary.** The workbook's two-sided layout. Trading: our rows (net
  acres, NRI acres = net x NRI, $/acre on the basis, value), total available,
  % traded, total traded, the trade ratio and what remains. Receiving: our
  traded value, with any cash, buys their packages in fill order at each
  package's own $/acre, filling one before the next (so the last one bought
  can be partial); total acquired, and anything their packages cannot cover.
  The fill order is the numbered order of the package chips, changed with
  their arrows. Each package is valued on its own, so reordering does not need
  a re-value. The email export and the CSV number their packages in fill order
  and state it.
  Checked against the Towe / Rubel + Storm sheet (1.50 : 1.00, 420.3 net
  acres acquired). In the email export and the CSV.
- **Full trade.** The no-cash view: we trade all the acreage we offer (after
  any % to trade) and take theirs until our value runs out. A headline gives
  their acres at current values (our traded value / their $/acre), and a table
  on the ratio table's price axes gives it at each pair of prices: our traded
  acres x our $/acre / their $/acre. The email export and the CSV carry both
  this table and the ratio vs. price table.
- Saved with the working draft and with archived deals; the email export and
  a CSV carry the tables while the valuation is current.

`tests/ui_acreage_trade.test.tsx` reproduces the workbook's 1.70 : 1.00 ratio,
its 477.10 acres acquired and its ratio strip, checks the cash boot on the
workbook's numbers, and checks the target-IRR bid
against the engine on both sides of it.

## Provenance and validation

The engine is reconciled to the Python reference at commit `92cad9a5` of
`Utica-Model-V7`. Every module matches within documented tolerances; see
`ENGINE_VALIDATION_SUMMARY.md` for the case-by-case results, the intentional
divergences (no 360-month calendar cutoff, acquisition override removed,
explicit `flowbackDelay = 0` handling, per-slot NGL profiles) and the
reference-model bugs found along the way.

## Rules of the road

* The engine is locked. Economic changes need explicit approval and a fixture
  reconciliation; presentation changes do not.
* No economic formulas in `ui/`. A boundary test enforces the import rule.
* Keep `npm test` green before publishing a new artifact build.
