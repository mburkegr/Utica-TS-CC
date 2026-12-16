/**
 * GIS module in jsdom with a fake MapAdapter (Leaflet is not exercised here; the
 * adapter interface is the seam) and a fetch that serves the tracked GeoJSON.
 * Covers: eager reference loading, layer toggles, township-name toggle (labels
 * only), click → popup + detail panel, zoom-to-layer / feature, and the shell.
 */
import "global-jsdom/register";
import * as fs from "node:fs"; import * as path from "node:path";
import React from "react";
import { render, screen, fireEvent, waitFor, act } from "@testing-library/react";
import { AppShell } from "../ui/shell/AppShell";
import { initialState } from "../ui/state/defaults";
import { deck, lib } from "./adapters";
import { LAYER_REGISTRY, LayerStore, labelAnchor, unitStatusLabel, unzipStore, XLSX_MIME, type MapAdapter, type MapAdapterEvents, type LayerDefinition, type LayerData, type Selection, type Bbox, type Position } from "../gis/index";
import manifest from "../gis-data/manifest.json";
import { saveGisState, loadGisState, GIS_STORAGE_KEY } from "../ui/gis/state/gisPersistence";
import { initialGisState, gisReducer } from "../ui/gis/state/gisReducer";

const root = path.join(path.dirname(new URL(import.meta.url).pathname), "..");
let failures = 0;
const check = (name: string, ok: boolean, detail = "") => { console.log(`  ${ok ? "PASS" : "FAIL"}  ${name}${detail ? "  (" + detail + ")" : ""}`); if (!ok) failures++; };

/** Serves /_blob/<key> from the tracked files so the UI test exercises the real datasets without a network. */
const testManifest = { layers: Object.fromEntries(Object.entries((manifest as any).layers).map(([k, v]: [string, any]) => [k, { ...v, asset: { id: k, url: `/_blob/${k}` } }])) };
const fetchImpl = async (url: string) => { const key = url.replace("/_blob/", ""); const file = path.join(root, testManifest.layers[key].file); return { ok: true, status: 200, text: async () => fs.readFileSync(file, "utf8") }; };

class FakeAdapter implements MapAdapter {
  calls: string[] = []; layers = new Map<string, LayerData | null>(); labels = new Map<string, LayerData | null>(); highlight: Selection | null = null; popup: string | null = null; fits: Bbox[] = []; events!: MapAdapterEvents; mounted = false;
  async mount(_c: HTMLElement, opts: { events: MapAdapterEvents }) { this.events = opts.events; this.mounted = true; setTimeout(() => opts.events.onReady(), 0); }
  destroy() { this.mounted = false; } invalidateSize() { this.calls.push("invalidateSize"); }
  setLayer(def: LayerDefinition, data: LayerData | null) { if (this.layers.get(def.id) !== data) this.calls.push(`setLayer:${def.id}:${data ? "on" : "off"}`); this.layers.set(def.id, data); }
  setLabels(def: LayerDefinition, data: LayerData | null) { if (this.labels.get(def.id) !== data) this.calls.push(`setLabels:${def.id}:${data ? "on" : "off"}`); this.labels.set(def.id, data); }
  setHighlight(_d: LayerDefinition | null, _data: LayerData | null, sel: Selection | null) { this.highlight = sel; }
  marked: string[] = [];
  setMarked(features: readonly { id?: string | number }[]) { this.marked = features.map((f) => String(f.id)); }
  setTinted() {}
  view: { center: Position; zoom: number } | null = null;
  fitBbox(b: Bbox) { this.fits.push(b); } getView() { return this.view; }
  openPopup(_p: Position, html: string) { this.popup = html; } closePopup() { this.popup = null; } refreshTheme() {}
  click(p: Position) { this.events.onClick(p); }
}

async function main() {
  console.log("\nGIS module (fake map adapter)");
  const adapter = new FakeAdapter();
  const store = new LayerStore(LAYER_REGISTRY, testManifest as any, fetchImpl);
  render(<AppShell data={{ typeCurves: lib, priceDeck: deck }} initial={initialState(deck)} restoreDraft={false} initialModule="deal" gis={{ adapterFactory: () => adapter, store, restorePrefs: false }} />);
  fireEvent.click(screen.getByTestId("module-gis"));
  await waitFor(() => { if (!adapter.mounted) throw new Error("map not mounted"); });
  await waitFor(() => { if (!/3 layers/.test(screen.getByTestId("gis-status").textContent ?? "")) throw new Error("layers not loaded"); }, { timeout: 5000 });
  check("opening GIS loads all three reference layers", /3 layers · 197 features/.test(screen.getByTestId("gis-status").textContent ?? ""), screen.getByTestId("gis-status").textContent ?? "");
  await waitFor(() => { if (adapter.layers.get("ref.counties") == null) throw new Error("not on map"); });
  check("every reference layer is placed on the map", ["ref.counties", "ref.townships", "ref.phase_windows"].every((id) => adapter.layers.get(id) != null));
  check("county labels on by default, township labels off", adapter.labels.get("ref.counties") != null && adapter.labels.get("ref.townships") == null);
  check("map fit to the union of the reference layers once loaded", adapter.fits.length === 1 && adapter.fits[0][0] < -81.72 && adapter.fits[0][2] > -80.52 && adapter.fits[0][1] < 39.54 && adapter.fits[0][3] > 40.98, adapter.fits.map((b) => b.map((v) => v.toFixed(2)).join(",")).join(" | "));
  check("layer panel lists the reference layers, Type Curve Areas and ODNR Units under Layer library", ["ref.counties", "ref.townships", "ref.phase_windows", "opt.tc_areas", "opt.odnr_units"].every((id) => screen.getByTestId(`layer-toggle-${id}`)) && document.querySelector('[data-testid="optional-empty"]') === null);
  check("optional layers are not fetched until toggled", ["opt.tc_areas", "opt.odnr_units"].every((id) => store.get(id).state === "idle" && adapter.layers.get(id) == null));
  const phaseRows = [...screen.getByTestId("legend-ref.phase_windows").querySelectorAll(".gis-legend-row")].map((r) => r.textContent);
  check("the phase legend is one unfilled boundary row, not six colours", phaseRows.join("|") === "Phase window boundary", phaseRows.join("|"));

  // Visibility toggle removes the layer and its labels; toggling back restores both.
  fireEvent.click(screen.getByTestId("layer-toggle-ref.counties"));
  await waitFor(() => { if (adapter.layers.get("ref.counties") != null) throw new Error("still on"); });
  check("unchecking Counties removes the layer and its labels", adapter.layers.get("ref.counties") == null && adapter.labels.get("ref.counties") == null);
  fireEvent.click(screen.getByTestId("layer-toggle-ref.counties"));
  await waitFor(() => { if (adapter.layers.get("ref.counties") == null) throw new Error("still off"); });
  check("re-checking Counties restores the layer and labels", adapter.layers.get("ref.counties") != null && adapter.labels.get("ref.counties") != null);

  // Township names: labels only, never the boundary layer.
  const before = adapter.layers.get("ref.townships");
  fireEvent.click(screen.getByTestId("label-toggle-ref.townships"));
  await waitFor(() => { if (adapter.labels.get("ref.townships") == null) throw new Error("labels off"); });
  check("Show Township Names turns labels on without touching the township layer", adapter.labels.get("ref.townships") != null && adapter.layers.get("ref.townships") === before);
  fireEvent.click(screen.getByTestId("label-toggle-ref.townships"));
  await waitFor(() => { if (adapter.labels.get("ref.townships") != null) throw new Error("labels on"); });
  check("turning township names off keeps the township layer", adapter.labels.get("ref.townships") == null && adapter.layers.get("ref.townships") === before);

  // Optional layer: lazy load on toggle, TC_NUMBER labels on, top of the selection stack; toggling off removes both.
  fireEvent.click(screen.getByTestId("layer-toggle-opt.tc_areas"));
  await waitFor(() => { if (adapter.layers.get("opt.tc_areas") == null) throw new Error("tc not on map"); }, { timeout: 5000 });
  check("toggling Type Curve Areas lazy-loads it and places it with its labels", store.get("opt.tc_areas").state === "ready" && adapter.labels.get("opt.tc_areas") != null && /4 layers · 227 features/.test(screen.getByTestId("gis-status").textContent ?? ""), screen.getByTestId("gis-status").textContent ?? "");
  act(() => adapter.click([-81.0860, 40.5728]));
  await waitFor(() => { if (adapter.highlight?.layerId !== "opt.tc_areas") throw new Error("not primary"); });
  check("clicking a TC polygon opens its full details first, with the reference layers as tabs", /^TC \d+: /.test(screen.getByTestId("selection-title").textContent ?? "") && screen.getByTestId("selection-tab-ref.townships") !== null && /Shape_Area/.test(screen.getByTestId("feature-panel").textContent ?? ""), screen.getByTestId("selection-title").textContent ?? "");
  // Base lateral and EURs come from the owner's type-curve workbook, not the map file (gis_tc_workbook checks the values).
  check("TC popup carries its fields, with base lateral and EURs from the workbook", ["Name", "AOI", "TC number", "Spacing", "Model type curve", "Base lateral (workbook)", "Oil EUR (workbook)", "Gas EUR (workbook, raw)", "Confidence"].every((l) => (adapter.popup ?? "").includes(`${l}</dt>`)) && !/>Base LL<|>Oil EUR<|>Gas EUR</.test(adapter.popup ?? ""));
  fireEvent.click(screen.getByTestId("clear-selection"));
  fireEvent.click(screen.getByTestId("layer-toggle-opt.tc_areas"));
  await waitFor(() => { if (adapter.layers.get("opt.tc_areas") != null) throw new Error("tc still on"); });
  check("toggling Type Curve Areas off removes layer and labels but keeps the session cache", adapter.labels.get("opt.tc_areas") == null && store.get("opt.tc_areas").state === "ready");

  // ODNR Units: the same optional-layer contract, plus a status legend and unit-first identification.
  fireEvent.click(screen.getByTestId("layer-toggle-opt.odnr_units"));
  await waitFor(() => { if (adapter.layers.get("opt.odnr_units") == null) throw new Error("units not on map"); }, { timeout: 10000 });
  check("toggling ODNR Units lazy-loads all 829 units and places them on the map", store.get("opt.odnr_units").state === "ready" && /5 layers · 1,056 features/.test(screen.getByTestId("gis-status").textContent ?? ""), screen.getByTestId("gis-status").textContent ?? "");
  check("ODNR Units draws unlabeled", adapter.labels.get("opt.odnr_units") == null && document.querySelector('[data-testid="label-toggle-opt.odnr_units"]') === null);
  const legendLabels = [...screen.getByTestId("legend-opt.odnr_units").querySelectorAll(".gis-legend-row")].map((r) => r.textContent);
  check("ODNR Units legend shows the four expanded ODNR status names", legendLabels.join("|") === "Pending|Effective|Chief's Order Issued|No Longer Effective", legendLabels.join("|"));
  act(() => adapter.click([-81.1761460636001, 40.43147027485477]));
  await waitFor(() => { if (adapter.highlight?.layerId !== "opt.odnr_units") throw new Error("unit not primary"); });
  check("clicking inside a unit identifies the unit first, with the reference layers as tabs", screen.getByTestId("selection-title").textContent === "Bowerston North" && screen.getByTestId("selection-tab-ref.counties") !== null);
  check("unit popup carries operator, order, status, formation and acreage", ["Operator", "Order no.", "Status", "Formation", "Acres"].every((l) => new RegExp(`${l.replace(".", "\\.")}</dt>`).test(adapter.popup ?? "")) && /Operator<\/dt><dd>EOG</.test(adapter.popup ?? "") && /Acres<\/dt><dd>866/.test(adapter.popup ?? ""), adapter.popup?.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").slice(0, 150));
  check("Bowerston North is filed as EOG Ohio and displays as EOG", (store.get("opt.odnr_units") as { state: "ready"; data: LayerData }).data.byId.get("BOWERSTON_NORTH")!.properties!.OPERATOR === "EOG Ohio");
  check("unit popup shows the expanded status, not the raw code", /Status<\/dt><dd>Effective</.test(adapter.popup ?? ""), adapter.popup?.match(/Status<\/dt><dd>[^<]*/)?.[0]);

  // A Gulfport unit: the popup and drawer show the canonical operator, the drawer's raw attribute list keeps the filed value.
  const gulfport = (store.get("opt.odnr_units") as { state: "ready"; data: LayerData }).data.collection.features.find((f) => f.properties!.OPERATOR === "Gulfport Energy Transferred to Gulfport Appalachia")!;
  act(() => adapter.click(labelAnchor(gulfport.geometry)!));
  await waitFor(() => { if (adapter.highlight?.layerId !== "opt.odnr_units") throw new Error("gulfport unit not primary"); });
  check("a Gulfport unit displays the canonical operator", /Operator<\/dt><dd>Gulfport Appalachia</.test(adapter.popup ?? ""), adapter.popup?.match(/Operator<\/dt><dd>[^<]*/)?.[0]);
  const panelText = screen.getByTestId("feature-panel").textContent ?? "";
  check("the detail drawer keeps the operator name as ODNR filed it", panelText.includes("Gulfport Energy Transferred to Gulfport Appalachia") && panelText.includes("Gulfport Appalachia"));
  const rawStatus = String(gulfport.properties!.STATUS);
  check("the detail drawer keeps the raw status code alongside the expanded name", panelText.includes(`STATUS${rawStatus}`) && panelText.includes(`Status${unitStatusLabel(rawStatus)}`), `raw ${rawStatus} / shown ${unitStatusLabel(rawStatus)}`);
  fireEvent.click(screen.getByTestId("clear-selection"));
  fireEvent.click(screen.getByTestId("layer-toggle-opt.odnr_units"));
  await waitFor(() => { if (adapter.layers.get("opt.odnr_units") != null) throw new Error("units still on"); });
  check("toggling ODNR Units off removes the layer but keeps the session cache", store.get("opt.odnr_units").state === "ready");

  // Unit search: typing pulls in the lazy layer, picking a result switches it on,
  // highlights the unit, opens its details and flies to it.
  check("the unit search box is in the rail", screen.getByTestId("unit-search-input") !== null);
  check("no results before a query", document.querySelector('[data-testid="unit-search-results"]') === null);
  fireEvent.change(screen.getByTestId("unit-search-input"), { target: { value: "bowerston nor" } });
  await waitFor(() => { if (document.querySelector('[data-testid="unit-search-results"]') === null) throw new Error("no results"); }, { timeout: 10000 });
  const rows = [...screen.getByTestId("unit-search-results").querySelectorAll(".gis-search-result")];
  check("searching finds the unit and shows operator, order and acreage", /Bowerston North/.test(rows[0].textContent ?? "") && /Bowerston NorthEOG/.test(rows[0].textContent ?? "") && /2016-237/.test(rows[0].textContent ?? "") && /866 ac/.test(rows[0].textContent ?? ""), rows[0].textContent ?? "");
  const fitsBeforePick = adapter.fits.length;
  fireEvent.click(screen.getByTestId("unit-search-result-BOWERSTON_NORTH"));
  await waitFor(() => { if (adapter.highlight?.featureId !== "BOWERSTON_NORTH") throw new Error("not highlighted"); });
  check("picking a result highlights that unit", adapter.highlight?.layerId === "opt.odnr_units" && adapter.highlight?.featureId === "BOWERSTON_NORTH");
  check("picking a result switches the units layer back on", adapter.layers.get("opt.odnr_units") != null && (screen.getByTestId("layer-toggle-opt.odnr_units") as HTMLInputElement).checked);
  check("picking a result opens the unit's details", screen.getByTestId("selection-title").textContent === "Bowerston North" && /Bowerston North/.test(adapter.popup ?? ""));
  const flown = adapter.fits[adapter.fits.length - 1];
  check("picking a result flies to the unit's bounds", adapter.fits.length === fitsBeforePick + 1 && flown[0] < -81.17 && flown[2] > -81.17 && flown[1] < 40.43 && flown[3] > 40.43, flown?.map((v) => v.toFixed(3)).join(","));
  check("the query clears after picking", (screen.getByTestId("unit-search-input") as HTMLInputElement).value === "" && document.querySelector('[data-testid="unit-search-results"]') === null);
  fireEvent.change(screen.getByTestId("unit-search-input"), { target: { value: "zzzznotaunit" } });
  await waitFor(() => { if (document.querySelector('[data-testid="unit-search-note"]') === null) throw new Error("no note"); });
  check("a query matching nothing says so", screen.getByTestId("unit-search-note").textContent === "No matching unit");
  fireEvent.change(screen.getByTestId("unit-search-input"), { target: { value: "" } });
  fireEvent.click(screen.getByTestId("clear-selection"));

  // Operator filter: multi-select, narrowing what the map draws, what the status
  // line counts, what a click can hit, and what search can return.
  check("the filter is collapsed and says all operators", screen.getByTestId("unit-filter-toggle").textContent?.startsWith("All operators") === true && document.querySelector('[data-testid="unit-filter-list"]') === null, screen.getByTestId("unit-filter-toggle").textContent ?? "");
  fireEvent.click(screen.getByTestId("unit-filter-toggle"));
  await waitFor(() => screen.getByTestId("unit-filter-list"));
  const opts = [...screen.getByTestId("unit-filter-list").querySelectorAll(".gis-filter-option")].map((o) => o.textContent);
  check("the list shows canonical operators with counts, most units first", opts[0] === "Ascent309" && opts[1] === "EOG239" && opts[2] === "Gulfport Appalachia118", opts.slice(0, 3).join(" | "));
  check("one option per canonical operator, no filed variants", opts.length === 15 && !opts.some((t) => /^(EOG Ohio|Eclipse|OG Resources|Rice Drilling D|Gulfport Energy|INR Onio)\d/.test(t ?? "")), String(opts.length));

  check("the unit filed with no operator is listed, so the filter can reach every unit", opts.includes("Operator not filed1"));
  fireEvent.click(screen.getByTestId("unit-filter-option-EQT"));
  await waitFor(() => { if (adapter.layers.get("opt.odnr_units")?.featureCount !== 4) throw new Error("not filtered"); });
  check("ticking one operator redraws the map with only its units", adapter.layers.get("opt.odnr_units")?.featureCount === 4);
  check("the toggle names the single selected operator", screen.getByTestId("unit-filter-toggle").textContent?.startsWith("EQT") === true);
  check("the status line counts what is drawn, not what is loaded", /5 layers · 231 features/.test(screen.getByTestId("gis-status").textContent ?? ""), screen.getByTestId("gis-status").textContent ?? "");
  check("the filter reports how much it is hiding", /4 of 829 units/.test(screen.getByTestId("unit-filter-clear").textContent ?? ""), screen.getByTestId("unit-filter-clear").textContent ?? "");

  // Two at once: the point of the multi-select.
  fireEvent.click(screen.getByTestId("unit-filter-option-Antero"));
  await waitFor(() => { if (adapter.layers.get("opt.odnr_units")?.featureCount !== 11) throw new Error("not unioned"); });
  check("ticking a second operator unions the two", adapter.layers.get("opt.odnr_units")?.featureCount === 11 && /11 of 829 units/.test(screen.getByTestId("unit-filter-clear").textContent ?? ""));
  check("the toggle summarises a multi-operator selection", screen.getByTestId("unit-filter-toggle").textContent?.startsWith("2 operators") === true, screen.getByTestId("unit-filter-toggle").textContent ?? "");
  check("both boxes read as ticked", (screen.getByTestId("unit-filter-option-EQT") as HTMLInputElement).checked && (screen.getByTestId("unit-filter-option-Antero") as HTMLInputElement).checked);
  fireEvent.click(screen.getByTestId("unit-filter-option-EQT"));
  await waitFor(() => { if (adapter.layers.get("opt.odnr_units")?.featureCount !== 7) throw new Error("not narrowed"); });
  check("unticking one of two leaves the other applied", adapter.layers.get("opt.odnr_units")?.featureCount === 7 && !(screen.getByTestId("unit-filter-option-EQT") as HTMLInputElement).checked);
  fireEvent.click(screen.getByTestId("unit-filter-option-EQT"));
  await waitFor(() => { if (adapter.layers.get("opt.odnr_units")?.featureCount !== 11) throw new Error("not restored"); });

  act(() => adapter.click([-81.1761460636001, 40.43147027485477]));
  await waitFor(() => { if (adapter.popup === null) throw new Error("no popup"); });
  check("a filtered-out unit can no longer be clicked", adapter.highlight?.layerId !== "opt.odnr_units" && !/Bowerston North/.test(adapter.popup ?? ""), adapter.highlight?.layerId ?? "none");
  fireEvent.change(screen.getByTestId("unit-search-input"), { target: { value: "bowerston" } });
  await waitFor(() => { if (document.querySelector('[data-testid="unit-search-note"]') === null) throw new Error("no note"); });
  check("search is narrowed to the selected operators", screen.getByTestId("unit-search-note").textContent === "No matching unit for the 2 selected operators" && document.querySelector('[data-testid="unit-search-results"]') === null, screen.getByTestId("unit-search-note").textContent ?? "");
  fireEvent.change(screen.getByTestId("unit-search-input"), { target: { value: "" } });

  const fitsBeforeZoom = adapter.fits.length;
  fireEvent.click(screen.getByTestId("layer-zoom-opt.odnr_units"));
  const zoomed = adapter.fits[adapter.fits.length - 1];
  check("zoom to layer frames the selection's acreage, not the whole play", adapter.fits.length === fitsBeforeZoom + 1 && zoomed[2] < -80.5 && zoomed[0] > -81.5, zoomed?.map((v) => v.toFixed(3)).join(","));
  fireEvent.click(screen.getByTestId("unit-filter-clear"));
  await waitFor(() => { if (adapter.layers.get("opt.odnr_units")?.featureCount !== 829) throw new Error("not restored"); });
  check("clearing restores every unit", adapter.layers.get("opt.odnr_units")?.featureCount === 829 && /5 layers · 1,056 features/.test(screen.getByTestId("gis-status").textContent ?? ""));
  check("the clear affordance goes away and the toggle resets", document.querySelector('[data-testid="unit-filter-clear"]') === null && screen.getByTestId("unit-filter-toggle").textContent?.startsWith("All operators") === true);
  fireEvent.click(screen.getByTestId("unit-filter-toggle"));

  fireEvent.click(screen.getByTestId("layer-toggle-opt.odnr_units"));
  await waitFor(() => { if (adapter.layers.get("opt.odnr_units") != null) throw new Error("units still on"); });

  // ODNR Drilling Units: drilled acreage as its own toggle, independent of the units layer.
  check("ODNR Drilling Units is listed and not fetched until toggled", screen.getByTestId("layer-toggle-opt.drilling_units") !== null && store.get("opt.drilling_units").state === "idle");
  fireEvent.click(screen.getByTestId("layer-toggle-opt.drilling_units"));
  await waitFor(() => { if (adapter.layers.get("opt.drilling_units") == null) throw new Error("drilling units not on map"); }, { timeout: 10000 });
  check("toggling it loads all 1,014 drilling units, with no labels and the units layer still off", store.get("opt.drilling_units").state === "ready" && adapter.layers.get("opt.drilling_units")?.featureCount === 1014 && adapter.labels.get("opt.drilling_units") == null && adapter.layers.get("opt.odnr_units") == null);
  fireEvent.click(screen.getByTestId("layer-toggle-opt.drilling_units"));
  await waitFor(() => { if (adapter.layers.get("opt.drilling_units") != null) throw new Error("drilling units still on"); });

  // Unit D&C: a toggleable layer of only the units that have a cost, labelled with it.
  check("Unit D&C is listed and not fetched until toggled", screen.getByTestId("layer-toggle-opt.unit_dc") !== null && store.get("opt.unit_dc").state === "idle");
  fireEvent.click(screen.getByTestId("layer-toggle-opt.unit_dc"));
  await waitFor(() => { if (adapter.layers.get("opt.unit_dc") == null) throw new Error("dc not on map"); }, { timeout: 10000 });
  check("toggling Unit D&C loads only the units that carry a cost", store.get("opt.unit_dc").state === "ready" && adapter.layers.get("opt.unit_dc")?.featureCount === 363);
  check("its labels are on without asking, and there is no label toggle to find", adapter.labels.get("opt.unit_dc") != null && document.querySelector('[data-testid="label-toggle-opt.unit_dc"]') === null);
  const dcLegend = [...screen.getByTestId("legend-opt.unit_dc").querySelectorAll(".gis-legend-row")].map((r) => r.textContent);
  check("the legend is the six-band cost ramp, cheapest first", dcLegend.join(" | ") === "< $500/ft | $500 - 600/ft | $600 - 700/ft | $700 - 800/ft | $800 - 900/ft | $900+/ft", dcLegend.join(" | "));

  const dcData = (store.get("opt.unit_dc") as { state: "ready"; data: LayerData }).data;
  const akers = dcData.byId.get("AKERS_HN_FRA_EAST")!;
  act(() => adapter.click(labelAnchor(akers.geometry)!));
  await waitFor(() => { if (adapter.highlight?.layerId !== "opt.unit_dc") throw new Error("dc not primary"); });
  check("clicking a D&C unit identifies it above the plain units layer", adapter.highlight?.featureId === "AKERS_HN_FRA_EAST" && screen.getByTestId("selection-title").textContent === "Akers HN FRA East");
  // The popup escapes its field labels, so "D&C" appears as "D&amp;C" in the HTML.
  check("the popup leads with the cost and the hearing date", /D&amp;C<\/dt><dd>\$748\/ft</.test(adapter.popup ?? "") && /Hearing date<\/dt><dd>3\/13\/24</.test(adapter.popup ?? ""), adapter.popup?.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").slice(0, 130));
  check("the popup carries wells, average lateral and unit acreage", /Wells<\/dt><dd>1</.test(adapter.popup ?? "") && /Avg lateral<\/dt><dd>18,595 ft</.test(adapter.popup ?? "") && /Unit acres<\/dt><dd>348</.test(adapter.popup ?? ""));
  check("the drawer keeps the raw values behind the formatted ones", /747\.51/.test(screen.getByTestId("feature-panel").textContent ?? "") && /2024-03-13/.test(screen.getByTestId("feature-panel").textContent ?? ""));
  fireEvent.click(screen.getByTestId("clear-selection"));
  fireEvent.click(screen.getByTestId("layer-toggle-opt.unit_dc"));
  await waitFor(() => { if (adapter.layers.get("opt.unit_dc") != null) throw new Error("dc still on"); });
  check("toggling Unit D&C off removes the layer and its labels", adapter.labels.get("opt.unit_dc") == null && store.get("opt.unit_dc").state === "ready");

  // Click → popup with concise attributes for every layer under the point, detail panel with tabs.
  act(() => adapter.click([-81.0860, 40.5728]));
  await waitFor(() => screen.getByTestId("feature-panel"));
  check("popup lists township, county and phase window", adapter.popup !== null && /Center township/.test(adapter.popup) && /Carroll County/.test(adapter.popup) && /North Lean Condensate/.test(adapter.popup), adapter.popup?.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").slice(0, 160));
  check("the county section is its name alone, with no attribute rows", /Carroll County/.test(adapter.popup ?? "") && !/GEOID<\/dt>/.test(adapter.popup ?? "") && !/Land acres<\/dt>/.test(adapter.popup ?? ""));
  check("the township section is its name alone", /Center township/.test(adapter.popup ?? "") && !/County<\/dt>/.test(adapter.popup ?? ""));
  check("the phase window shows its area name without repeating region and phase", /North Lean Condensate/.test(adapter.popup ?? "") && !/Region<\/dt>/.test(adapter.popup ?? "") && !/Phase<\/dt>/.test(adapter.popup ?? ""));
  check("detail panel opens on the township with county and phase tabs", screen.getByTestId("selection-title").textContent === "Center township" && screen.getByTestId("selection-tab-ref.counties") !== null && screen.getByTestId("selection-tab-ref.phase_windows") !== null);
  check("township is highlighted", adapter.highlight?.layerId === "ref.townships" && adapter.highlight?.featureId === "3901912896");
  fireEvent.click(screen.getByTestId("selection-tab-ref.counties"));
  await waitFor(() => { if (adapter.highlight?.layerId !== "ref.counties") throw new Error("not switched"); });
  check("choosing the county tab moves the highlight and the drawer still lists every raw attribute", adapter.highlight?.featureId === "39019" && screen.getByTestId("selection-title").textContent === "Carroll County" && /ALAND/.test(screen.getByTestId("feature-panel").textContent ?? "") && /GEOID/.test(screen.getByTestId("feature-panel").textContent ?? ""));
  const fitsBefore = adapter.fits.length;
  fireEvent.click(screen.getByTestId("zoom-to-feature"));
  check("zoom to feature fits the county bbox", adapter.fits.length === fitsBefore + 1 && adapter.fits[adapter.fits.length - 1][0] > -81.4 && adapter.fits[adapter.fits.length - 1][2] < -80.7);
  fireEvent.click(screen.getByTestId("layer-zoom-ref.phase_windows"));
  check("zoom to layer fits the phase-window bbox", adapter.fits.length === fitsBefore + 2 && adapter.fits[adapter.fits.length - 1][1] < 39.62 && adapter.fits[adapter.fits.length - 1][3] > 40.86);
  act(() => adapter.click([-84.5, 39.1]));
  await waitFor(() => { if (adapter.popup !== null) throw new Error("popup open"); });
  check("clicking empty map clears selection, popup and highlight", adapter.popup === null && adapter.highlight === null && document.querySelector('[data-testid="feature-panel"]') === null);

  // Select units: the switch turns clicks into picks, picks are outlined on the map, and the Deal Model's Unit Analysis tab shows them.
  const anchorOf = (id: string) => labelAnchor(store.data("opt.odnr_units")!.byId.get(id)!.geometry)!;
  fireEvent.click(screen.getByTestId("select-units"));
  await waitFor(() => { if (store.get("opt.unit_dc").state !== "ready" || store.get("opt.odnr_units").state !== "ready") throw new Error("unit layers loading"); }, { timeout: 5000 });
  check("turning on Select units shows ODNR Units and loads Unit D&C without drawing it", adapter.layers.get("opt.odnr_units") != null && adapter.layers.get("opt.unit_dc") == null && /Click units to add them/.test(screen.getByTestId("picks-count").textContent ?? ""));
  act(() => adapter.click(anchorOf("ANGEL_HWS_A")));
  await waitFor(() => { if (!/1 unit selected/.test(screen.getByTestId("picks-count").textContent ?? "")) throw new Error("no pick"); });
  check("a click in select mode picks the unit and outlines it, with no popup or drawer", adapter.marked.join() === "ANGEL_HWS_A" && adapter.popup === null && document.querySelector('[data-testid="feature-panel"]') === null, adapter.marked.join());
  act(() => adapter.click(anchorOf("BOWERSTON_NORTH")));
  await waitFor(() => { if (!/2 units selected/.test(screen.getByTestId("picks-count").textContent ?? "")) throw new Error("no second pick"); });
  act(() => adapter.click(anchorOf("ANGEL_HWS_A")));
  await waitFor(() => { if (!/1 unit selected/.test(screen.getByTestId("picks-count").textContent ?? "")) throw new Error("not removed"); });
  check("clicking a picked unit again removes it", adapter.marked.join() === "BOWERSTON_NORTH", adapter.marked.join());
  act(() => adapter.click(anchorOf("ANGEL_HWS_A")));
  act(() => adapter.click([-84.5, 39.1]));
  await waitFor(() => { if (!/2 units selected/.test(screen.getByTestId("picks-count").textContent ?? "")) throw new Error("re-add failed"); });
  check("a click off every unit changes nothing", adapter.marked.join() === "BOWERSTON_NORTH,ANGEL_HWS_A", adapter.marked.join());
  fireEvent.change(screen.getByTestId("unit-search-input"), { target: { value: "Bearcats NB BUF" } });
  fireEvent.click(await waitFor(() => screen.getByTestId("unit-search-result-BEARCATS_NB_BUF")));
  await waitFor(() => { if (!/3 units selected/.test(screen.getByTestId("picks-count").textContent ?? "")) throw new Error("search did not add"); });
  check("in select mode a search pick adds the unit without opening the drawer", adapter.marked.join() === "BOWERSTON_NORTH,ANGEL_HWS_A,BEARCATS_NB_BUF" && document.querySelector('[data-testid="feature-panel"]') === null, adapter.marked.join());
  fireEvent.change(screen.getByTestId("unit-search-input"), { target: { value: "Bearcats NB BUF" } });
  fireEvent.click(await waitFor(() => screen.getByTestId("unit-search-result-BEARCATS_NB_BUF")));
  check("searching an already-picked unit does not remove it", adapter.marked.length === 3, adapter.marked.join());
  act(() => adapter.click(anchorOf("BEARCATS_NB_BUF")));
  await waitFor(() => { if (!/2 units selected/.test(screen.getByTestId("picks-count").textContent ?? "")) throw new Error("not removed"); });

  fireEvent.click(screen.getByTestId("open-unit-analysis"));
  await waitFor(() => screen.getByTestId("unit-analysis-table"));
  const unitRow = (id: string) => document.querySelector(`[data-unit="${id}"]`) as HTMLTableRowElement | null;
  const cellsOf = (id: string) => [...unitRow(id)!.querySelectorAll("td")].map((c) => c.textContent);
  check("Open in Deal Model switches module and shows the Unit Analysis tab", document.querySelector('.app[data-module="deal"]:not(.hidden)') !== null && /Unit Analysis/.test(document.querySelector('.app[data-module="deal"] .topbar h1')?.textContent ?? ""));
  check("the D&C unit row shows operator, hearing year, wells, lateral and $/ft", cellsOf("ANGEL_HWS_A").slice(0, 6).join("|") === "Angel HWS A|EOG|2024|4|14,300|$659", cellsOf("ANGEL_HWS_A").join("|"));
  check("a unit outside the D&C workbook shows its operator with the D&C fields blank", cellsOf("BOWERSTON_NORTH").slice(1, 6).join("|") === "EOG||||", cellsOf("BOWERSTON_NORTH").join("|"));
  check("the summary covers only the unit with D&C data", /1 with D&C data/.test(screen.getByTestId("unit-analysis-summary").textContent ?? "") && screen.getByTestId("unit-analysis-dc").textContent === "$659", screen.getByTestId("unit-analysis-summary").textContent ?? "");
  fireEvent.click(unitRow("ANGEL_HWS_A")!.querySelector("button")!);
  await waitFor(() => { if (unitRow("ANGEL_HWS_A")) throw new Error("not removed"); });
  check("removing a unit in the Deal Model also un-outlines it on the map", adapter.marked.join() === "BOWERSTON_NORTH" && unitRow("BOWERSTON_NORTH") !== null, adapter.marked.join());
  fireEvent.click(screen.getByTestId("unit-analysis-clear"));
  await waitFor(() => { if (document.querySelector('[data-testid="unit-analysis-table"]')) throw new Error("table still shown"); });
  check("Clear all empties the tab and the map outline", adapter.marked.length === 0 && /No units selected/.test(document.body.textContent ?? ""));
  fireEvent.click(screen.getAllByTestId("module-gis")[0]);
  fireEvent.click(screen.getByTestId("select-units"));
  act(() => adapter.click([-81.0860, 40.5728]));
  await waitFor(() => screen.getByTestId("feature-panel"));
  check("with Select units off, a click identifies features again", adapter.popup !== null && adapter.marked.length === 0);
  fireEvent.click(screen.getByTestId("clear-selection"));

  // Frio Leases: its own toggle; the drawer labels every source field; the panel downloads the whole schedule.
  let saved: { filename: string; data: Blob } | null = null;
  (globalThis as any).claude = { use: (cap: string) => (cap === "downloads" ? { save: async (req: any) => { saved = req; return { status: "ok" }; } } : null) };
  check("the Frio layers sit in a collapsed Frio section", !!screen.getByTestId("layer-group-Frio") && document.querySelector('[data-testid="layer-toggle-opt.frio_leases"]') === null && screen.getByTestId("layer-group-toggle-Frio").getAttribute("aria-expanded") === "false");
  fireEvent.click(screen.getByTestId("layer-group-toggle-Frio"));
  const frioOrder = [...screen.getByTestId("layer-group-Frio").querySelectorAll("[data-layer]")].map((e) => e.getAttribute("data-layer")).join(",");
  check("opening Frio lists wells, leases and units (drawn top to bottom), and nothing else", frioOrder === "opt.frio_wells,opt.frio_leases,opt.frio_units", frioOrder);
  check("the Frio layers are not also listed loose under Layer library", screen.getAllByTestId("layer-toggle-opt.frio_leases").length === 1);
  fireEvent.click(screen.getByTestId("layer-toggle-opt.frio_leases"));
  await waitFor(() => { if (store.get("opt.frio_leases").state !== "ready") throw new Error("frio not loaded"); });
  const frioData = store.data("opt.frio_leases")!;
  act(() => adapter.click(labelAnchor(frioData.byId.get("1-1")!.geometry)!));
  await waitFor(() => { if (!/^Frio lease /.test(screen.getByTestId("selection-title").textContent ?? "")) throw new Error("no frio selection"); });
  check("clicking a Frio tract identifies it first, titled by lease and tract", /^Frio lease \d+ \(tract \d+-\d+\)$/.test(screen.getByTestId("selection-title").textContent ?? ""), screen.getByTestId("selection-title").textContent ?? "");
  const wiRow = screen.getByTestId("feature-panel").querySelector('[data-attr="OGL_WI"] th');
  check("the drawer shows each field by name and raw key (Lease working interest / OGL_WI), all 61 of them, UNIT_SPLIT among them", wiRow?.textContent === "Lease working interestOGL_WI" && screen.getByTestId("feature-panel").querySelectorAll("[data-attr]").length === 61 && !!screen.getByTestId("feature-panel").querySelector("[data-attr=\"UNIT_SPLIT\"]"), wiRow?.textContent ?? "");
  const dlBtn = await waitFor(() => { const b = screen.getByTestId("layer-download-opt.frio_leases") as HTMLButtonElement; if (b.disabled) throw new Error("downloads not resolved"); return b; });
  fireEvent.click(dlBtn);
  await waitFor(() => { if (!saved) throw new Error("not saved"); });
  const csvText = await (saved as any).data.text();
  const header = csvText.split("\r\n")[0].split(",");
  const csvRows = csvText.split(/\r\n(?=(?:[^"]*"[^"]*")*[^"]*$)/).filter((l: string) => l.length > 0);
  check("Download attributes saves Frio_Lease_Schedule.csv: 61 columns, UNIT_SPLIT last, a header and 1,174 records", (saved as any).filename === "Frio_Lease_Schedule.csv" && header.length === 61 && header[60] === "UNIT_SPLIT" && header[0] === "FRIO_ID" && csvRows.length === 1175, `${header.length} cols, ${csvRows.length} lines`);
  const frioTotals = () => Object.fromEntries([...screen.getByTestId("totals-opt.frio_leases").querySelectorAll("dd")].map((d) => [d.getAttribute("data-total"), d.textContent]));
  check("lease totals for the whole schedule: 7,520.74 net acres", frioTotals().NET_AC === "7,520.74" && frioTotals().NRI_NET_AC === "6,016.60", JSON.stringify(frioTotals()));
  // The lease-to-unit crosswalk workbook: loads Frio Units on click (it is not on yet) and saves an .xlsx.
  const sheetRows = async (blob: Blob, n: number) => { const f = unzipStore(new Uint8Array(await blob.arrayBuffer())); return (new TextDecoder().decode(f[`xl/worksheets/sheet${n}.xml`]).match(/<row /g) ?? []).length; };
  check("Frio Units is not loaded before the crosswalk is asked for", store.get("opt.frio_units").state === "idle", store.get("opt.frio_units").state);
  check("with no Frio unit tagged there is no tagged-units-only crosswalk button", screen.queryByTestId("layer-workbook-subset-opt.frio_leases") === null);
  saved = null; fireEvent.click(screen.getByTestId("layer-workbook-opt.frio_leases"));
  await waitFor(() => { if (!saved) throw new Error("not saved"); }, { timeout: 8000 });
  const wbBlob = (saved as any).data as Blob;
  await waitFor(() => { if (screen.getByTestId("layer-workbook-msg-opt.frio_leases").textContent !== " Saved.") throw new Error("no message"); });
  check("Download lease-to-unit crosswalk saves Frio_Lease_to_Unit_Crosswalk.xlsx as a spreadsheet, having loaded Frio Units, with 1,797 tract rows and 184 units + outside + total",
    (saved as any).filename === "Frio_Lease_to_Unit_Crosswalk.xlsx" && wbBlob.type === XLSX_MIME && store.get("opt.frio_units").state === "ready" && (await sheetRows(wbBlob, 4)) === 1798 && (await sheetRows(wbBlob, 2)) === 187
    && screen.getByTestId("layer-workbook-msg-opt.frio_leases").textContent === " Saved.", `${(saved as any).filename} ${store.get("opt.frio_units").state} ${await sheetRows(wbBlob, 4)} ${await sheetRows(wbBlob, 2)}`);

  // Filters: primary-term leases only, then only those in upside units.
  const longName = screen.getByTestId("filter-name-opt.frio_leases-unit_payment");
  check("each filter's full name sits on its own line, outside the button, so it is never cut off", longName.textContent === "Payment owed at unitization" && !longName.closest("button") && screen.getByTestId("filter-toggle-opt.frio_leases-unit_payment").textContent === "All▾", screen.getByTestId("filter-toggle-opt.frio_leases-unit_payment").textContent ?? "");
  fireEvent.click(screen.getByTestId("filter-toggle-opt.frio_leases-status"));
  const prmOpt = screen.getByTestId("filter-option-opt.frio_leases-status-PRM Term");
  check("the status filter lists the filed codes by name with counts", prmOpt.closest("label")?.textContent === "Primary term807" && !!screen.getByTestId("filter-option-opt.frio_leases-status-blank"), prmOpt.closest("label")?.textContent ?? "");
  fireEvent.click(prmOpt);
  check("the button shows the choice and its tooltip the full name and choice", screen.getByTestId("filter-toggle-opt.frio_leases-status").getAttribute("title") === "Lease status: Primary term" && /^Primary term/.test(screen.getByTestId("filter-toggle-opt.frio_leases-status").textContent ?? ""));
  await waitFor(() => { if (adapter.layers.get("opt.frio_leases")?.featureCount !== 807) throw new Error("not filtered"); });
  check("ticking Primary term draws the 807 primary-term tracts, and the row says so", adapter.layers.get("opt.frio_leases")!.featureCount === 807 && /807 of 1,174/.test(document.querySelector('[data-layer="opt.frio_leases"] .gis-layer-meta')?.textContent ?? ""));
  check("totals follow the filter: 5,108.27 net acres, $19,254,370 of extension payments", frioTotals().NET_AC === "5,108.27" && frioTotals().EXT_PMT === "$19,254,370", JSON.stringify(frioTotals()));
  fireEvent.click(screen.getByTestId("filter-toggle-opt.frio_leases-unit_type"));
  const upsideOpt = screen.getByTestId("filter-option-opt.frio_leases-unit_type-ASSUMED");
  const upsideCount = Number(upsideOpt.closest("label")?.querySelector(".gis-filter-count")?.textContent);
  check("option counts are faceted: upside counts only primary-term tracts now", upsideCount > 0 && upsideCount < 911, String(upsideCount));
  fireEvent.click(upsideOpt);
  await waitFor(() => { if (adapter.layers.get("opt.frio_leases")?.featureCount !== upsideCount) throw new Error("not filtered"); });
  check("two filters combine: primary-term tracts in upside units only", adapter.layers.get("opt.frio_leases")!.collection.features.every((f) => f.properties!.LEASE_STAT === "PRM Term" && f.properties!.UNIT_TYPE === "ASSUMED"));
  saved = null; fireEvent.click(screen.getByTestId("layer-workbook-opt.frio_leases"));
  await waitFor(() => { if (!saved) throw new Error("not saved"); }, { timeout: 8000 });
  check("the crosswalk ignores the filters: still every tract", (await sheetRows((saved as any).data, 4)) === 1798);
  saved = null; fireEvent.click(screen.getByTestId("layer-download-opt.frio_leases"));
  await waitFor(() => { if (!saved) throw new Error("not saved"); });
  const filteredCsv = (await (saved as any).data.text()).split(/\r\n(?=(?:[^"]*"[^"]*")*[^"]*$)/).filter((l: string) => l.length > 0);
  check("the download follows the filters", filteredCsv.length === upsideCount + 1, `${filteredCsv.length - 1} records`);
  fireEvent.click(screen.getByTestId("filters-clear-opt.frio_leases"));
  await waitFor(() => { if (adapter.layers.get("opt.frio_leases")?.featureCount !== 1174) throw new Error("not cleared"); });
  check("clear filters brings back all 1,174 tracts", frioTotals().NET_AC === "7,520.74");
  delete (globalThis as any).claude;

  // Frio Units and Wells: a well picked by clicking on its lateral, its unit beneath it.
  fireEvent.click(screen.getByTestId("layer-toggle-opt.frio_units"));
  fireEvent.click(screen.getByTestId("layer-toggle-opt.frio_wells"));
  await waitFor(() => { if (store.get("opt.frio_units").state !== "ready" || store.get("opt.frio_wells").state !== "ready") throw new Error("frio units/wells not loaded"); });
  const unitTotals = Object.fromEntries([...screen.getByTestId("totals-opt.frio_units").querySelectorAll("dd")].map((d) => [d.getAttribute("data-total"), d.textContent]));
  check("unit totals: 7,475.13 Point Pleasant net acres, 572 wells and locations", unitTotals.NA_ppls === "7,475.13" && unitTotals.WELLS === "572", JSON.stringify(unitTotals));
  const well = store.data("opt.frio_wells")!.collection.features.find((f) => f.properties!.WellName === "BISHOP TML 4A")!;
  const wc = (well.geometry as any).coordinates as number[][];
  const onWell: Position = [(wc[0][0] + wc[1][0]) / 2, (wc[0][1] + wc[1][1]) / 2];
  act(() => adapter.click(onWell));
  await waitFor(() => screen.getByTestId("feature-panel"));
  check("with no zoom known, a click on a lateral does not pick it", screen.getByTestId("selection-title").textContent !== "BISHOP TML 4A");
  adapter.view = { center: onWell, zoom: 15 };
  act(() => adapter.click(onWell));
  await waitFor(() => { if (screen.getByTestId("selection-title").textContent !== "BISHOP TML 4A") throw new Error("well not picked"); });
  check("at zoom 15 a click on the lateral picks the well, with its unit beneath", /BISHOP TML A UNIT/.test(adapter.popup ?? "") && /Producing \(PDP\)/.test(adapter.popup ?? ""), (adapter.popup ?? "").slice(0, 300));
  fireEvent.click(screen.getByTestId("filter-toggle-opt.frio_wells-category"));
  fireEvent.click(screen.getByTestId("filter-option-opt.frio_wells-category-5LOC"));
  await waitFor(() => { if (adapter.layers.get("opt.frio_wells")?.featureCount !== 449) throw new Error("wells not filtered"); });
  check("well filter: upside locations only draws 449 laterals and drops the selected PDP well", adapter.layers.get("opt.frio_wells")!.featureCount === 449 && document.querySelector('[data-testid="feature-panel"]') === null);
  fireEvent.click(screen.getByTestId("filters-clear-opt.frio_wells"));
  adapter.view = null;
  for (const id of ["opt.frio_leases", "opt.frio_units", "opt.frio_wells"]) fireEvent.click(screen.getByTestId(`layer-toggle-${id}`));
  if (document.querySelector('[data-testid="clear-selection"]')) fireEvent.click(screen.getByTestId("clear-selection"));

  // Hidden/visible round trip keeps the map alive and relayouts it.
  fireEvent.click(screen.getAllByTestId("module-deal")[0]);
  const n = adapter.calls.filter((c) => c === "invalidateSize").length;
  fireEvent.click(screen.getAllByTestId("module-gis")[0]);
  check("returning to GIS keeps the mounted map and calls invalidateSize", adapter.mounted && adapter.calls.filter((c) => c === "invalidateSize").length > n);

  // Filters persist with the other GIS preferences; a filter the registry no longer declares is dropped on load.
  let st = initialGisState(LAYER_REGISTRY);
  st = gisReducer(st, { type: "TOGGLE_FILTER", id: "opt.frio_leases", filter: "status", value: "PRM Term" });
  st = gisReducer(st, { type: "TOGGLE_FILTER", id: "opt.frio_wells", filter: "category", value: "5LOC" });
  saveGisState(st);
  const raw = JSON.parse(globalThis.localStorage.getItem(GIS_STORAGE_KEY)!);
  raw.filters["opt.frio_leases"].retired = ["x"]; raw.filters["opt.gone"] = { status: ["HBP"] };
  globalThis.localStorage.setItem(GIS_STORAGE_KEY, JSON.stringify(raw));
  const back = loadGisState(LAYER_REGISTRY);
  check("filters survive a reload; unknown layers and filters are dropped", JSON.stringify(back.filters) === JSON.stringify({ "opt.frio_leases": { status: ["PRM Term"] }, "opt.frio_wells": { category: ["5LOC"] } }), JSON.stringify(back.filters));
  check("toggling an option twice unticks it; clearing a layer drops its filters", gisReducer(gisReducer(st, { type: "TOGGLE_FILTER", id: "opt.frio_wells", filter: "category", value: "5LOC" }), { type: "CLEAR_FILTERS", id: "opt.frio_leases" }).filters["opt.frio_wells"].category.length === 0 && gisReducer(st, { type: "CLEAR_FILTERS", id: "opt.frio_leases" }).filters["opt.frio_leases"] === undefined);
  globalThis.localStorage.removeItem(GIS_STORAGE_KEY);

  console.log(failures ? `\n${failures} GIS UI check(s) FAILED` : "\nGIS UI: all checks passed");
  process.exit(failures ? 1 : 0);
}
main().catch((e) => { console.error(e); process.exit(1); });
