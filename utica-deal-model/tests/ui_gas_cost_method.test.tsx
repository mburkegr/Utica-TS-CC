/**
 * Gas and NGL cost method on the page. A new deal starts on split fees; a deal
 * saved before them (an archived deal or a working draft without the method)
 * keeps the original combined-diff method and its value. The Costs & Taxes
 * switch changes the columns and the Pricing gas diff label, and a run on the
 * page gives the engine's figures for the method shown.
 */
import "global-jsdom/register";
import React from "react";
import { render, screen, fireEvent, waitFor } from "@testing-library/react";
import { App } from "../ui/App";
import { initialState } from "../ui/state/defaults";
import { makeArchivedDeal, inputsFromArchive } from "../ui/adapters/archive";
import { prepareRun } from "../ui/adapters/prepareRun";
import { runDeal } from "../engine/index";
import { fmtPct } from "../ui/format/format";
import { deck, lib } from "./adapters";
import { loadJson, toDealInputs, toSlotInputs, type Frame } from "./harness";

const data = { typeCurves: lib, priceDeck: deck };
let failures = 0;
const check = (n: string, ok: boolean, d = "") => { console.log(`  ${ok ? "PASS" : "FAIL"}  ${n}${d ? "  (" + d + ")" : ""}`); if (!ok) failures++; };
const navTab = (label: string) => [...document.querySelectorAll(".rail nav .tab")].find((b) => b.textContent === label) as HTMLElement;
const heads = () => [...document.querySelectorAll(".slot-table thead th")].map((th) => th.textContent ?? "");

async function main() {
  console.log("\nGas and NGL cost method (page)");
  const st0 = initialState(deck);
  check("a new deal starts on split fees, with the chart's rates on new slots", st0.inputs.deal.gasCostMethod === "split_fees"
    && st0.inputs.slots.every((s) => s.upstreamGpFee === 1.4 && s.gasTransportFee === 0.45 && s.gasDiff === -0.4 && s.nglOpex === 6));

  // A golden-case deal as saved before the method existed: no method, no fee fields.
  const L0 = loadJson("C11", "L00_inputs.json");
  const inputs = { deal: toDealInputs(L0.run_deal_inputs_after_app_preprocessing), slots: toSlotInputs(L0.model_slot_df_after_app_preprocessing as Frame) };
  const saved = makeArchivedDeal("Before fees", inputs, st0.ui);
  delete (saved.inputs.deal as { gasCostMethod?: unknown }).gasCostMethod;
  const back = inputsFromArchive(saved, deck);
  check("an archived deal saved before the split keeps the original method", back.deal.gasCostMethod === "combined_diff");
  const irrOf = (i: typeof inputs) => { const p = prepareRun(i, st0.ui); return runDeal(p.slots, p.deal, data).irr; };
  check("and its IRR is unchanged by the fee defaults it picks up on load", irrOf(back) === irrOf(inputs), `${irrOf(back)} vs ${irrOf(inputs)}`);
  const asSplit = irrOf({ ...back, deal: { ...back.deal, gasCostMethod: "split_fees" } });
  check("(switching that deal to split fees does move it: the check could fail)", asSplit !== irrOf(inputs));

  // On the page: an old deal (no method) shows the original columns; the switch changes them.
  render(<App data={data} initial={{ ...st0, inputs }} restoreDraft={false} />);
  navTab("Costs & Taxes").click();
  await waitFor(() => document.querySelector(".slot-table"));
  check("a deal with no method shows the original gas and NGL opex columns", heads().includes("Gas Opex ($/residue Mcf)") && !heads().some((h) => /G&P/.test(h)), heads().join(" | "));
  const toggle = [...document.querySelectorAll("label.toggle")].find((l) => /Split G&P/.test(l.textContent ?? ""))!.querySelector("input")!;
  check("with its switch off", !toggle.checked);
  fireEvent.click(toggle);
  await waitFor(() => { if (!heads().some((h) => /Upstream G&P/.test(h))) throw new Error("not yet"); });
  check("switching on shows G&P, gas opex and transport by volume basis, and NGL T&F", ["Upstream G&P ($/WI wellhead Mcf)", "Gas Opex ($/WI wellhead Mcf)", "Gas Transport ($/WI residue Mcf)", "NGL T&F ($/WI recovered bbl)"].every((h) => heads().includes(h)), heads().join(" | "));
  const gpCol = heads().indexOf("Upstream G&P ($/WI wellhead Mcf)");
  const gpBox = document.querySelector(".slot-table tbody tr")?.children[gpCol]?.querySelector("input") as HTMLInputElement | undefined;
  check("slots saved without fees get zero fees, not blanks", !!gpBox && Number(gpBox.value) === 0, gpBox?.value);
  navTab("Pricing & NGL").click();
  await waitFor(() => document.querySelector(".slot-table"));
  check("the Pricing gas diff becomes basis to HH", heads().includes("Gas Diff to HH ($/Mcf)") && !heads().some((h) => /GP&T/.test(h)), heads().join(" | "));

  // A run on the page gives the engine's IRR under the method shown.
  fireEvent.click(screen.getByTestId("run-model"));
  await waitFor(() => screen.getByTestId("irr"), { timeout: 8000 });
  const expected = irrOf({ ...inputs, deal: { ...inputs.deal, gasCostMethod: "split_fees" }, slots: inputs.slots.map((s) => ({ ...s, upstreamGpFee: 0, gasTransportFee: 0 })) });
  check("the run uses split fees: the page IRR is the engine's for split fees", screen.getByTestId("irr").textContent === fmtPct(expected, 1), `${screen.getByTestId("irr").textContent} vs ${fmtPct(expected, 1)}`);

  if (failures) { console.log(`\n${failures} check(s) failed.`); process.exit(1); }
  console.log("\nGas and NGL cost method (page): all checks passed.");
}
main().then(() => process.exit(failures ? 1 : 0), (e) => { console.error(e); process.exit(1); });
