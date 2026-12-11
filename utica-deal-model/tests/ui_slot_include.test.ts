/**
 * Include flags follow their slot. `ui.includeSlot` is keyed by slotId, and
 * removing, duplicating or truncating slots renumbers them, so the reducer
 * must carry each flag to its slot's new number. Before the fix the flag stayed
 * with the number: with S1, S2, S3 and S3 excluded, deleting S1 left
 * "1:S2 included, 2:S3 included", and the run modelled S3.
 * Against the unfixed reducer 11 of these checks fail; the setup check, "slots
 * before the deleted one" and "growing" are controls that pass either way.
 */
import { reducer, type Action } from "../ui/state/reducer";
import { initialState } from "../ui/state/defaults";
import { prepareRun } from "../ui/adapters/prepareRun";
import type { AppState } from "../ui/state/types";
import { deck } from "./adapters";

let failures = 0;
const check = (n: string, ok: boolean, d = "") => { console.log(`  ${ok ? "PASS" : "FAIL"}  ${n}${d ? "  (" + d + ")" : ""}`); if (!ok) failures++; };
const run = (st: AppState, ...actions: Action[]) => actions.reduce(reducer, st);
/** "1:S2:in 2:S3:out", the same shape as the bug report. */
const view = (st: AppState) => st.inputs.slots.map((s) => `${s.slotId}:${s.slotName ?? "new"}:${st.ui.includeSlot[s.slotId] === false ? "out" : "in"}`).join(" ");
const modelled = (st: AppState) => prepareRun(st.inputs, st.ui).slots.map((s) => s.slotName).join(",");

console.log("\nSlot include flags");
const named = (n: number) => {
  let st = run(initialState(deck), { type: "SET_SLOT_COUNT", count: n });
  for (let i = 1; i <= n; i++) st = reducer(st, { type: "SET_SLOT", slotId: i, patch: { slotName: `S${i}` } });
  return st;
};
const s3 = named(3);
check("setup: three named slots, all included", view(s3) === "1:S1:in 2:S2:in 3:S3:in", view(s3));

// ---- REMOVE_SLOT ----
let st = run(s3, { type: "SET_INCLUDE", slotId: 3, include: false }, { type: "REMOVE_SLOT", slotId: 1 });
check("remove: an excluded slot stays excluded when an earlier slot is deleted", view(st) === "1:S2:in 2:S3:out", view(st));
check("remove: the run models only the included slots", modelled(st) === "S2", modelled(st));
check("remove: no flag is left on a number no slot has", !(3 in st.ui.includeSlot), JSON.stringify(st.ui.includeSlot));
st = run(s3, { type: "SET_INCLUDE", slotId: 2, include: false }, { type: "REMOVE_SLOT", slotId: 1 });
check("remove: a slot does not inherit the flag of the slot that had its number", view(st) === "1:S2:out 2:S3:in", view(st));
st = run(s3, { type: "SET_INCLUDE", slotId: 2, include: false }, { type: "REMOVE_SLOT", slotId: 2 });
check("remove: deleting the excluded slot itself leaves the rest included", view(st) === "1:S1:in 2:S3:in", view(st));
st = run(s3, { type: "SET_INCLUDE", slotId: 1, include: false }, { type: "REMOVE_SLOT", slotId: 3 });
check("remove: slots before the deleted one keep their flags", view(st) === "1:S1:out 2:S2:in", view(st));

// ---- DUPLICATE_SLOT ----
st = run(s3, { type: "SET_INCLUDE", slotId: 2, include: false }, { type: "DUPLICATE_SLOT", slotId: 2 });
check("duplicate: the copy takes its source's flag", view(st) === "1:S1:in 2:S2:out 3:S2:out 4:S3:in", view(st));
st = run(s3, { type: "SET_INCLUDE", slotId: 3, include: false }, { type: "DUPLICATE_SLOT", slotId: 1 });
check("duplicate: slots after the copy shift with their flags", view(st) === "1:S1:in 2:S1:in 3:S2:in 4:S3:out", view(st));
check("duplicate: the run models the right set", modelled(st) === "S1,S1,S2", modelled(st));

// ---- SET_SLOT_COUNT ----
st = run(s3, { type: "SET_INCLUDE", slotId: 3, include: false }, { type: "SET_SLOT_COUNT", count: 2 }, { type: "SET_SLOT_COUNT", count: 3 });
check("count: a slot cut off drops its flag, so a new slot in its place is included", view(st) === "1:S1:in 2:S2:in 3:new:in" && !(3 in st.ui.includeSlot), `${view(st)} ${JSON.stringify(st.ui.includeSlot)}`);
check("count: and the new slot is modelled", prepareRun(st.inputs, st.ui).slots.length === 3);
st = run(s3, { type: "SET_INCLUDE", slotId: 2, include: false }, { type: "SET_SLOT_COUNT", count: 5 });
check("count: growing keeps existing flags and adds none", view(st) === "1:S1:in 2:S2:out 3:S3:in 4:new:in 5:new:in" && JSON.stringify(st.ui.includeSlot) === '{"2":false}', JSON.stringify(st.ui.includeSlot));

// ---- an explicit "included" flag is carried too, not only exclusions ----
st = run(s3, { type: "SET_INCLUDE", slotId: 3, include: true }, { type: "REMOVE_SLOT", slotId: 1 });
check("an explicit true flag moves with its slot", JSON.stringify(st.ui.includeSlot) === '{"2":true}', JSON.stringify(st.ui.includeSlot));

if (failures) { console.log(`\n${failures} check(s) failed.`); process.exit(1); }
console.log("\nSlot include flags: all checks passed.");
