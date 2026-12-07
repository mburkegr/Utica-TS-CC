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
| `tests/` | 43 test programs: Python-fixture reconciliation, regressions, price decks, type-curve libraries, % unitized and NRI sensitivities, standalone carry sensitivity, carry value per acre, full-cycle slot returns, deal log, monthly detail CSV, cost carry, email export, chart layout, archived deals, slot names, pricing inputs and table tab order, UI integration, master shell, GIS data/registry/store/search/unit selection/UI, Type Curve Areas from the workbook. |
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
python3 data/scripts/build_price_deck.py extract <workbook.xlsx> data/source/price_deck.csv
python3 data/scripts/build_price_deck.py build data/source/price_deck.csv data/price_file_library.json
npm test && npm run build      # then commit, including dist/index.html
```

`extract` needs openpyxl and expects a first sheet with `month`, `oil_price`,
`gas_price` columns; `build` is stdlib only. The deck is bundled into
`dist/index.html` rather than fetched, so the artifact shows new prices only
after a rebuild and a republish.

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

The Archived Deals tab (after Unit Analysis) saves and reloads named deals.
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
