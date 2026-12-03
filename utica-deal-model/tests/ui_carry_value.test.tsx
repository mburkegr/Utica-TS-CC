/**
 * Carry value tables on the Sensitivities tab: discount rates from the typed
 * start and step, the $/acre each carry level is worth, and the carry worth a
 * typed $/acre. Values must equal the engine's carry value functions, and a
 * hand-built PV25 of one well's carried cash flow (the owner's Pinon Sundown
 * workbook method) must equal the table cell.
 */
import "global-jsdom/register";
import React from "react";
import { render, screen, fireEvent, waitFor } from "@testing-library/react";
import { App } from "../ui/App";
import { initialState } from "../ui/state/defaults";
import { prepareRun } from "../ui/adapters/prepareRun";
import { sensitivityToggles } from "../ui/adapters/sensitivityState";
import { computeBases, runDeal, carryValueBasis, carryValuePerAcre, carryForValue } from "../engine/index";
import { fmtNumber, fmtPct } from "../ui/format/format";
import { deck, lib } from "./adapters";
import { loadJson, toDealInputs, toSlotInputs, type Frame } from "./harness";

const data = { typeCurves: lib, priceDeck: deck };
let failures = 0;
const check = (n: string, ok: boolean, d = "") => { console.log(`  ${ok ? "PASS" : "FAIL"}  ${n}${d ? "  (" + d + ")" : ""}`); if (!ok) failures++; };

async function main() {
  console.log("\nCarry value tables");
  const L0 = loadJson("C11", "L00_inputs.json");
  const slots = toSlotInputs(L0.model_slot_df_after_app_preprocessing as Frame).map((s) => ({ ...s, dalePromote: false, daleFirstWellCarry: false, carryEnabled: false, carryWiReversionPct: 0, carryType: "cost" as const, sellerNetAcres: 0 }));
  const inputs = { deal: toDealInputs(L0.run_deal_inputs_after_app_preprocessing), slots };
  const st0 = initialState(deck);
  const st = { ...st0, inputs, ui: { ...st0.ui, carrySensType: "wi_given_up" as const } };

  render(<App data={data} initial={st} restoreDraft={false} />);
  fireEvent.click(screen.getByTestId("run-model"));
  await waitFor(() => screen.getByTestId("irr"), { timeout: 5000 });
  fireEvent.click(screen.getByText("Sensitivities"));
  await waitFor(() => screen.getByTestId("carry-value-table"), { timeout: 5000 });

  const prep = prepareRun(inputs, st.ui);
  const bases = computeBases(prep.slots, prep.deal, sensitivityToggles(st.ui));
  const basis = carryValueBasis({ slots: prep.slots, inputs: prep.deal }, bases, data);
  const rows = [...screen.getByTestId("carry-value-table").querySelectorAll("tbody tr")];
  const labels = rows.map((tr) => tr.children[0].textContent);
  check("rates: undiscounted, then 5% in 2.5% steps to 20% by default", labels.join("|") === "Undiscounted|PV 5%|PV 7.5%|PV 10%|PV 12.5%|PV 15%|PV 17.5%|PV 20%", labels.join("|"));
  const heads = [...screen.getByTestId("carry-value-table").querySelectorAll("thead th")].slice(1).map((h) => h.textContent);
  check("columns are the carry table's seven levels", heads.length === 7 && heads[0] === `${fmtPct(bases.carrySensValues[0], 1)} carry`, heads.join(" "));
  const pv10 = rows[3].children[1 + 2].textContent;   // PV 10%, third carry level
  check("each cell is that carry's $/acre value at that rate", pv10 === fmtNumber(bases.carrySensValues[2] * carryValuePerAcre(basis, 0.1), 0, "$"), `${heads[2]} at PV10: ${pv10}`);

  // The carry worth the deal's bid, at each rate.
  const mrows = [...screen.getByTestId("carry-match-table").querySelectorAll("tbody tr")];
  const k10 = carryForValue(basis, 0.1, bases.baseBid)!;
  check("the match table defaults to the deal's bid and gives the carry worth it", (screen.getByTestId("carry-match-table").querySelector("th")?.textContent ?? "").includes(fmtNumber(bases.baseBid, 0, "$")) && mrows[3].children[1].textContent === (k10 > 1 ? "over 100%" : fmtPct(k10, 2)), `${mrows[3].children[1].textContent} at PV10 for ${fmtNumber(bases.baseBid, 0, "$")}/ac`);

  // Typing new rates and a new $/acre redraws the tables.
  // Number fields commit on blur, as when a person tabs out.
  const setVal = (el: HTMLElement, v: string) => { fireEvent.focus(el); fireEvent.change(el, { target: { value: v } }); fireEvent.blur(el); };
  setVal(screen.getByLabelText(/^First discount rate/), "10");
  setVal(screen.getByLabelText(/^Discount rate step/), "5");
  setVal(screen.getByLabelText(/^\$\/acre to match/), "2500");
  await waitFor(() => { if (!/PV 40%/.test(screen.getByTestId("carry-value-table").textContent ?? "")) throw new Error("not yet"); });
  const labels2 = [...screen.getByTestId("carry-value-table").querySelectorAll("tbody tr")].map((tr) => tr.children[0].textContent);
  check("typing 10% and 5% gives 10% to 40%", labels2.slice(1).join(" ") === "PV 10% PV 15% PV 20% PV 25% PV 30% PV 35% PV 40%", labels2.join(" "));
  const k25 = carryForValue(basis, 0.25, 2500)!;
  const m25 = [...screen.getByTestId("carry-match-table").querySelectorAll("tbody tr")].find((tr) => tr.children[0].textContent === "PV 25%")!;
  check("and the carry worth $2,500/acre at PV25 follows", m25.children[1].textContent === fmtPct(k25, 2) && Math.abs(k25 * carryValuePerAcre(basis, 0.25) - 2500) < 1e-6, m25.children[1].textContent ?? "");

  // ---- the workbook method by hand: one well, 10% WI-given-up carry, PV25 ----
  const one = [{ ...slots[0] }];
  const r = runDeal(one, inputs.deal, data);
  const eff = r.settings.effectiveDate, day = (m: number) => Date.UTC(Math.floor(m / 12), m % 12, 1) / 86400000;
  let pv = 0;
  for (const m of r.deal.rows) pv += 0.10 * m.slotOperatingProfit / Math.pow(1.25, (day(m.month) - day(eff)) / 365);
  const b1 = carryValueBasis({ slots: one, inputs: inputs.deal }, computeBases(one, inputs.deal, { carrySensType: "wi_given_up" }), data);
  check("hand PV25 of one well's 10% carried cash flow per acre equals the engine's", Math.abs(pv / one[0].netAcres - 0.10 * carryValuePerAcre(b1, 0.25)) < 1e-6, fmtNumber(pv / one[0].netAcres, 0, "$") + "/ac");

  console.log(failures ? `\n${failures} check(s) FAILED` : "\nCarry value tables: all checks passed");
  process.exit(failures ? 1 : 0);
}
main().catch((e) => { console.error(e); process.exit(1); });
