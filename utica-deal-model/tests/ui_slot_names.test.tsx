/**
 * Slot names. The Unit column on Development is editable: a display name per
 * slot that every tab, the results tables, the email and the CSVs show, falling
 * back to the Dale unit id when blank. It is a label only, so it must not:
 *  - change the Dale unit id (the engine's per-unit key),
 *  - change any result, or
 *  - mark the results stale (the run signature leaves the name out).
 * The stale check is shown able to fail by changing net acres afterwards.
 */
import "global-jsdom/register";
import React from "react";
import { render, screen, fireEvent, waitFor } from "@testing-library/react";
import { App } from "../ui/App";
import { initialState } from "../ui/state/defaults";
import { inputSignature } from "../ui/state/signature";
import { inputsFromArchive, makeArchivedDeal } from "../ui/adapters/archive";
import { slotLabel, slotNames } from "../ui/format/slotName";
import { prepareRun } from "../ui/adapters/prepareRun";
import { runDeal } from "../engine/index";
import { deck, lib } from "./adapters";
import { loadJson, toDealInputs, toSlotInputs, type Frame } from "./harness";

const data = { typeCurves: lib, priceDeck: deck };
let failures = 0;
const check = (n: string, ok: boolean, d = "") => { console.log(`  ${ok ? "PASS" : "FAIL"}  ${n}${d ? "  (" + d + ")" : ""}`); if (!ok) failures++; };
const navTab = (label: string) => [...document.querySelectorAll(".rail nav .tab")].find((b) => b.textContent === label) as HTMLElement;
const unitCells = () => [...document.querySelectorAll(".slot-table tbody td.sticky.c2")].map((td) => td.textContent ?? "");
const isStale = () => /Inputs changed since last run/.test(document.body.textContent ?? "");

async function main() {
  console.log("\nSlot names");
  const L0 = loadJson("C11", "L00_inputs.json");
  const inputs = { deal: toDealInputs(L0.run_deal_inputs_after_app_preprocessing), slots: toSlotInputs(L0.model_slot_df_after_app_preprocessing as Frame) };
  const st0 = initialState(deck);
  const st = { ...st0, inputs };
  const unit1 = inputs.slots[0].daleUnitId, unit2 = inputs.slots[1].daleUnitId;

  // ---- pure pieces ----
  check("a blank or missing name falls back to the Dale unit id", slotLabel({ daleUnitId: "UNIT-1" }) === "UNIT-1" && slotLabel({ daleUnitId: "UNIT-1", slotName: "  " }) === "UNIT-1" && slotLabel({ daleUnitId: "UNIT-1", slotName: " Smith 1H " }) === "Smith 1H");
  const named = { ...inputs, slots: inputs.slots.map((s, i) => (i === 0 ? { ...s, slotName: "Smith 1H" } : s)) };
  check("the run signature leaves the name out", inputSignature(named, {}) === inputSignature(inputs, {}));
  check("and still catches a real input change", inputSignature({ ...inputs, slots: inputs.slots.map((s, i) => (i === 0 ? { ...s, netAcres: s.netAcres + 1 } : s)) }, {}) !== inputSignature(inputs, {}));
  const pA = prepareRun(inputs, st.ui), pB = prepareRun(named, st.ui);
  check("the engine gives the same IRR with or without a name", runDeal(pA.slots, pA.deal, data).irr === runDeal(pB.slots, pB.deal, data).irr);
  check("an archived deal keeps the name when loaded", inputsFromArchive(makeArchivedDeal("Named", named, st.ui), deck).slots[0].slotName === "Smith 1H");
  check("names resolve by slot id, falling back per slot", slotNames(named.slots)(1, unit1) === "Smith 1H" && slotNames(named.slots)(2, unit2) === unit2);

  // ---- on the page ----
  render(<App data={data} initial={st} restoreDraft={false} />);
  fireEvent.click(screen.getByTestId("run-model"));
  await waitFor(() => screen.getByTestId("irr"), { timeout: 5000 });
  const irr = screen.getByTestId("irr").textContent;
  navTab("Development").click();
  await waitFor(() => document.querySelector("[data-slot-name='1']"));
  const box = document.querySelector("[data-slot-name='1']") as HTMLInputElement;
  check("the Unit column is an editable box on Development, showing the unit id to start", !!box && box.value === unit1 && box.placeholder === unit1);
  fireEvent.change(box, { target: { value: "Smith 1H" } });
  await waitFor(() => { if ((document.querySelector("[data-slot-name='1']") as HTMLInputElement).value !== "Smith 1H") throw new Error("not yet"); });
  check("typing a name updates the box, and the results do not go stale", !isStale());

  navTab("Costs & Taxes").click();
  await waitFor(() => document.querySelector(".slot-table"));
  check("other tabs show the name in the Unit column, read-only", unitCells()[0] === "Smith 1H" && unitCells()[1] === unit2 && !document.querySelector("[data-slot-name]"), unitCells().slice(0, 2).join(" | "));
  navTab("Carry & Dale").click();
  await waitFor(() => document.querySelector(".slot-table"));
  const daleBox = [...document.querySelectorAll(".slot-table tbody tr")][0].querySelectorAll("input[type=text]")[0] as HTMLInputElement;
  check("the Dale unit id itself is unchanged", daleBox?.value === unit1, daleBox?.value);

  navTab("Results").click();
  await waitFor(() => screen.getByTestId("full-cycle-table"));
  const fc = [...screen.getByTestId("full-cycle-table").querySelectorAll("tbody tr")].map((tr) => tr.children[1].textContent);
  check("full-cycle returns label slot 1 by its name, without a rerun", fc[0] === "Smith 1H" && fc[1] === unit2, fc.slice(0, 2).join(" | "));
  const tcHead = screen.getByTestId("tc-assumptions").querySelector("thead")?.textContent ?? "";
  check("the type curve assumptions header uses the name too", tcHead.includes("Smith 1H") && tcHead.includes(unit2));
  check("the IRR is unchanged", screen.getByTestId("irr").textContent === irr, irr ?? "");

  // Clearing the name falls back to the unit id.
  navTab("Development").click();
  await waitFor(() => document.querySelector("[data-slot-name='1']"));
  fireEvent.change(document.querySelector("[data-slot-name='1']")!, { target: { value: "" } });
  navTab("Costs & Taxes").click();
  await waitFor(() => document.querySelector(".slot-table"));
  check("clearing the name shows the unit id again", unitCells()[0] === unit1, unitCells()[0]);

  // Counterfactual: a real input change does mark results stale.
  navTab("Development").click();
  await waitFor(() => document.querySelector("[data-slot-name='1']"));
  check("(still not stale after renaming and clearing)", !isStale());
  // Editing the Dale unit id itself (an engine input) does go stale; the name does not.
  navTab("Carry & Dale").click();
  await waitFor(() => document.querySelector(".slot-table"));
  const dale = [...document.querySelectorAll(".slot-table tbody tr")][0].querySelectorAll("input[type=text]")[0] as HTMLInputElement;
  fireEvent.change(dale, { target: { value: "UNIT-X" } });
  await waitFor(() => { if (!isStale()) throw new Error("not yet"); }).catch(() => {});
  check("editing the Dale unit id does mark the results stale (the check above can fail)", isStale());

  console.log(failures ? `\n${failures} check(s) FAILED` : "\nSlot names: all checks passed");
  process.exit(failures ? 1 : 0);
}
main().catch((e) => { console.error(e); process.exit(1); });
