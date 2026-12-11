/**
 * Slot include flags follow their slots. `includeSlot` is keyed by slot id and
 * the slot actions renumber, so every action that renumbers must carry each
 * slot's flag to its new number: Del, Dup and Number of slots. Before the fix,
 * deleting slot 1 with slot 3 excluded left the old slot 3 (now 2) included and
 * excluded nothing, so the run modelled the wrong slots.
 */
import "global-jsdom/register";
import React from "react";
import { render, screen, fireEvent, waitFor, within } from "@testing-library/react";
import { App } from "../ui/App";
import { initialState } from "../ui/state/defaults";
import { reducer, type Action } from "../ui/state/reducer";
import { prepareRun } from "../ui/adapters/prepareRun";
import type { AppState } from "../ui/state/types";
import { deck, lib } from "./adapters";

let failures = 0;
const check = (n: string, ok: boolean, d = "") => { console.log(`  ${ok ? "PASS" : "FAIL"}  ${n}${d ? "  (" + d + ")" : ""}`); if (!ok) failures++; };

/** "name:included|excluded" per slot, in order: what the user sees in the Development table. */
const view = (s: AppState) => s.inputs.slots.map((x) => `${x.slotName}:${s.ui.includeSlot[x.slotId] === false ? "out" : "in"}`).join(" ");
/** The slots the run would model, by name. */
const runs = (s: AppState) => prepareRun(s.inputs, s.ui).slots.map((x) => x.slotName).join(" ");
const apply = (s: AppState, ...as: Action[]) => as.reduce(reducer, s);

async function main() {
  console.log("\nSlot include flags follow their slots");
  let base = apply(initialState(deck), { type: "SET_SLOT_COUNT", count: 4 });
  base = base.inputs.slots.reduce((st, x) => reducer(st, { type: "SET_SLOT", slotId: x.slotId, patch: { slotName: `S${x.slotId}` } }), base);
  base = apply(base, { type: "SET_INCLUDE", slotId: 3, include: false });
  check("setup: S3 of four slots is excluded", view(base) === "S1:in S2:in S3:out S4:in", view(base));

  const del1 = apply(base, { type: "REMOVE_SLOT", slotId: 1 });
  check("deleting a slot before an excluded one keeps that slot excluded", view(del1) === "S2:in S3:out S4:in", view(del1));
  check("and the run models the same slots as before, less the deleted one", runs(del1) === "S2 S4", runs(del1));
  const del3 = apply(base, { type: "REMOVE_SLOT", slotId: 3 });
  check("deleting the excluded slot leaves every other slot included", view(del3) === "S1:in S2:in S4:in" && Object.values(del3.ui.includeSlot).every((v) => v !== false), JSON.stringify(del3.ui.includeSlot));
  const del4 = apply(base, { type: "REMOVE_SLOT", slotId: 4 });
  check("deleting a slot after the excluded one changes nothing for it", view(del4) === "S1:in S2:in S3:out", view(del4));

  const dup1 = apply(base, { type: "DUPLICATE_SLOT", slotId: 1 });
  check("duplicating a slot before an excluded one keeps that slot excluded", view(dup1) === "S1:in S1:in S2:in S3:out S4:in", view(dup1));
  const dup3 = apply(base, { type: "DUPLICATE_SLOT", slotId: 3 });
  check("a duplicate of an excluded slot is excluded too, like the copy of every other input", view(dup3) === "S1:in S2:in S3:out S3:out S4:in", view(dup3));

  const fewer = apply(base, { type: "SET_SLOT_COUNT", count: 2 });
  const more = apply(fewer, { type: "SET_SLOT_COUNT", count: 4 });
  check("trimming the slot count drops the trimmed slots' flags", Object.keys(fewer.ui.includeSlot).every((k) => Number(k) <= 2), JSON.stringify(fewer.ui.includeSlot));
  check("so slots added back later start included, as new slots do", more.inputs.slots.slice(2).every((x) => more.ui.includeSlot[x.slotId] !== false), JSON.stringify(more.ui.includeSlot));

  const unchanged = apply(base, { type: "REMOVE_SLOT", slotId: 99 });
  check("deleting a slot that does not exist changes nothing", unchanged === base || view(unchanged) === view(base));
  const one = apply(initialState(deck), { type: "SET_SLOT_COUNT", count: 1 }, { type: "SET_INCLUDE", slotId: 1, include: false }, { type: "REMOVE_SLOT", slotId: 1 });
  check("the last slot still cannot be deleted, and keeps its flag", one.inputs.slots.length === 1 && one.ui.includeSlot[1] === false);

  // The same through the Development tab's own buttons.
  render(<App data={{ typeCurves: lib, priceDeck: deck }} initial={base} restoreDraft={false} />);
  const rows = () => [...document.querySelectorAll(".slot-table tbody tr, table tbody tr")].filter((r) => r.querySelector("[data-slot-name]")) as HTMLTableRowElement[];
  const shown = () => rows().map((r) => `${(r.querySelector("[data-slot-name]") as HTMLInputElement).value}:${(r.querySelector('input[type="checkbox"]') as HTMLInputElement).checked ? "in" : "out"}`).join(" ");
  check("setup on screen: S3 unchecked", shown() === "S1:in S2:in S3:out S4:in", shown());
  fireEvent.click(within(rows()[0]).getByText("Del"));
  await waitFor(() => { if (rows().length !== 3) throw new Error("not deleted"); });
  check("Del on slot 1 leaves S3 unchecked on screen", shown() === "S2:in S3:out S4:in", shown());
  fireEvent.click(within(rows()[1]).getByText("Dup"));
  await waitFor(() => { if (rows().length !== 4) throw new Error("not duplicated"); });
  check("Dup on S3 gives an unchecked copy and leaves S4 checked", shown() === "S2:in S3:out S3:out S4:in", shown());
  void screen;

  if (failures) { console.error(`\n${failures} slot include check(s) failed`); process.exit(1); }
  console.log("  slot include flags: all checks passed");
}

main().catch((e) => { console.error(e); process.exit(1); });
