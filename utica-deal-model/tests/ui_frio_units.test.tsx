/**
 * Frio units tagged into the Deal Model. A Frio unit clicked on the map in tag
 * mode becomes a slot made from TenOaks' figures; its status (Standard, Risked,
 * No value) sets the wells that slot drills. Covers the figures read from the
 * real Frio layers, the reducer (tag, untag, status, risked factor, include
 * flags across renumbering), engine runs at each status, the draft and archive
 * round trips, and the whole flow through the shell with a fake map adapter.
 */
import "global-jsdom/register";
import * as fs from "node:fs"; import * as path from "node:path";
import React from "react";
import { render, screen, fireEvent, waitFor, act } from "@testing-library/react";
import { AppShell } from "../ui/shell/AppShell";
import { App } from "../ui/App";
import { fmtNumber } from "../ui/format/format";
import { initialState, defaultSlot } from "../ui/state/defaults";
import { reducer } from "../ui/state/reducer";
import { inputSignature } from "../ui/state/signature";
import { saveDraft, loadDraft } from "../ui/state/draft";
import { prepareRun } from "../ui/adapters/prepareRun";
import { tcAreaCurveStats } from "../ui/adapters/tcAreaCurves";
import { frioRows, frioSummary, isUntouchedDefaultSlot } from "../ui/adapters/frioUnits";
import { makeArchivedDeal, frioFromArchive } from "../ui/adapters/archive";
import { frioUnitsCsv } from "../ui/format/csv";
import { runDeal, runStandaloneSlots, loadTypeCurveLibrary } from "../engine/index";
import { LAYER_REGISTRY, LayerStore, getLayer, indexCollection, labelAnchor, setTcCurveStats, frioUnitInfo, type FrioUnitInfo, type FeatureCollection, type MapAdapter, type MapAdapterEvents, type LayerDefinition, type LayerData, type Selection, type Bbox, type Position } from "../gis/index";
import manifest from "../gis-data/manifest.json";
import liveJson from "../data/type_curve_library.json";
import { deck } from "./adapters";

const root = path.join(path.dirname(new URL(import.meta.url).pathname), "..");
let failures = 0;
const check = (name: string, ok: boolean, detail = "") => { console.log(`  ${ok ? "PASS" : "FAIL"}  ${name}${detail ? "  (" + detail + ")" : ""}`); if (!ok) failures++; };
const near = (a: number, b: number, tol = 1e-9) => Math.abs(a - b) <= tol * Math.max(1, Math.abs(b));

// The live library the app ships, so Type Curve Areas name the curves the published model runs.
const live = loadTypeCurveLibrary(liveJson as any);
const data = { typeCurves: live, priceDeck: deck };
setTcCurveStats(tcAreaCurveStats(live));
const load = (id: string, key: string) => indexCollection(getLayer(id), JSON.parse(fs.readFileSync(path.join(root, (manifest as any).layers[key].file), "utf8")) as FeatureCollection);
const units = load("opt.frio_units", "frio_units"), wells = load("opt.frio_wells", "frio_wells"), areas = load("opt.tc_areas", "tc_areas");
const props = (id: string) => units.byId.get(id)!.properties as Record<string, any>;
const info = (id: string) => frioUnitInfo(id, units, wells, areas)!;

async function main() {
  console.log("\nFrio units in the Deal Model");

  // ---- figures read from the Frio layers ----
  const all = [...units.byId.keys()].map(info);
  check("every Frio unit reads", all.length === 184 && all.every(Boolean));
  const wiOff = all.filter((u) => !near(u.netAcres / u.grossAcres, u.wi, 1e-7));
  check("net acres over gross acres is TenOaks' pooled WI on every unit, so the slot's WI at 100% unitized is theirs", wiOff.length === 0, wiOff.slice(0, 3).map((u) => u.id).join(", ") || "184 of 184");
  check("net acres are TenOaks' Point Pleasant net acres; lease NRI is unit NRI over WI", all.every((u) => u.netAcres === props(u.id).NA_ppls && near(u.leaseNri!, props(u.id).NRI_ppls / props(u.id).WI_ppls)));
  check("wells to drill are every well and location but the producing ones", all.every((u) => u.wellsToDrill === props(u.id).WELLS - props(u.id).WELLS_PDP) && all.reduce((n, u) => n + u.wellsToDrill, 0) === 572 - 71, String(all.reduce((n, u) => n + u.wellsToDrill, 0)));
  const pdpOnly = all.filter((u) => u.wells > 0 && u.wellsToDrill === 0);
  check("the 23 all-producing units have no wells to drill", pdpOnly.length === 23, String(pdpOnly.length));

  // Lateral, recomputed here from the wells file independently of frioUnitInfo.
  const latOf = (id: string) => {
    const own = wells.collection.features.map((f) => f.properties as Record<string, any>).filter((p) => p.UnitID === id);
    const und = own.filter((p) => p.Rescat !== "1PDP"); const use = und.length ? und : own;
    return use.reduce((a, p) => a + p["LatLength (ft)"], 0) / use.length;
  };
  const latOff = all.filter((u) => u.avgLateralFt !== null && !near(u.avgLateralFt, latOf(u.id)));
  check("lateral is the average of the unit's undeveloped TenOaks laterals (its producing ones where it has no others)", latOff.length === 0 && all.filter((u) => u.avgLateralFt !== null).length === 183, `${latOff.length} off`);
  const o14197 = info("O14197");
  check("O14197: three upside locations of 20,920 ft average, in TC 24 (24_south_oil)",
    o14197.wellsToDrill === 3 && Math.round(o14197.avgLateralFt!) === 20920 && o14197.tcNumber === 24 && o14197.tcName === "24_south_oil", JSON.stringify({ w: o14197.wellsToDrill, ll: o14197.avgLateralFt, tc: o14197.tcName }));
  const withCurve = all.filter((u) => u.tcName);
  check("56 units sit in a Type Curve Area and carry its library curve; the other 128 have none rather than a guess", withCurve.length === 56 && all.filter((u) => u.tcNumber === null && u.tcName === null).length === 128, `${withCurve.length} with`);
  check("with no Type Curve Areas loaded the curve is null, not borrowed", frioUnitInfo("O14197", units, wells, null)!.tcName === null && frioUnitInfo("O14197", units, null, null)!.avgLateralFt === null);
  check("an id the layer does not have reads as null", frioUnitInfo("NO SUCH UNIT", units, wells, areas) === null);

  // ---- tagging into the model ----
  const noTc = all.find((u) => !u.tcName && u.wellsToDrill > 0)!;
  const pdp = pdpOnly[0];
  let s = initialState(deck);
  check("a new model starts with two untouched default slots", s.inputs.slots.length === 2 && s.inputs.slots.every(isUntouchedDefaultSlot));
  s = reducer(s, { type: "FRIO_TOGGLE", unit: o14197 });
  const s1 = s.inputs.slots[0];
  check("the first tag replaces the untouched default slots with the unit's slot", s.inputs.slots.length === 1 && s1.frioUnitId === "O14197" && s1.slotName === "O14197" && s1.frioStatus === "standard");
  check("the slot is made from the unit: gross acres, net acres at 100% unitized, lease NRI, wells to drill, lateral, area curve",
    s1.unitAcres === 1553.32 && s1.netAcres === props("O14197").NA_ppls && s1.pctUnitized === 1 && !s1.useCalcUnitAcres && near(s1.netRevenueInterest, o14197.leaseNri!) && s1.grossWells === 3 && s1.lateralLength === 20920 && s1.tcName === "24_south_oil");
  const d = defaultSlot(1, s1.drillingSpudMonth);
  check("every other slot input starts at the slot defaults", s1.bidPerAcre === d.bidPerAcre && s1.dcCosts === d.dcCosts && s1.tcRisk === 1 && s1.flowbackDelay === d.flowbackDelay && s1.oilDiff === d.oilDiff);
  check("the unit's figures are kept with the deal", s.ui.frio.units.O14197?.netAcres === o14197.netAcres);

  let edited = reducer(initialState(deck), { type: "SET_SLOT", slotId: 2, patch: { tcName: "9_core_oil_n" } });
  edited = reducer(edited, { type: "FRIO_TOGGLE", unit: o14197 });
  check("a slot someone has edited is kept; only untouched defaults go", edited.inputs.slots.map((x) => x.slotName ?? x.tcName).join() === "9_core_oil_n,O14197" && edited.inputs.slots.map((x) => x.slotId).join() === "1,2");

  s = reducer(s, { type: "FRIO_TOGGLE", unit: noTc });
  s = reducer(s, { type: "FRIO_TOGGLE", unit: pdp });
  check("further tags append in order", s.inputs.slots.map((x) => x.frioUnitId).join() === ["O14197", noTc.id, pdp.id].join() && s.inputs.slots[1].tcName === "" && s.inputs.slots[2].grossWells === 0);
  const runErr = prepareRun(s.inputs, s.ui).errors.join(" ");
  check("a unit outside every area runs only once it has a type curve", /Select a type curve for slot\(s\): 2\./.test(runErr), runErr);

  // Status: the slot's gross wells only.
  const before = s.inputs.slots[0];
  s = reducer(s, { type: "FRIO_SET_STATUS", unitId: "O14197", status: "risked" });
  check("Risked drills the wells to drill x the risked factor (50% by default)", s.inputs.slots[0].grossWells === 1.5 && s.inputs.slots[0].frioStatus === "risked" && s.ui.frio.riskedFactor === 0.5);
  const changed = Object.keys(before).filter((k) => (before as any)[k] !== (s.inputs.slots[0] as any)[k]).sort().join();
  check("a status change rewrites gross wells and the status, nothing else", changed === "frioStatus,grossWells", changed);
  s = reducer(s, { type: "FRIO_SET_RISKED_FACTOR", factor: 0.25 });
  check("changing the factor moves every Risked unit's wells and only those", s.inputs.slots[0].grossWells === 0.75 && s.inputs.slots[1].grossWells === noTc.wellsToDrill);
  s = reducer(s, { type: "FRIO_SET_STATUS", unitId: noTc.id, status: "no_value" });
  check("No value drills nothing and the slot stays included", s.inputs.slots[1].grossWells === 0 && s.ui.includeSlot[2] !== false);
  s = reducer(s, { type: "FRIO_SET_STATUS", unitId: noTc.id, status: "standard" });
  check("back to Standard restores every well to drill", s.inputs.slots[1].grossWells === noTc.wellsToDrill);
  s = reducer(s, { type: "FRIO_SET_RISKED_FACTOR", factor: 0.5 });

  // Signature: status labels alone never mark results stale; the wells they write do.
  const sig = inputSignature(s.inputs, s.ui.includeSlot);
  const relabeled = reducer(s, { type: "SET_SLOT", slotId: 1, patch: { frioStatus: "standard", frioUnitId: "X" } });
  check("the Frio link and status are labels: changing them alone keeps results current", inputSignature(relabeled.inputs, relabeled.ui.includeSlot) === sig);
  check("a status change that moves the wells marks results stale", inputSignature(reducer(s, { type: "FRIO_SET_STATUS", unitId: "O14197", status: "standard" }).inputs, s.ui.includeSlot) !== sig);

  // Untagging renumbers and carries include flags with their slots.
  let u = reducer(s, { type: "SET_SLOT", slotId: 2, patch: { tcName: "9_core_oil_n" } });
  u = reducer(u, { type: "SET_INCLUDE", slotId: 3, include: false });
  u = reducer(u, { type: "FRIO_TOGGLE", unit: o14197 });
  check("tagging a tagged unit again untags it and removes its slot", u.inputs.slots.map((x) => x.frioUnitId).join() === [noTc.id, pdp.id].join() && u.ui.frio.units.O14197 === undefined);
  check("the excluded slot is still excluded under its new number", u.ui.includeSlot[2] === false && u.ui.includeSlot[1] !== false, JSON.stringify(u.ui.includeSlot));
  const cleared = reducer(u, { type: "FRIO_CLEAR" });
  check("Remove all leaves one default slot and no Frio units", cleared.inputs.slots.length === 1 && isUntouchedDefaultSlot(cleared.inputs.slots[0]) && Object.keys(cleared.ui.frio.units).length === 0);

  // ---- engine runs at each status ----
  let m = reducer(s, { type: "SET_SLOT", slotId: 2, patch: { tcName: "9_core_oil_n" } });
  m = reducer(m, { type: "FRIO_SET_STATUS", unitId: "O14197", status: "standard" });
  const run = (st: typeof m) => { const p = prepareRun(st.inputs, st.ui); if (p.errors.length) throw new Error(p.errors.join(" ")); return { base: runDeal(p.slots, p.deal, data), alone: runStandaloneSlots(p.slots, p.deal, data) }; };
  const std = run(m);
  check("a deal of tagged units runs, the all-producing unit included", std.base.irr !== null && Number.isFinite(std.base.moic!), `IRR ${std.base.irr?.toFixed(4)}`);
  const risked = run(reducer(m, { type: "FRIO_SET_STATUS", unitId: noTc.id, status: "risked" }));
  const none = run(reducer(m, { type: "FRIO_SET_STATUS", unitId: noTc.id, status: "no_value" }));
  check("Risked lowers the deal's MOIC and No value lowers it further", risked.base.moic! < std.base.moic! && none.base.moic! < risked.base.moic!, `${std.base.moic?.toFixed(3)} > ${risked.base.moic?.toFixed(3)} > ${none.base.moic?.toFixed(3)}`);
  // Counterfactual: a No value unit still costs its acres. Dropping its slot entirely must raise the MOIC.
  const dropped = run(reducer(reducer(m, { type: "FRIO_SET_STATUS", unitId: noTc.id, status: "no_value" }), { type: "SET_INCLUDE", slotId: 2, include: false }));
  check("a No value unit's acres stay in the deal at their bid (excluding the slot instead would raise the MOIC)", dropped.base.moic! > none.base.moic!, `${none.base.moic?.toFixed(3)} with, ${dropped.base.moic?.toFixed(3)} without`);
  check("a No value unit run alone has no return", none.alone[2] !== undefined && (none.alone[2] === null || none.alone[2]!.irr === null));

  // ---- the tab's rows, summary and CSV ----
  const rows = frioRows(s.inputs.slots, s.ui.frio);
  const sum = frioSummary(rows);
  check("one row per tagged unit, in slot order, with the slot's WI", rows.map((r) => r.slot.slotId).join() === "1,2,3" && near(rows[0].wi, o14197.wi, 1e-7));
  check("the summary lists every status and totals the slots", sum.byStatus.map((b) => `${b.status}:${b.units}`).join() === "standard:2,risked:1,no_value:0" && near(sum.total.netAcres, o14197.netAcres + noTc.netAcres + pdp.netAcres) && sum.total.wellsModeled === 1.5 + noTc.wellsToDrill);
  const off = frioSummary(rows, { 2: false });
  check("a unit whose Include box is off leaves the run totals and is totalled on its own",
    off.total.units === 2 && near(off.total.netAcres, o14197.netAcres + pdp.netAcres) && off.excluded.units === 1 && near(off.excluded.netAcres, noTc.netAcres)
    && near(off.total.netAcres + off.excluded.netAcres, sum.total.netAcres) && off.byStatus.map((b) => `${b.status}:${b.units}`).join() === "standard:1,risked:1,no_value:0" && sum.excluded.units === 0,
    `${off.total.netAcres.toFixed(4)} in the run + ${off.excluded.netAcres.toFixed(4)} out`);
  const offRun = prepareRun(s.inputs, { includeSlot: { 2: false } });
  check("and the run's slots have the same net acres as the summary", near(offRun.slots.reduce((t, x) => t + x.netAcres, 0), off.total.netAcres));
  const view = render(<App data={data} initial={{ ...s, ui: { ...s.ui, tab: "frio" as const, includeSlot: { 2: false } } }} restoreDraft={false} />);
  await waitFor(() => screen.getByTestId("frio-summary-excluded"));
  const cells = (id: string) => [...screen.getByTestId(id).querySelectorAll("td")].map((td) => td.textContent);
  check("the tab shows the run's totals and a Not included line, and marks the unit's row",
    cells("frio-summary-total")[0] === "Units in the run" && cells("frio-summary-total")[3] === fmtNumber(off.total.netAcres, 2) && cells("frio-summary-excluded")[3] === fmtNumber(off.excluded.netAcres, 2)
    && document.querySelector(`[data-frio-unit='${noTc.id}']`)?.className === "excluded" && !!document.querySelector(`[data-frio-excluded='${noTc.id}']`) && !document.querySelector("[data-frio-excluded='O14197']"),
    `${cells("frio-summary-total").join("|")} / ${cells("frio-summary-excluded").join("|")}`);
  view.unmount();
  const csv = frioUnitsCsv(rows).split("\n");
  check("the CSV has a header and one line per unit with its status", csv.length === 5 && csv[0].startsWith("Slot,Unit ID,Unit Type") && /,Risked,/.test(csv[1]) && csv[1].startsWith("1,O14197,ASSUMED,EOG"), csv[1]);

  // ---- persistence ----
  saveDraft(s);
  const draft = loadDraft();
  check("the working draft keeps the Frio setup and the slots' links and statuses", draft?.ui.frio?.units.O14197?.id === "O14197" && draft?.ui.frio?.riskedFactor === 0.5 && draft?.inputs.slots[0].frioStatus === "risked");
  const deal = makeArchivedDeal("Frio test", s.inputs, s.ui);
  check("an archived deal keeps the Frio setup", frioFromArchive(deal).units[noTc.id]?.wellsToDrill === noTc.wellsToDrill && deal.inputs.slots[0].frioUnitId === "O14197");
  const old = makeArchivedDeal("Old deal", s.inputs, { includeSlot: {}, chartWindow: "10Y" });
  check("a deal archived before Frio tagging loads with no Frio units and the default factor", Object.keys(frioFromArchive(old).units).length === 0 && frioFromArchive(old).riskedFactor === 0.5);

  // ---- the whole flow through the shell ----
  await shellFlow(o14197, noTc);

  if (failures) { console.error(`\n${failures} Frio unit check(s) failed`); process.exit(1); }
  console.log("  Frio units: all checks passed");
}

/** Serves /_blob/<key> from the tracked files, as tests/gis_ui.test.tsx does. */
const testManifest = { layers: Object.fromEntries(Object.entries((manifest as any).layers).map(([k, v]: [string, any]) => [k, { ...v, asset: { id: k, url: `/_blob/${k}` } }])) };
const fetchImpl = async (url: string) => { const key = url.replace("/_blob/", ""); return { ok: true, status: 200, text: async () => fs.readFileSync(path.join(root, testManifest.layers[key].file), "utf8") }; };

class FakeAdapter implements MapAdapter {
  layers = new Map<string, LayerData | null>(); popup: string | null = null; events!: MapAdapterEvents; mounted = false; marked: string[] = [];
  async mount(_c: HTMLElement, opts: { events: MapAdapterEvents }) { this.events = opts.events; this.mounted = true; setTimeout(() => opts.events.onReady(), 0); }
  destroy() { this.mounted = false; } invalidateSize() {}
  setLayer(def: LayerDefinition, d: LayerData | null) { this.layers.set(def.id, d); }
  setLabels() {} setHighlight(_d: LayerDefinition | null, _x: LayerData | null, _s: Selection | null) {}
  setMarked(features: readonly { properties?: Record<string, unknown> | null }[]) { this.marked = features.map((f) => String(f.properties?.UnitID ?? f.properties?.UNIT_ID)); }
  tinted: Record<string, string[]> = {};
  setTinted(groups: readonly { tone: string; features: readonly { properties?: Record<string, unknown> | null }[] }[]) { this.tinted = Object.fromEntries(groups.map((g) => [g.tone, g.features.map((f) => String(f.properties?.UnitID))])); }
  fitBbox(_b: Bbox) {} getView() { return null; }
  openPopup(_p: Position, html: string) { this.popup = html; } closePopup() { this.popup = null; } refreshTheme() {}
  click(p: Position) { this.events.onClick(p); }
}

async function shellFlow(o14197: FrioUnitInfo, noTc: FrioUnitInfo) {
  const adapter = new FakeAdapter();
  const store = new LayerStore(LAYER_REGISTRY, testManifest as any, fetchImpl);
  render(<AppShell data={data} initial={initialState(deck)} restoreDraft={false} initialModule="gis" gis={{ adapterFactory: () => adapter, store, restorePrefs: false }} />);
  await waitFor(() => { if (!adapter.mounted) throw new Error("map not mounted"); });
  const count = () => screen.queryByTestId("frio-tag-count")?.textContent ?? "";
  const anchor = (id: string) => labelAnchor(units.byId.get(id)!.geometry)!;
  // The toolbar count changes when React commits the DOM; the map outline follows in an effect a moment later.
  // Wait for both to show n units before checking which units are outlined, or a slow run reads a stale outline.
  const settled = (n: number, text: RegExp) => waitFor(() => { if (!text.test(count()) || adapter.marked.length !== n) throw new Error(`${count()} | ${adapter.marked.join()}`); });

  fireEvent.click(screen.getByTestId("tag-frio"));
  await waitFor(() => { if (["opt.frio_units", "opt.frio_wells", "opt.tc_areas"].some((id) => store.get(id).state !== "ready")) throw new Error("loading"); }, { timeout: 8000 });
  check("Tag Frio units shows the Frio units and loads the wells and Type Curve Areas without drawing them",
    adapter.layers.get("opt.frio_units") != null && adapter.layers.get("opt.frio_wells") == null && adapter.layers.get("opt.tc_areas") == null && /Click Frio units/.test(count()));
  act(() => adapter.click(anchor("O14197")));
  await settled(1, /1 Frio unit in the model/);
  check("a click tags the unit into the model and outlines it, with no popup", adapter.marked.join() === "O14197" && adapter.popup === null, adapter.marked.join());
  act(() => adapter.click(anchor(noTc.id)));
  await settled(2, /2 Frio units/);
  act(() => adapter.click(anchor("O14197")));
  await settled(1, /1 Frio unit in/);
  check("clicking a tagged unit again untags it", adapter.marked.join() === noTc.id, adapter.marked.join());
  act(() => adapter.click(anchor("O14197")));
  act(() => adapter.click([-84.5, 39.1]));
  await settled(2, /2 Frio units/);
  check("a click off every Frio unit changes nothing", adapter.marked.join() === `${noTc.id},O14197`, adapter.marked.join());

  fireEvent.click(screen.getByTestId("select-units"));
  check("Select units and Tag Frio units are one mode at a time", (screen.getByTestId("tag-frio") as HTMLInputElement).checked === false && (screen.getByTestId("select-units") as HTMLInputElement).checked === true);
  fireEvent.click(screen.getByTestId("select-units"));

  fireEvent.click(screen.getByTestId("open-frio-units"));
  await waitFor(() => screen.getByTestId("frio-table"));
  const row = (id: string) => document.querySelector(`[data-frio-unit="${id}"]`) as HTMLTableRowElement;
  check("Open Frio units shows the Frio Units tab with a row per tagged unit, in slot order",
    /Frio Units/.test(document.querySelector('.app[data-module="deal"] .topbar h1')?.textContent ?? "") && [...document.querySelectorAll("[data-frio-unit]")].map((e) => e.getAttribute("data-frio-unit")).join() === `${noTc.id},O14197`);
  check("the unit outside every area is flagged, and the area unit shows its curve", /1 unit without a type curve/.test(screen.getByTestId("frio-no-curve").textContent ?? "") && (row("O14197").querySelector("[data-frio-tc] select") as HTMLSelectElement).value === "24_south_oil");

  fireEvent.change(row("O14197").querySelector("[data-frio-status] select")!, { target: { value: "risked" } });
  await waitFor(() => { if (document.querySelector('[data-frio-wells="O14197"]')?.textContent !== "1.5") throw new Error("wells not updated"); });
  check("setting Risked shows 1.5 wells modeled and moves the unit in the summary", document.querySelector('[data-frio-summary="risked"] td:nth-child(2)')?.textContent === "1");
  const bulk = screen.getByTestId("frio-bulk-tc").closest(".row")!.querySelector("select")!;
  fireEvent.change(bulk, { target: { value: "9_core_oil_n" } });
  fireEvent.click(screen.getByTestId("frio-bulk-tc"));
  await waitFor(() => { if (screen.queryByTestId("frio-no-curve")) throw new Error("still flagged"); });
  check("setting the curve for units without one clears the flag", (row(noTc.id).querySelector("[data-frio-tc] select") as HTMLSelectElement).value === "9_core_oil_n");

  fireEvent.click(screen.getByTestId("run-model"));
  await waitFor(() => { if (!/IRR/.test(screen.getByTestId("topbar-irr").closest(".rail-status")?.textContent ?? "")) throw new Error("not run"); }, { timeout: 15000 });
  check("the model runs with the tagged units", /%/.test(screen.getByTestId("topbar-irr").textContent ?? ""), screen.getByTestId("topbar-irr").textContent ?? "");

  const nav = (label: string) => [...document.querySelectorAll('.app[data-module="deal"] .rail nav .tab')].find((b) => b.textContent === label) as HTMLElement;
  fireEvent.click(nav("Frio Units"));
  await waitFor(() => screen.getByTestId("frio-table"));
  fireEvent.click(row("O14197").querySelector("button.link")!);
  await waitFor(() => { if (row("O14197")) throw new Error("not removed"); });
  check("removing a unit on the tab also un-outlines it on the map", adapter.marked.join() === noTc.id, adapter.marked.join());
}

main().catch((e) => { console.error(e); process.exit(1); });
