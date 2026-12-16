/**
 * Frio risk colors. A Frio unit is colored green, yellow or red from the GIS
 * selection panel; the color is kept per unit in the page's db (or this
 * browser's storage) and drawn on the Frio units layer. In the Deal Model each
 * color has a TC risk factor, and a tagged unit's slot runs at its color's
 * factor through its ordinary tcRisk input. Covers the store over a fake db,
 * the local fallback, applying colors to slots, the reducer, an engine run at
 * each color, persistence, and the whole flow through the shell.
 */
import "global-jsdom/register";
import * as fs from "node:fs"; import * as path from "node:path";
import React from "react";
import { render, screen, fireEvent, waitFor, act } from "@testing-library/react";
import { AppShell } from "../ui/shell/AppShell";
import { App } from "../ui/App";
import { initialState } from "../ui/state/defaults";
import { reducer } from "../ui/state/reducer";
import { inputSignature } from "../ui/state/signature";
import { saveDraft, loadDraft } from "../ui/state/draft";
import { prepareRun } from "../ui/adapters/prepareRun";
import { tcAreaCurveStats } from "../ui/adapters/tcAreaCurves";
import { makeArchivedDeal, frioFromArchive } from "../ui/adapters/archive";
import { applyRiskColors, dbFrioRiskStore, localFrioRiskStore, FRIO_RISK_COLLECTION, FRIO_RISK_LOCAL_KEY, type FrioRiskStore, type RiskColorMap } from "../ui/adapters/frioRisk";
import type { AppState, FrioRiskColor } from "../ui/state/types";
import { runDeal, loadTypeCurveLibrary } from "../engine/index";
import { LAYER_REGISTRY, LayerStore, getLayer, indexCollection, labelAnchor, setTcCurveStats, frioUnitInfo, unzipStore, type FeatureCollection, type MapAdapter, type MapAdapterEvents, type LayerDefinition, type LayerData, type Selection, type Bbox, type Position, type TintGroup } from "../gis/index";
import manifest from "../gis-data/manifest.json";
import liveJson from "../data/type_curve_library.json";
import { deck } from "./adapters";

const root = path.join(path.dirname(new URL(import.meta.url).pathname), "..");
let failures = 0;
const check = (name: string, ok: boolean, detail = "") => { console.log(`  ${ok ? "PASS" : "FAIL"}  ${name}${detail ? "  (" + detail + ")" : ""}`); if (!ok) failures++; };

const live = loadTypeCurveLibrary(liveJson as any);
const data = { typeCurves: live, priceDeck: deck };
setTcCurveStats(tcAreaCurveStats(live));
const load = (id: string, key: string) => indexCollection(getLayer(id), JSON.parse(fs.readFileSync(path.join(root, (manifest as any).layers[key].file), "utf8")) as FeatureCollection);
const units = load("opt.frio_units", "frio_units"), wells = load("opt.frio_wells", "frio_wells"), areas = load("opt.tc_areas", "tc_areas");
const info = (id: string) => frioUnitInfo(id, units, wells, areas)!;

/** A db namespace with the calls the store makes: collection(path).doc(id).set/delete and collection(path).onSnapshot. */
function fakeDb() {
  const docs = new Map<string, Map<string, Record<string, unknown>>>();
  const subs = new Map<string, Set<(snap: any) => void>>();
  const snap = (p: string) => ({ docs: [...(docs.get(p) ?? new Map()).entries()].map(([id, body]) => ({ id, data: () => body })) });
  const emit = (p: string) => { for (const s of subs.get(p) ?? []) s(snap(p)); };
  const writes: string[] = [];
  return {
    docs, writes,
    collection(p: string) {
      return {
        doc(id: string) {
          return {
            async set(body: Record<string, unknown>) { writes.push(`set ${p}/${id}`); if (!docs.has(p)) docs.set(p, new Map()); docs.get(p)!.set(id, body); emit(p); },
            async delete() { writes.push(`delete ${p}/${id}`); docs.get(p)?.delete(id); emit(p); },
          };
        },
        onSnapshot(next: (s: any) => void) { if (!subs.has(p)) subs.set(p, new Set()); subs.get(p)!.add(next); next(snap(p)); return () => subs.get(p)!.delete(next); },
      };
    },
  };
}

function memStorage() { const m = new Map<string, string>(); return { m, getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => { m.set(k, v); } }; }

async function main() {
  console.log("\nFrio risk colors");

  // ---- the db store ----
  const db = fakeDb();
  const store = dbFrioRiskStore(db);
  let seen: RiskColorMap = {};
  const off = store.subscribe((c) => { seen = c; }, () => undefined);
  await store.set("COBALT CBR A UNIT", "red", new Date("2026-12-15T00:00:00Z"));
  await store.set("O14197", "green");
  check("a color is one document per unit, under a slug of its UnitID that keeps the UnitID in the body",
    db.docs.get(FRIO_RISK_COLLECTION)?.get("cobalt-cbr-a-unit")?.unitId === "COBALT CBR A UNIT" && db.docs.get(FRIO_RISK_COLLECTION)?.get("cobalt-cbr-a-unit")?.color === "red" && db.docs.get(FRIO_RISK_COLLECTION)?.get("cobalt-cbr-a-unit")?.updatedAt === "2026-12-15T00:00:00.000Z");
  check("subscribers see every unit's color by UnitID", JSON.stringify(seen) === JSON.stringify({ "COBALT CBR A UNIT": "red", O14197: "green" }), JSON.stringify(seen));
  const slugs = new Set([...units.byId.keys()].map((id) => id.trim().toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "")));
  check("no two Frio units share a document", slugs.size === units.byId.size && units.byId.size === 184, `${slugs.size} slugs for ${units.byId.size} units`);
  await store.set("O14197", "yellow");
  check("recoloring rewrites only that unit's document", seen.O14197 === "yellow" && db.writes.filter((w) => w.endsWith("/o14197")).length === 2 && db.docs.get(FRIO_RISK_COLLECTION)!.size === 2);
  await store.set("O14197", null);
  check("clearing a color deletes the unit's document", seen.O14197 === undefined && !db.docs.get(FRIO_RISK_COLLECTION)!.has("o14197") && db.writes.at(-1) === `delete ${FRIO_RISK_COLLECTION}/o14197`);
  db.docs.get(FRIO_RISK_COLLECTION)!.set("junk", { unitId: "X", color: "purple" });
  await store.set("O14102", "green");
  check("a document with an unknown color is ignored", seen.X === undefined && seen.O14102 === "green");
  off();

  // ---- the local fallback ----
  const mem = memStorage();
  const local = localFrioRiskStore(mem);
  let localSeen: RiskColorMap = {};
  local.subscribe((c) => { localSeen = c; }, () => undefined);
  await local.set("O14197", "red");
  check("without db, colors are kept in this browser and survive a reload", localSeen.O14197 === "red" && local.kind === "local" && JSON.parse(mem.m.get(FRIO_RISK_LOCAL_KEY)!).O14197 === "red");
  let reloaded: RiskColorMap = {};
  localFrioRiskStore(mem).subscribe((c) => { reloaded = c; }, () => undefined);
  check("a new page reads them back", reloaded.O14197 === "red");

  // ---- applying colors to slots ----
  const o14197 = info("O14197"), noTc = info([...units.byId.keys()].find((id) => info(id).tcName === null && info(id).wellsToDrill > 0)!);
  let s: AppState = initialState(deck);
  s = reducer(s, { type: "FRIO_TOGGLE", unit: o14197 });
  s = reducer(s, { type: "FRIO_TOGGLE", unit: noTc });
  check("factors default to 100% green, 75% yellow, 50% red", JSON.stringify(s.ui.frio.riskFactors) === JSON.stringify({ green: 1, yellow: 0.75, red: 0.5 }));
  const none = reducer(s, { type: "FRIO_APPLY_COLORS", colors: {} });
  check("with no colors nothing changes, and the state is the same object", none === s);
  const tcBefore = s.inputs.slots.map((x) => x.tcRisk).join();
  s = reducer(s, { type: "FRIO_APPLY_COLORS", colors: { O14197: "red", O99999: "green" } });
  check("a colored unit's slot runs at its color's factor; an uncolored unit is left alone",
    s.inputs.slots[0].tcRisk === 0.5 && s.inputs.slots[1].tcRisk === 1 && tcBefore === "1,1" && JSON.stringify(s.ui.frio.riskColors) === JSON.stringify({ O14197: "red" }), JSON.stringify(s.ui.frio.riskColors));
  check("the same colors again change nothing", reducer(s, { type: "FRIO_APPLY_COLORS", colors: { O14197: "red" } }) === s);
  const sig = inputSignature(s.inputs, s.ui.includeSlot);
  const yellow = reducer(s, { type: "FRIO_APPLY_COLORS", colors: { O14197: "yellow" } });
  check("recoloring moves the slot's TC risk and marks results stale", yellow.inputs.slots[0].tcRisk === 0.75 && inputSignature(yellow.inputs, yellow.ui.includeSlot) !== sig);
  const hand = reducer(s, { type: "SET_SLOT", slotId: 2, patch: { tcRisk: 0.9 } });
  check("an uncolored unit keeps a TC risk set by hand", reducer(hand, { type: "FRIO_APPLY_COLORS", colors: { O14197: "red" } }).inputs.slots[1].tcRisk === 0.9);
  const handColored = reducer(s, { type: "SET_SLOT", slotId: 1, patch: { tcRisk: 0.9 } });
  check("a colored unit's TC risk follows its color", reducer(handColored, { type: "FRIO_APPLY_COLORS", colors: { O14197: "red" } }).inputs.slots[0].tcRisk === 0.5);
  const cleared = reducer(s, { type: "FRIO_APPLY_COLORS", colors: {} });
  check("clearing a color sends its slot back to 100% and forgets it", cleared.inputs.slots[0].tcRisk === 1 && Object.keys(cleared.ui.frio.riskColors).length === 0);
  check("an untagged unit's entry is dropped", Object.keys(reducer(s, { type: "FRIO_REMOVE", unitId: "O14197" }).ui.frio.riskColors).length === 0);
  check("applyRiskColors returns null when nothing would change", applyRiskColors(s.inputs.slots, s.ui.frio, { O14197: "red" }) === null);

  s = reducer(s, { type: "FRIO_APPLY_COLORS", colors: { O14197: "red", [noTc.id]: "green" } });
  const f40 = reducer(s, { type: "FRIO_SET_RISK_FACTOR", color: "red", factor: 0.4 });
  check("a color's factor moves only that color's slots", f40.inputs.slots[0].tcRisk === 0.4 && f40.inputs.slots[1].tcRisk === 1 && f40.ui.frio.riskFactors.red === 0.4 && f40.ui.frio.riskFactors.green === 1);
  check("the factor still applies when the colors are applied again", reducer(f40, { type: "FRIO_APPLY_COLORS", colors: { O14197: "red", [noTc.id]: "green" } }) === f40);
  check("a negative or blank factor is refused", reducer(s, { type: "FRIO_SET_RISK_FACTOR", color: "red", factor: Number.NaN }) === s && reducer(s, { type: "FRIO_SET_RISK_FACTOR", color: "red", factor: -1 }).ui.frio.riskFactors.red === 0);

  // ---- the engine runs the colored slots at their factor ----
  const runAt = (color: FrioRiskColor) => {
    let x = reducer(s, { type: "SET_SLOT", slotId: 2, patch: { tcName: "9_core_oil_n" } });
    x = reducer(x, { type: "FRIO_APPLY_COLORS", colors: { O14197: color, [noTc.id]: color } });
    const p = prepareRun(x.inputs, x.ui);
    if (p.errors.length) throw new Error(p.errors.join(" "));
    return runDeal(p.slots, p.deal, data);
  };
  let runs: Record<string, any> | null = null;
  try { runs = { green: runAt("green"), yellow: runAt("yellow"), red: runAt("red") }; } catch (e) { check("the colored deal runs", false, String(e)); }
  if (runs) {
    const moic = (c: string) => runs![c].moic as number;
    check("green, yellow, red: each lower factor lowers the deal's MOIC", moic("green") > moic("yellow") && moic("yellow") > moic("red"), `${moic("green").toFixed(3)} > ${moic("yellow").toFixed(3)} > ${moic("red").toFixed(3)}`);
  }

  // ---- persistence ----
  saveDraft(f40);
  const draft = loadDraft();
  check("the working draft keeps the factors and each slot's applied color", draft?.ui.frio?.riskFactors?.red === 0.4 && draft?.ui.frio?.riskColors?.O14197 === "red");
  const deal = makeArchivedDeal("Frio colors", f40.inputs, f40.ui);
  check("an archived deal keeps the factors", frioFromArchive(deal).riskFactors.red === 0.4 && deal.inputs.slots[0].tcRisk === 0.4);
  const old = makeArchivedDeal("Old Frio deal", f40.inputs, { includeSlot: {}, chartWindow: "10Y", frio: { riskedFactor: 0.5, units: f40.ui.frio.units } as any });
  check("a deal archived before risk colors loads with the default factors", JSON.stringify(frioFromArchive(old).riskFactors) === JSON.stringify({ green: 1, yellow: 0.75, red: 0.5 }) && JSON.stringify(frioFromArchive(old).riskColors) === "{}");

  // ---- before the colors have loaded, nothing is applied ----
  const redState: AppState = { ...f40, ui: { ...f40.ui, tab: "frio" } };
  const view = render(<App data={data} initial={redState} restoreDraft={false} archiveStore={null} pdpArchiveStore={null} frioRisk={{ loaded: false, colors: {} }} />);
  const cell = () => document.querySelector('[data-frio-tcrisk="O14197"]')?.textContent ?? "";
  await new Promise((r) => setTimeout(r, 50));
  check("while the colors are still loading, a red unit keeps its 40% (an empty list is not read as every color cleared)", /40/.test(cell()), cell());
  view.rerender(<App data={data} initial={redState} restoreDraft={false} archiveStore={null} pdpArchiveStore={null} frioRisk={{ loaded: true, colors: {} }} />);
  await waitFor(() => { if (!/100/.test(cell())) throw new Error(cell()); });
  check("once they have loaded with no color for it, it goes back to 100%", /100/.test(cell()), cell());
  view.unmount();

  await shellFlow();

  if (failures) { console.error(`\n${failures} Frio risk color check(s) failed`); process.exit(1); }
  console.log("  Frio risk colors: all checks passed");
}

const testManifest = { layers: Object.fromEntries(Object.entries((manifest as any).layers).map(([k, v]: [string, any]) => [k, { ...v, asset: { id: k, url: `/_blob/${k}` } }])) };
const fetchImpl = async (url: string) => { const key = url.replace("/_blob/", ""); return { ok: true, status: 200, text: async () => fs.readFileSync(path.join(root, testManifest.layers[key].file), "utf8") }; };

class FakeAdapter implements MapAdapter {
  layers = new Map<string, LayerData | null>(); popup: string | null = null; events!: MapAdapterEvents; mounted = false; marked: string[] = []; outlineOnly: string[] = [];
  tinted: Record<string, string[]> = {};
  async mount(_c: HTMLElement, opts: { events: MapAdapterEvents }) { this.events = opts.events; this.mounted = true; setTimeout(() => opts.events.onReady(), 0); }
  destroy() { this.mounted = false; } invalidateSize() {}
  setLayer(def: LayerDefinition, d: LayerData | null) { this.layers.set(def.id, d); }
  setLabels() {} setHighlight(_d: LayerDefinition | null, _x: LayerData | null, _s: Selection | null) {}
  setMarked(features: readonly { properties?: Record<string, unknown> | null }[], outlineOnly: readonly { properties?: Record<string, unknown> | null }[] = []) {
    this.marked = features.map((f) => String(f.properties?.UnitID));
    // Only a feature that is itself marked can be drawn without the fill.
    this.outlineOnly = outlineOnly.filter((f) => features.includes(f)).map((f) => String(f.properties?.UnitID));
  }
  setTinted(groups: readonly TintGroup[]) { this.tinted = Object.fromEntries(groups.filter((g) => g.features.length).map((g) => [g.tone, g.features.map((f) => String(f.properties?.UnitID))])); }
  fitBbox(_b: Bbox) {} getView() { return null; }
  openPopup(_p: Position, html: string) { this.popup = html; } closePopup() { this.popup = null; } refreshTheme() {}
  click(p: Position) { this.events.onClick(p); }
}

async function shellFlow() {
  const adapter = new FakeAdapter();
  const layers = new LayerStore(LAYER_REGISTRY, testManifest as any, fetchImpl);
  const db = fakeDb();
  // Someone else colored a unit earlier; this page should draw it.
  await db.collection(FRIO_RISK_COLLECTION).doc("o14102").set({ unitId: "O14102", color: "yellow", updatedAt: "2026-12-01T00:00:00.000Z" });
  const riskStore: FrioRiskStore = dbFrioRiskStore(db);
  render(<AppShell data={data} initial={initialState(deck)} restoreDraft={false} initialModule="gis" frioRiskStore={riskStore} gis={{ adapterFactory: () => adapter, store: layers, restorePrefs: false }} />);
  await waitFor(() => { if (!adapter.mounted) throw new Error("map not mounted"); });
  const anchor = (id: string) => labelAnchor(units.byId.get(id)!.geometry)!;
  const tinted = () => JSON.stringify(adapter.tinted);

  // Tag mode turns the layer on; tag O14197 into the model.
  fireEvent.click(screen.getByTestId("tag-frio"));
  await waitFor(() => { if (["opt.frio_units", "opt.frio_wells", "opt.tc_areas"].some((id) => layers.get(id).state !== "ready")) throw new Error("loading"); }, { timeout: 8000 });
  await waitFor(() => { if (!adapter.tinted.yellow) throw new Error(tinted()); });
  check("a color someone else set is drawn once the layer is on", tinted() === JSON.stringify({ yellow: ["O14102"] }), tinted());
  act(() => adapter.click(anchor("O14197")));
  await waitFor(() => { if (!/1 Frio unit in the model/.test(screen.queryByTestId("frio-tag-count")?.textContent ?? "")) throw new Error("not tagged"); });
  check("in tag mode a click tags and shows no selection panel", screen.queryByTestId("frio-risk-picker") === null);
  check("a tagged unit with no color keeps the pink fill", adapter.marked.join() === "O14197" && adapter.outlineOnly.length === 0, adapter.outlineOnly.join());
  fireEvent.click(screen.getByTestId("tag-frio"));

  // Out of tag mode a click selects; the panel offers the colors.
  act(() => adapter.click(anchor("O14197")));
  await waitFor(() => screen.getByTestId("frio-risk-picker"));
  const pressed = () => ["green", "yellow", "red"].filter((c) => screen.getByTestId(`frio-risk-${c}`).getAttribute("aria-checked") === "true").join();
  check("selecting a Frio unit offers green, yellow and red, none on yet", pressed() === "" && (screen.getByTestId("frio-risk-clear") as HTMLButtonElement).disabled);
  fireEvent.click(screen.getByTestId("frio-risk-red"));
  await waitFor(() => { if (pressed() !== "red") throw new Error(pressed()); });
  check("Red saves the unit's color to the page's db and draws it", db.docs.get(FRIO_RISK_COLLECTION)?.get("o14197")?.color === "red" && JSON.stringify(adapter.tinted.red) === '["O14197"]', tinted());
  check("the colored unit is still outlined as tagged", adapter.marked.join() === "O14197");
  await waitFor(() => { if (adapter.outlineOnly.join() !== "O14197") throw new Error(adapter.outlineOnly.join()); }).catch(() => {});
  check("a tagged unit with a color is outlined only, so its color shows through the pink", adapter.outlineOnly.join() === "O14197", adapter.outlineOnly.join());
  const frioToggle = () => document.querySelector('[data-testid="layer-toggle-opt.frio_units"]') as HTMLInputElement | null;
  if (!frioToggle()) fireEvent.click(document.querySelector('[data-testid^="layer-group-toggle-"][data-testid*="Frio"]')!);
  fireEvent.click(frioToggle()!);
  await waitFor(() => { if (adapter.layers.get("opt.frio_units") != null) throw new Error("still on"); });
  check("turning the Frio units layer off takes its colors off the map", tinted() === "{}", tinted());
  check("with its color off the map, the tagged unit gets its pink fill back", adapter.marked.join() === "O14197" && adapter.outlineOnly.length === 0, adapter.outlineOnly.join());
  fireEvent.click(frioToggle()!);
  await waitFor(() => { if (!adapter.tinted.red) throw new Error(tinted()); });

  // The crosswalk for just the tagged units, from under the Frio Leases layer.
  let saved: { filename: string; data: Blob } | null = null;
  (globalThis as any).claude = { use: (cap: string) => (cap === "downloads" ? { save: async (req: any) => { saved = req; return { status: "ok" }; } } : null) };
  fireEvent.click(screen.getByTestId("layer-toggle-opt.frio_leases"));
  const subBtn = await waitFor(() => screen.getByTestId("layer-workbook-subset-opt.frio_leases"));
  check("with one unit tagged, Frio Leases offers the crosswalk for the tagged units only, with the count", subBtn.textContent === "Download crosswalk, tagged units only (Excel) (1)" && !!screen.getByTestId("layer-workbook-opt.frio_leases"), subBtn.textContent ?? "");
  fireEvent.click(subBtn);
  await waitFor(() => { if (!saved) throw new Error("not saved"); }, { timeout: 8000 });
  const xf = unzipStore(new Uint8Array(await (saved as any).data.arrayBuffer()));
  const sheetXml = (n: number) => new TextDecoder().decode(xf[`xl/worksheets/sheet${n}.xml`]);
  const unitsIn = (xml: string) => [...new Set([...xml.matchAll(/<t xml:space="preserve">(O1\d{4}|Outside any Frio unit)<\/t>/g)].map((m) => m[1]))].sort().join();
  const rowCount = (xml: string) => (xml.match(/<row /g) ?? []).length;
  await waitFor(() => { if (screen.getByTestId("layer-workbook-subset-msg-opt.frio_leases").textContent !== " Saved.") throw new Error("no message"); });
  check("it saves Frio_Lease_to_Unit_Crosswalk_Tagged.xlsx: Unit Summary is O14197 and its total, marked Red",
    (saved as any).filename === "Frio_Lease_to_Unit_Crosswalk_Tagged.xlsx" && rowCount(sheetXml(2)) === 3 && sheetXml(2).includes(">Red<") && sheetXml(2).includes("Total (tagged units)") && !sheetXml(2).includes("Outside any Frio unit"),
    `${(saved as any).filename} ${rowCount(sheetXml(2))}`);
  check("Lease to Unit and Tract Detail hold only O14197's rows", unitsIn(sheetXml(3)).split(",").every((u) => u === "O14197") && rowCount(sheetXml(3)) > 1 && rowCount(sheetXml(4)) > 1
    && [...sheetXml(4).matchAll(/<row r="(\d+)"/g)].length === rowCount(sheetXml(4)), `${unitsIn(sheetXml(3))} / ${rowCount(sheetXml(3))} / ${rowCount(sheetXml(4))}`);
  delete (globalThis as any).claude;
  fireEvent.click(screen.getByTestId("layer-toggle-opt.frio_leases"));

  // The model: the tagged unit's slot now runs at red's 50%.
  fireEvent.click(screen.getByTestId("open-frio-units"));
  await waitFor(() => screen.getByTestId("frio-table"));
  const tcCell = () => document.querySelector('[data-frio-tcrisk="O14197"]')?.textContent ?? "";
  await waitFor(() => { if (!/50/.test(tcCell())) throw new Error(tcCell()); });
  check("the Frio Units tab shows the unit Red at 50% TC risk", /Red/.test(document.querySelector('[data-frio-color="O14197"]')?.textContent ?? "") && /50/.test(tcCell()), tcCell());
  const redInput = document.querySelector('[data-frio-risk-factor="red"] input') as HTMLInputElement;
  fireEvent.change(redInput, { target: { value: "40" } });
  fireEvent.blur(redInput);
  await waitFor(() => { if (!/40/.test(tcCell())) throw new Error(tcCell()); });
  check("setting Red's TC risk to 40% moves the red unit's slot to 40%", /40/.test(tcCell()), tcCell());
  check("the count shows one red unit", /0 green · 0 yellow · 1 red · 0 without a color/.test(screen.getByTestId("frio-risk-count").textContent ?? ""), screen.getByTestId("frio-risk-count").textContent ?? "");

  // Another viewer clears it: the model follows.
  await act(async () => { await db.collection(FRIO_RISK_COLLECTION).doc("o14197").delete(); });
  await waitFor(() => { if (!/100/.test(tcCell())) throw new Error(tcCell()); });
  check("when the color is cleared the slot goes back to 100%", /100/.test(tcCell()) && /none/.test(document.querySelector('[data-frio-color="O14197"]')?.textContent ?? ""), tcCell());
}

main().catch((e) => { console.error(e); process.exit(1); });
