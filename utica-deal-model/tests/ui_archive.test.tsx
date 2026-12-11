/**
 * Archived Deals. Archive Deal saves every model input under the opportunity
 * name; the Archived Deals tab (after Unit Analysis) lists saved deals and Load
 * Deal puts one back. The test archives the C11 fixture, wipes the inputs with
 * Reset Model, loads the deal back, runs it, and expects the identical IRR.
 * The page's db store is replaced by an in-memory store with the same contract;
 * the db adapter is checked separately against a stand-in db namespace.
 */
import "global-jsdom/register";
import React from "react";
import { render, screen, fireEvent, waitFor, cleanup, act } from "@testing-library/react";
import { App } from "../ui/App";
import { initialState } from "../ui/state/defaults";
import { prepareRun } from "../ui/adapters/prepareRun";
import { fmtPct } from "../ui/format/format";
import { archiveId, makeArchivedDeal, inputsFromArchive, dbArchiveStore, ARCHIVE_COLLECTION, type ArchiveStore, type ArchivedDeal } from "../ui/adapters/archive";
import { runDeal } from "../engine/index";
import { deck, lib } from "./adapters";
import { loadJson, toDealInputs, toSlotInputs, type Frame } from "./harness";

const data = { typeCurves: lib, priceDeck: deck };
let failures = 0;
const check = (n: string, ok: boolean, d = "") => { console.log(`  ${ok ? "PASS" : "FAIL"}  ${n}${d ? "  (" + d + ")" : ""}`); if (!ok) failures++; };

/** In-memory store with the db contract's shape: newest first, listeners told on every change, writes copy the body. */
function memoryStore(failWith: string | null = null) {
  const docs = new Map<string, ArchivedDeal>();
  const subs = new Set<(d: ArchivedDeal[]) => void>();
  const list = () => [...docs.values()].sort((a, b) => b.savedAt.localeCompare(a.savedAt));
  const tell = () => subs.forEach((f) => f(list()));
  const store: ArchiveStore & { docs: typeof docs } = {
    docs,
    subscribe(next) { subs.add(next); next(list()); return () => { subs.delete(next); }; },
    async save(d) { if (failWith) throw { code: failWith }; docs.set(d.id, JSON.parse(JSON.stringify(d))); tell(); },
    async remove(id) { docs.delete(id); tell(); },
  };
  return store;
}

const navTab = (label: string) => [...document.querySelectorAll(".rail nav .tab")].find((b) => b.textContent === label) as HTMLElement;
const confirm = (id: string) => { fireEvent.click(screen.getByTestId(id)); fireEvent.click(screen.getByTestId(`${id}-confirm`)); };

async function main() {
  console.log("\nArchived deals");
  const L0 = loadJson("C11", "L00_inputs.json");
  const inputs = { deal: toDealInputs(L0.run_deal_inputs_after_app_preprocessing), slots: toSlotInputs(L0.model_slot_df_after_app_preprocessing as Frame) };
  const st = { ...initialState(deck), inputs, ui: { ...initialState(deck).ui, opportunityName: "Demis Unit Update" } };
  const prep = prepareRun(inputs, st.ui);
  const ref = runDeal(prep.slots, prep.deal, data);
  const store = memoryStore();

  render(<App data={data} initial={st} restoreDraft={false} archiveStore={store} />);
  const tabs = [...document.querySelectorAll(".rail nav .tab")].map((b) => b.textContent);
  check("Archived Deals is a tab directly under Frio Units (which follows Unit Analysis), last in the list", tabs[tabs.length - 1] === "Archived Deals" && tabs[tabs.length - 2] === "Frio Units" && tabs[tabs.length - 3] === "Unit Analysis", tabs.join(" | "));

  // ---- archive from the Development tab ----
  await act(async () => { fireEvent.click(screen.getByTestId("archive-deal")); });
  const saved = store.docs.get("demis-unit-update");
  check("Archive Deal on Development saves the deal under the opportunity name", !!saved && saved.name === "Demis Unit Update" && store.docs.size === 1, [...store.docs.keys()].join(","));
  check("the saved deal holds every model input exactly", !!saved && JSON.stringify(saved.inputs) === JSON.stringify(inputs));
  check("Development confirms the save", /Archived "Demis Unit Update"/.test(screen.getByTestId("archive-status").textContent ?? ""));
  fireEvent.click(screen.getByTestId("archive-deal"));
  check("archiving the same name again asks before replacing it", /Replace the archived "Demis Unit Update"/.test(screen.getByTestId("archive-deal-confirm").textContent ?? ""));
  fireEvent.click(screen.getByText("Cancel"));

  // ---- wipe the inputs, then load the deal back ----
  confirm("reset-model");
  check("Reset Model cleared the name (so the load below is what restores it)", (screen.getByPlaceholderText("Fill name here") as HTMLInputElement).value === "");
  fireEvent.click(navTab("Archived Deals"));
  const rows = document.querySelectorAll("[data-archive-row]");
  check("the Archived Deals tab lists the saved deal with its slot count", rows.length === 1 && /Demis Unit Update/.test(rows[0].textContent ?? "") && rows[0].lastElementChild?.textContent === String(inputs.slots.length), rows[0]?.textContent ?? "");
  check("Load Deal waits for a selection", (screen.getByTestId("load-deal") as HTMLButtonElement).disabled);
  fireEvent.click(rows[0]);
  confirm("load-deal");
  check("loading says what happened and what to do next", /Loaded "Demis Unit Update". Press Run Model/.test(document.body.textContent ?? ""));
  fireEvent.click(navTab("Development"));
  check("the opportunity name comes back", (screen.getByPlaceholderText("Fill name here") as HTMLInputElement).value === "Demis Unit Update");
  fireEvent.click(screen.getByTestId("run-model"));
  await waitFor(() => screen.getByTestId("irr"), { timeout: 5000 });
  check("the loaded deal reruns to the identical IRR", screen.getByTestId("irr").textContent === fmtPct(ref.irr, 1), `${screen.getByTestId("irr").textContent} vs ${fmtPct(ref.irr, 1)}`);

  // ---- delete ----
  fireEvent.click(navTab("Archived Deals"));
  fireEvent.click(document.querySelector("[data-archive-row]")!);
  fireEvent.click(screen.getByTestId("delete-deal"));
  await act(async () => { fireEvent.click(screen.getByTestId("delete-deal-confirm")); });
  check("Delete removes the deal after a confirm", store.docs.size === 0 && !!screen.getByTestId("archive-empty"));
  cleanup();

  // ---- no name, a refused save, no store ----
  const blank = { ...st, ui: { ...st.ui, opportunityName: "  " } };
  render(<App data={data} initial={blank} restoreDraft={false} archiveStore={memoryStore()} />);
  await act(async () => { fireEvent.click(screen.getByTestId("archive-deal")); });
  check("with no opportunity name, nothing is saved and the page says why", /Type an opportunity name/.test(screen.getByTestId("archive-status").textContent ?? ""));
  cleanup();
  render(<App data={data} initial={st} restoreDraft={false} archiveStore={memoryStore("invalid_argument")} />);
  await act(async () => { fireEvent.click(screen.getByTestId("archive-deal")); });
  check("a viewer without write access is told plainly", /does not allow you to save/.test(screen.getByTestId("archive-status").textContent ?? ""), screen.getByTestId("archive-status").textContent ?? "");
  cleanup();
  render(<App data={data} initial={st} restoreDraft={false} archiveStore={null} />);
  check("without an archive store there is no Archive Deal button", screen.queryByTestId("archive-deal") === null);
  fireEvent.click(navTab("Archived Deals"));
  check("and the tab explains the archive is not available here", /not available in this view/.test(document.body.textContent ?? ""));
  cleanup();

  // ---- helpers ----
  check("document ids are safe db path segments", archiveId("  Towe HMN North (v2)/A ") === "towe-hmn-north-v2-a" && archiveId("   ") === "");
  const old = makeArchivedDeal("Old", inputs, st.ui);
  const strip = JSON.parse(JSON.stringify(old)) as ArchivedDeal;
  delete (strip.inputs.slots[0] as any).sellerNetAcres; delete (strip.inputs.deal as any).useCarryOverride;
  const back = inputsFromArchive(strip, deck);
  check("a deal saved before a field existed loads with that field's default, and every saved value as saved",
    back.slots[0].sellerNetAcres === 0 && back.deal.useCarryOverride === false && back.slots[0].netAcres === inputs.slots[0].netAcres && back.deal.effectiveDate === inputs.deal.effectiveDate && back.slots.length === inputs.slots.length);

  // ---- the db adapter ----
  const calls: string[] = []; let body: any = null;
  const fakeDb = {
    collection: (p: string) => ({
      doc: (id: string) => ({ set: async (b: any) => { calls.push(`set ${p}/${id}`); body = b; }, delete: async () => { calls.push(`delete ${p}/${id}`); } }),
      orderBy: (f: string, dir: string) => ({ onSnapshot: (next: any) => { calls.push(`watch ${p} by ${f} ${dir}`); next({ docs: [{ id: "x", data: () => ({ name: "X", savedAt: "2026-12-02", inputs, ui: {} }) }, { id: "junk", data: () => ({ foo: 1 }) }] }); return () => undefined; } }),
    }),
    doc: () => { throw new Error("unused"); },
  };
  const s = dbArchiveStore(fakeDb);
  let got: ArchivedDeal[] = [];
  s.subscribe((d) => { got = d; }, () => undefined);
  await s.save(old); await s.remove("old");
  check("db adapter: watches archived_deals newest first, skips malformed documents", calls[0] === `watch ${ARCHIVE_COLLECTION} by savedAt desc` && got.length === 1 && got[0].id === "x" && got[0].ui.chartWindow === "10Y", calls[0]);
  check("db adapter: saves and deletes at archived_deals/<id>, without the id in the body", calls[1] === "set archived_deals/old" && calls[2] === "delete archived_deals/old" && body && !("id" in body) && body.name === "Old");

  console.log(failures ? `\n${failures} archive check(s) FAILED` : "\nArchived deals: all checks passed");
  process.exit(failures ? 1 : 0);
}
main().catch((e) => { console.error(e); process.exit(1); });
