/**
 * Pricing inputs and table keyboard order.
 *
 * Strip months: flat pricing is entered as months of deck pricing from the
 * effective date (counting it), default 48; the engine still receives the
 * switch month, effective + strip months. Moving the effective date keeps the
 * strip months. Tab order: the slot tables and NGL component tables move down a
 * column, then to the top of the next one.
 */
import "global-jsdom/register";
import React from "react";
import { render, screen, fireEvent, cleanup } from "@testing-library/react";
import { App } from "../ui/App";
import { initialState, stripMonthsOf, flatStartFromStrip, maxStripMonths, DEFAULT_STRIP_MONTHS, nextMonthStartIso } from "../ui/state/defaults";
import { reducer } from "../ui/state/reducer";
import { prepareRun } from "../ui/adapters/prepareRun";
import { fmtMonth } from "../ui/format/format";
import { deck, lib } from "./adapters";
import { loadJson, toDealInputs, toSlotInputs, type Frame } from "./harness";

const data = { typeCurves: lib, priceDeck: deck };
let failures = 0;
const check = (n: string, ok: boolean, d = "") => { console.log(`  ${ok ? "PASS" : "FAIL"}  ${n}${d ? "  (" + d + ")" : ""}`); if (!ok) failures++; };

async function main() {
  console.log("\nUI pricing inputs and table tab order");

  // ---- helpers (pure) ----
  check("48 strip months from Jan 2027 switches to flat in Jan 2031", flatStartFromStrip("2027-01-01", 48) === "2031-01-01" && stripMonthsOf("2027-01-01", "2031-01-01") === 48);
  check("the effective month counts: 1 strip month from Jan 2027 is flat from Feb 2027", flatStartFromStrip("2027-01-01", 1) === "2027-02-01");
  check("max strip months stops at the deck's last month", maxStripMonths("2027-01-01", deck) === deck.lastMonth + 1 - (2027 * 12));

  // ---- the default deal ----
  const st0 = initialState(deck);
  const eff0 = st0.inputs.deal.effectiveDate;
  const want = Math.min(DEFAULT_STRIP_MONTHS, maxStripMonths(eff0, deck)!);
  check("a new deal's effective date is the first of next month", eff0 === nextMonthStartIso(), eff0);
  check("a new deal runs 48 strip months for oil and gas", want === 48 && stripMonthsOf(eff0, st0.inputs.deal.oilFlatStartDate) === want && stripMonthsOf(eff0, st0.inputs.deal.gasFlatStartDate) === want,
    `${st0.inputs.deal.oilFlatStartDate} / ${st0.inputs.deal.gasFlatStartDate}`);

  // ---- reducer: moving the effective date keeps the strip months ----
  const moved = reducer(st0, { type: "SET_DEAL", patch: { effectiveDate: flatStartFromStrip(eff0, 5) } });
  check("moving the effective date 5 months moves both switch months 5 months",
    stripMonthsOf(moved.inputs.deal.effectiveDate, moved.inputs.deal.oilFlatStartDate) === want && stripMonthsOf(moved.inputs.deal.effectiveDate, moved.inputs.deal.gasFlatStartDate) === want,
    `${moved.inputs.deal.effectiveDate} -> ${moved.inputs.deal.oilFlatStartDate}`);
  const both = reducer(st0, { type: "SET_DEAL", patch: { effectiveDate: flatStartFromStrip(eff0, 5), oilFlatStartDate: "2030-06-01" } });
  check("a patch that sets a switch month itself is not overridden", both.inputs.deal.oilFlatStartDate === "2030-06-01" && stripMonthsOf(both.inputs.deal.effectiveDate, both.inputs.deal.gasFlatStartDate) === want);
  const other = reducer(st0, { type: "SET_DEAL", patch: { oilPrice: 80 } });
  check("other deal edits leave the switch months alone", other.inputs.deal.oilFlatStartDate === st0.inputs.deal.oilFlatStartDate);

  // ---- the Pricing & NGL screen ----
  render(<App data={data} initial={{ ...st0, ui: { ...st0.ui, tab: "pricing" } }} restoreDraft={false} />);
  const stripInput = (c: "oil" | "gas") => document.querySelector(`[data-strip="${c}"] input`) as HTMLInputElement;
  const flatText = (c: "oil" | "gas") => document.querySelector(`[data-strip-flat="${c}"]`)!.textContent;
  check("the screen shows strip-month fields, not switch-month pickers", !!stripInput("oil") && !!stripInput("gas") && !/switch to flat/i.test(document.body.textContent ?? "") && document.querySelectorAll('input[type="month"]').length === 0);
  check("both fields show 48 with the month the flat price starts", stripInput("oil").value === "48" && stripInput("gas").value === "48" && /^flat from /.test(flatText("oil") ?? ""), `${stripInput("oil").value}, ${flatText("oil")}`);
  const setVal = (el: HTMLInputElement, v: string) => { fireEvent.focus(el); fireEvent.change(el, { target: { value: v } }); fireEvent.blur(el); };
  setVal(stripInput("oil"), "24");
  check("typing 24 oil strip months moves the oil flat month to effective + 24", stripInput("oil").value === "24" && flatText("oil") === `flat from ${fmtMonth(flatStartFromStrip(eff0, 24))}`, flatText("oil") ?? "");
  check("gas keeps its own 48", stripInput("gas").value === "48");
  setVal(stripInput("gas"), "999");
  check("a strip longer than the deck is capped at the deck's last month", stripInput("gas").value === String(maxStripMonths(eff0, deck)), stripInput("gas").value);
  cleanup();

  // ---- the engine receives effective + strip months ----
  const st24 = reducer(st0, { type: "SET_DEAL", patch: { oilFlatStartDate: flatStartFromStrip(eff0, 24) } });
  const run = prepareRun(st24.inputs, st24.ui);
  check("prepareRun hands the engine the switch month effective + 24", run.deal.oilFlatStartDate === flatStartFromStrip(eff0, 24) && run.deal.gasFlatStartDate === flatStartFromStrip(eff0, want), `${run.deal.oilFlatStartDate}`);

  // ---- an old draft's switch date shows as months ----
  const L0 = loadJson("C11", "L00_inputs.json");
  const inputs = { deal: toDealInputs(L0.run_deal_inputs_after_app_preprocessing), slots: toSlotInputs(L0.model_slot_df_after_app_preprocessing as Frame) };
  render(<App data={data} initial={{ ...st0, inputs, ui: { ...st0.ui, tab: "pricing" } }} restoreDraft={false} />);
  const c11Months = stripMonthsOf(inputs.deal.effectiveDate, inputs.deal.oilFlatStartDate);
  check("a saved deal's switch date is shown as its strip months", stripInput("oil").value === String(c11Months), `${inputs.deal.effectiveDate} -> ${inputs.deal.oilFlatStartDate} = ${c11Months} months`);

  // ---- Tab order in an NGL component table: down the column, then the next column ----
  const comp = document.querySelector('[data-profile-table="default"]')!;
  const compCell = (row: number, col: number) => [...comp.querySelectorAll("tbody tr")][row].querySelectorAll("input")[col] as HTMLInputElement;
  const tab = (el: HTMLElement, shift = false) => { el.focus(); return fireEvent.keyDown(el, { key: "Tab", shiftKey: shift }); };
  tab(compCell(0, 0));
  check("NGL table: Tab from ethane content goes to propane content (down)", document.activeElement === compCell(1, 0));
  tab(compCell(4, 0));
  check("NGL table: Tab from the last row goes to the top of the next column", document.activeElement === compCell(0, 1));
  tab(compCell(0, 1), true);
  check("NGL table: Shift+Tab from the top of a column goes to the bottom of the previous one", document.activeElement === compCell(4, 0));
  const lastComp = compCell(4, 4);
  check("NGL table: Tab from the last cell is left to the browser (focus leaves the table)", tab(lastComp) === true);

  // ---- Tab order in a slot table (Pricing tab's slot inputs) ----
  const slotTable = document.querySelector(".slot-table")!;
  const slotRows = [...slotTable.querySelectorAll("tbody tr")];
  const slotCtl = (row: number, n: number) => slotRows[row].querySelectorAll('input:not([type="checkbox"]), select')[n] as HTMLElement;
  tab(slotCtl(0, 0));
  check("slot table: Tab goes to the same column in the next slot", document.activeElement === slotCtl(1, 0));
  tab(slotCtl(slotRows.length - 1, 0));
  check("slot table: Tab from the last slot goes to the top of the next column", document.activeElement === slotCtl(0, 1));
  cleanup();

  // ---- the Development tab's slot table too ----
  render(<App data={data} initial={{ ...st0, inputs, ui: { ...st0.ui, tab: "development" } }} restoreDraft={false} />);
  const devRows = [...document.querySelectorAll(".slot-table tbody tr")];
  // The Unit column's name box comes first on Development; it tabs down like any other column.
  const devCtl = (row: number, n: number) => devRows[row].querySelectorAll('input:not([type="checkbox"]):not(.slot-name), select')[n] as HTMLElement;
  const nameBox = (row: number) => devRows[row].querySelector("input.slot-name") as HTMLElement;
  tab(nameBox(0));
  check("Development slot table: Tab goes down the Unit name column too", document.activeElement === nameBox(1));
  tab(devCtl(0, 0));
  check("Development slot table: Tab goes down to the next slot's type curve", document.activeElement === devCtl(1, 0) && devCtl(1, 0).tagName === "SELECT");

  console.log(failures ? `\n${failures} pricing-input check(s) FAILED` : "\nUI pricing inputs: all checks passed");
  process.exit(failures ? 1 : 0);
}
main().catch((e) => { console.error(e); process.exit(1); });
