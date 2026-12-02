/**
 * UI integration test on a golden fixture (C11). The UI is populated with the
 * fixture inputs, the model is run by clicking Run Model, and the displayed
 * IRR / MOIC / table cells are asserted against the validated engine and the
 * Python fixture values.
 */
import "global-jsdom/register";
import React from "react";
import { render, screen, fireEvent, waitFor } from "@testing-library/react";
import { App } from "../ui/App";
import { initialState } from "../ui/state/defaults";
import { prepareRun } from "../ui/adapters/prepareRun";
import { fmtPct, fmtMultiple, fmtNumber } from "../ui/format/format";
import { runDeal, buildPeriodTable, computeBases, buildStandardSpecs, runTwoWaySensitivity, calcSlotEur } from "../engine/index";
import { deck, lib } from "./adapters";
import { loadJson, toDealInputs, toSlotInputs, type Frame } from "./harness";

const data = { typeCurves: lib, priceDeck: deck };
let failures = 0;
const check = (name: string, ok: boolean, detail = "") => { console.log(`  ${ok ? "PASS" : "FAIL"}  ${name}${detail ? "  (" + detail + ")" : ""}`); if (!ok) failures++; };

async function main() {
  const L0 = loadJson("C11", "L00_inputs.json"); const L10 = loadJson("C11", "L10_returns.json"); const L11 = loadJson("C11", "L11_reporting.json"); const L12 = loadJson("C11", "L12_sensitivities.json");
  const inputs = { deal: toDealInputs(L0.run_deal_inputs_after_app_preprocessing), slots: toSlotInputs(L0.model_slot_df_after_app_preprocessing as Frame) };
  const state = { ...initialState(deck), inputs };

  // Engine reference through the identical adapter path the UI uses.
  const prep = prepareRun(inputs, state.ui);
  const ref = runDeal(prep.slots, prep.deal, data);
  const q = buildPeriodTable(ref, "quarter");

  console.log("\nUI integration (C11 golden fixture)");
  render(<App data={data} initial={state} restoreDraft={false} />);
  fireEvent.click(screen.getByTestId("run-model"));
  await waitFor(() => screen.getByTestId("irr"), { timeout: 5000 });

  const irrText = screen.getByTestId("irr").textContent!;
  const moicText = screen.getByTestId("moic").textContent!;
  check("displayed IRR equals engine result", irrText === fmtPct(ref.irr, 1), `${irrText} vs ${fmtPct(ref.irr, 1)}`);
  check("displayed IRR matches Python fixture at display precision", irrText === fmtPct(L10.irr, 1), `${irrText} vs python ${fmtPct(L10.irr, 1)}`);
  check("displayed MOIC equals engine result (full life)", moicText === fmtMultiple(ref.moic), `${moicText} vs ${fmtMultiple(ref.moic)}`);
  check("displayed MOIC within 0.01x of the Python legacy-calendar fixture", Math.abs(parseFloat(moicText) - L10.moic) <= 0.01, `${moicText} vs python ${fmtMultiple(L10.moic)} (360-month calendar)`);
  check("top bar IRR mirrors the tile", screen.getByTestId("topbar-irr").textContent === irrText);
  check("payback tile rendered", /yrs/.test(screen.getByTestId("payback").textContent ?? ""), screen.getByTestId("payback").textContent ?? "");

  // Quarterly table: first column (Q4 26) total revenue and free cash flow vs engine and vs Python legacy column.
  const tables = document.querySelectorAll("table.period-table");
  const qTable = tables[0] as HTMLTableElement;
  const header = [...qTable.querySelectorAll("thead th")].map((h) => h.textContent);
  // C11 starts Oct 2026: quarters Q4 26 through Q4 29 (12, finishing 2029), then the eight years 2030-2037.
  check("quarterly-and-annual table: 13 quarters Q4 26 to Q4 29, then 2030 to 2037", header.length === 22 && header[1] === "Q4 26" && header[13] === "Q4 29" && header[14] === "2030" && header[21] === "2037", header.join("|"));
  const splitTh = [...qTable.querySelectorAll("thead th")].findIndex((h) => h.classList.contains("split"));
  check("a vertical divider sits between the last quarter and the first year", splitTh === 14 && [...qTable.querySelectorAll("tbody tr")].every((tr) => tr.children[14]?.classList.contains("split")), `divider at column ${splitTh}`);
  const yAll = buildPeriodTable(ref, "year"), y2030 = yAll.columns.findIndex((c) => c.label === "2030");
  const revRowQa = [...qTable.querySelectorAll("tbody tr")].find((tr) => tr.querySelector("td")?.textContent === "Total ($k)")!;
  check("the 2030 column is the engine's annual 2030 value", [...revRowQa.querySelectorAll("td")][14].textContent === fmtNumber(yAll.values.totalRevenueK[y2030], 1, "$"), [...revRowQa.querySelectorAll("td")][14].textContent ?? "");
  const dl = document.querySelector('[data-testid="downloads"]')!;
  check("Downloads sits under the summary with the email export, the deal log and the monthly detail", !!dl && /Email export/.test(dl.textContent ?? "") && /Deal log/.test(dl.textContent ?? "") && /Monthly production and cash-flow detail/.test(dl.textContent ?? "") && !!dl.querySelector('[data-testid="copy-export"]') && /Copy deal log/.test(dl.textContent ?? "") && /Copy monthly detail/.test(dl.textContent ?? ""));
  check("the charts are no longer on the Results tab", document.querySelectorAll("svg.tchart").length === 0);
  const rowByLabel = (label: string) => [...qTable.querySelectorAll("tbody tr")].find((tr) => tr.querySelector("td")?.textContent === label)!;
  const revRow = rowByLabel("Total ($k)") ?? rowByLabel("Total");
  const cells = revRow ? [...revRow.querySelectorAll("td")].slice(1).map((c) => c.textContent) : [];
  const pyQ = L11.legacy_python_golden.quarterly_table_numeric; const pyCol = pyQ.columns.indexOf("Q4 27"); const pyRow = pyQ.index.indexOf("Revenues - Total");
  const qi = q.columns.findIndex((c) => c.label === "Q4 27");
  check("Q4 27 total revenue cell equals engine and Python", cells[qi] === fmtNumber(q.values.totalRevenueK[qi], 1, "$") && cells[qi] === fmtNumber(pyQ.rows[pyRow][pyCol], 1, "$"), `${cells[qi]} vs python ${fmtNumber(pyQ.rows[pyRow][pyCol], 1, "$")}`);
  const annual = tables[1] as HTMLTableElement;
  const yHeader = [...annual.querySelectorAll("thead th")].map((h) => h.textContent);
  check("annual table runs through economic life", yHeader[1] === "2026" && Number(yHeader[yHeader.length - 1]) >= 2057, `${yHeader[1]}..${yHeader[yHeader.length - 1]}`);
  check("EUR table shows raw vs residue gas and pre- vs post-recovery NGL labels", /Raw Gas EUR\/ft \(Pre-Shrink\)/.test(document.body.textContent ?? "") && /Residue Gas EUR\/ft \(Post-Shrink\)/.test(document.body.textContent ?? "") && /NGL bbl\/ft \(Pre-Recovery\)/.test(document.body.textContent ?? "") && /Recovered NGL bbl\/ft \(Post-Recovery\)/.test(document.body.textContent ?? "") && !/theoretical/i.test(document.body.textContent ?? ""));

  // Full-cycle returns by slot on Results: one row per slot plus the whole deal
  const fcText = (attr: string, key: string) => document.querySelector(`[${attr}="${key}"]`)?.textContent ?? "";
  const fcRows = document.querySelectorAll('[data-testid="full-cycle-table"] tbody tr');
  check("full-cycle table has one row per slot plus the whole deal", fcRows.length === inputs.slots.length + 1, `${fcRows.length} rows`);
  check("full-cycle slot 1 IRR matches Python standalone fixture at display precision", fcText("data-full-cycle-irr", "1") === fmtPct(L10.standalone_slot_returns["1"].irr, 1), fcText("data-full-cycle-irr", "1"));
  check("full-cycle slot 1 shows its acquisition (30 ac x $7,000)", fcText("data-full-cycle-acq", "1") === "($210k)", fcText("data-full-cycle-acq", "1"));
  check("full-cycle whole-deal row repeats the headline IRR and MOIC", fcText("data-full-cycle-irr", "Whole deal") === irrText && fcText("data-full-cycle-moic", "Whole deal") === moicText, `${fcText("data-full-cycle-irr", "Whole deal")} vs ${irrText}`);

  const fcIrrBySlot = inputs.slots.map((sl) => fcText("data-full-cycle-irr", String(sl.slotId)));

  // Type-curve assumptions: one column per slot, values read from the run.
  const tca = document.querySelector('[data-testid="tc-assumptions"]') as HTMLTableElement;
  const tcaRow = (label: string) => [...tca.querySelectorAll(`[data-tc-row="${label}"] td`)].slice(1).map((c) => c.textContent);
  const tcaHeads = [...tca.querySelectorAll("thead th")].slice(1).map((h) => h.textContent);
  const eurs = calcSlotEur(ref);
  check("TC assumptions has one column per slot, headed by its unit", tcaHeads.join("|") === ref.slots.map((s) => s.prepared.daleUnitId).join("|"), tcaHeads.join("|"));
  check("TC assumptions carries the five groups and 26 rows", tca.querySelectorAll("tr.group").length === 5 && tca.querySelectorAll("tbody tr[data-tc-row]").length === 26);
  check("type curve, net acres, unit acres and bid are the values the run used",
    tcaRow("Type Curve").join("|") === ref.slots.map((s) => s.prepared.tcName).join("|")
      && tcaRow("Net Acres").join("|") === ref.slots.map((s) => fmtNumber(s.prepared.netAcres, 1, "", "", false)).join("|")
      && tcaRow("Unit Acres").join("|") === ref.slots.map((s) => fmtNumber(s.ownership.unitAcresFinal, 0, "", "", false)).join("|")
      && tcaRow("$/Acre Bid").join("|") === ref.slots.map((s) => fmtNumber(s.ownership.bidPriceFinal, 0, "$", "", false)).join("|"),
    `${tcaRow("Net Acres").join(", ")} | ${tcaRow("$/Acre Bid").join(", ")}`);
  check("oil and residue gas EUR per foot are the run's risked EURs", tcaRow("Oil EUR (bbl/ft)").join("|") === eurs.map((e) => fmtNumber(e.oilEurPerFt, 0, "", "", false)).join("|")
    && tcaRow("Residue Gas EUR (Mcf/ft, post-shrink)").join("|") === eurs.map((e) => fmtNumber(e.residueGasEurPerFt, 0, "", "", false)).join("|"), tcaRow("Residue Gas EUR (Mcf/ft, post-shrink)").join(", "));
  check("TC assumptions IRR matches the full-cycle table for every slot", tcaRow("IRR").join("|") === fcIrrBySlot.join("|") && fcIrrBySlot.every((t) => t !== ""), tcaRow("IRR").join(", "));

  // Standalone slot returns on the Development tab
  // The rail tab, not the "Development" group heading in the TC assumptions table.
  fireEvent.click([...document.querySelectorAll(".rail .tab")].find((t) => t.textContent?.startsWith("Development"))!);
  const st = document.querySelector('[data-standalone-irr="1"]')!.textContent;
  check("standalone slot 1 IRR equals fixture at display precision", st === fmtPct(L10.standalone_slot_returns["1"].irr, 1), `${st}`);

  // Type-curve dropdown: numbered curves by their leading number (2 before 10), then named curves alphabetically.
  const tcValues = [...document.querySelector(".slot-table select")!.querySelectorAll("option")].map((o) => o.value).filter(Boolean);
  const num = (v: string) => { const m = /^(\d+)_/.exec(v); return m ? Number(m[1]) : null; };
  const firstNamed = tcValues.findIndex((v) => num(v) === null);
  const numbered = tcValues.slice(0, firstNamed).map((v) => num(v)!), named = tcValues.slice(firstNamed);
  check("type-curve dropdown lists numbered curves in numeric order, then named curves alphabetically",
    tcValues.length === lib.size && firstNamed > 0 && named.every((v) => num(v) === null) && numbered.every((n, i) => i === 0 || numbered[i - 1] <= n)
      && named.every((v, i) => i === 0 || named[i - 1].localeCompare(v, undefined, { sensitivity: "base" }) <= 0),
    `${tcValues.slice(0, 4).join(", ")} ... ${tcValues.slice(firstNamed - 1, firstNamed + 2).join(", ")}`);
  check("Development standalone IRR equals the full-cycle table for every slot", inputs.slots.every((sl, i) => fcIrrBySlot[i] !== "" && document.querySelector(`[data-standalone-irr="${sl.slotId}"]`)!.textContent === fcIrrBySlot[i]), fcIrrBySlot.join(" | "));

  // Sensitivity: generate dc_main and compare the rendered base cell with the engine grid and the fixture grid
  fireEvent.click(screen.getByText("Sensitivities"));
  fireEvent.click(document.querySelector('[data-generate="dc_main"]')!);
  await waitFor(() => { if (!document.querySelector('svg.heatmap[data-metric="irr"]')) throw new Error("waiting"); }, { timeout: 15000 });
  const bases = computeBases(prep.slots, prep.deal, {}); const spec = buildStandardSpecs(bases, prep.deal, {}).find((s) => s.key === "dc_main")!;
  const grid = runTwoWaySensitivity({ slots: prep.slots, inputs: prep.deal }, spec, bases, data);
  const dividers = [...document.querySelectorAll("[data-group-divider]")].map((d) => d.getAttribute("data-group-divider"));
  check("Sensitivities has dividers before the carry section and before the charts", dividers.join("|") === "Carry and entry sensitivities|Charts", dividers.join("|"));
  check("the cash flow and production charts are on the Sensitivities tab, after the Charts divider",
    document.querySelectorAll("svg.tchart").length === 2 && !!document.querySelector('[data-group-divider="Charts"]')!.compareDocumentPosition(document.querySelector("svg.tchart")!) && (document.querySelector('[data-group-divider="Charts"]')!.compareDocumentPosition(document.querySelector("svg.tchart")!) & 4) !== 0);
  const cell = document.querySelector('svg.heatmap[data-metric="irr"] [data-cell="4-4"]')!.textContent!;
  const pyCell = L12.grids.dc_main.irr.rows[4][4];
  check("heatmap base cell equals engine grid", cell === fmtPct(grid.irr[4][4], 1), `${cell} vs ${fmtPct(grid.irr[4][4], 1)}`);
  check("heatmap base cell within 0.1% of Python fixture (legacy calendar)", Math.abs(parseFloat(cell) / 100 - pyCell) < 0.001, `${cell} vs python ${fmtPct(pyCell, 2)}`);
  check("inputs unchanged by run and sensitivity (immutability)", JSON.stringify(inputs) === JSON.stringify({ deal: toDealInputs(L0.run_deal_inputs_after_app_preprocessing), slots: toSlotInputs(L0.model_slot_df_after_app_preprocessing as Frame) }));
  console.log(failures ? `\n${failures} UI check(s) FAILED` : "\nUI integration: all checks passed");
  process.exit(failures ? 1 : 0);
}
main().catch((e) => { console.error(e); process.exit(1); });
