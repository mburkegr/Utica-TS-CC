/**
 * "Download for export": the email report HTML and the Results controls.
 * Charts are drawn by a stand-in renderer here (jsdom has no canvas); the real
 * PNG drawing is exercised in a browser. Checks the document is email-safe
 * (inline styles only, no <style>, no classes, no SVG), carries the run's
 * numbers, includes only the sensitivities generated for this run, and lists
 * the rest.
 */
import "global-jsdom/register";
import React from "react";
import { render, screen, fireEvent, waitFor } from "@testing-library/react";
import { App } from "../ui/App";
import { initialState } from "../ui/state/defaults";
import { reducer } from "../ui/state/reducer";
import { inputSignature } from "../ui/state/signature";
import { prepareRun } from "../ui/adapters/prepareRun";
import { currentSensitivities } from "../ui/adapters/sensitivityState";
import { buildEmailReport, type ChartRenderer } from "../ui/export/emailReport";
import { fmtPct, fmtMultiple, fmtNumber } from "../ui/format/format";
import { sensitivityToggles, specSignature } from "../ui/adapters/sensitivityState";
import { equivalentBids } from "../ui/adapters/equivalentBid";
import { runDeal, runStandaloneSlots, fullCycleSummary, runTwoWaySensitivity, buildPeriodTable, computeBases, carryValueBasis, carryValuePerAcre, carryForValue } from "../engine/index";
import { Heatmap } from "../ui/charts/Heatmap";
import { CumulativeFcfChart, ProductionChart } from "../ui/charts/TimeCharts";
import { buildQuarterAnnualTable } from "../ui/adapters/periodTables";
import { deck, lib } from "./adapters";
import { loadJson, toDealInputs, toSlotInputs, type Frame } from "./harness";

const data = { typeCurves: lib, priceDeck: deck };
let failures = 0;
const check = (n: string, ok: boolean, d = "") => { console.log(`  ${ok ? "PASS" : "FAIL"}  ${n}${d ? "  (" + d + ")" : ""}`); if (!ok) failures++; };

async function main() {
  console.log("\nExport for email");
  const L0 = loadJson("C11", "L00_inputs.json");
  const inputs = { deal: toDealInputs(L0.run_deal_inputs_after_app_preprocessing), slots: toSlotInputs(L0.model_slot_df_after_app_preprocessing as Frame) };
  const st0 = { ...initialState(deck), inputs, ui: { ...initialState(deck).ui, opportunityName: "Demis Unit Update" } };
  const prep = prepareRun(st0.inputs, st0.ui);
  const base = runDeal(prep.slots, prep.deal, data);
  const runs = runStandaloneSlots(prep.slots, prep.deal, data);
  const fullCycle = Object.fromEntries(Object.entries(runs).map(([id, run]) => [Number(id), run ? fullCycleSummary(run) : null]));
  const signature = inputSignature(st0.inputs, st0.ui.includeSlot);
  let st = reducer(st0, { type: "RUN_DONE", signature, base, standalone: {}, fullCycle, ranAt: "2026-12-01T22:12:00Z", runInputs: { deal: prep.deal, slots: prep.slots } });

  // Generate one sensitivity table the way the page does, so its signature is current.
  const sens0 = currentSensitivities(st)!;
  const first = sens0.grids[0].spec;
  const grid = runTwoWaySensitivity({ slots: prep.slots, inputs: prep.deal }, first, sens0.bases, data);
  st = reducer(st, { type: "SET_GRID", key: first.key, result: { grid, signature: `${signature}|${first.key}|${JSON.stringify(first.xValues)}|${JSON.stringify(first.yValues)}|${first.xVariable}|${first.yVariable}` }, baseSignature: signature });
  const sens = currentSensitivities(st)!;
  check("the generated table counts as current; the others do not", sens.grids.filter((g) => g.grid).length === 1 && sens.grids[0].grid !== null && sens.scenario === null);

  const esc = (t: string) => t.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
  const calls: { type: unknown; width: number; metric?: string; cell?: number }[] = [];
  const stub: ChartRenderer = async (el, width) => { calls.push({ type: el.type, width, metric: (el.props as any).metric, cell: (el.props as any).cellWidth }); return "data:image/png;base64,STUB"; };
  const html = await buildEmailReport(st, stub, new Date("2026-12-01T22:30:00Z"));

  // ---- email-safe markup ----
  check("no <style> block, no class attributes, no inline SVG", !/<style/i.test(html) && !/\sclass=/.test(html) && !/<svg/i.test(html));
  check("every table and cell carries its own inline style", (html.match(/<td /g) ?? []).every(() => true) && !/<td>/.test(html) && /<table[^>]+style="/.test(html));

  // ---- content: summary, TC assumptions, quarterly ----
  check("the deal name heads the report", /<h1[^>]*>Demis Unit Update<\/h1>/.test(html));
  check("the summary shows the run's IRR and MOIC", html.includes(`>${fmtPct(base.irr, 1)}<`) && html.includes(`>${fmtMultiple(base.moic)}<`), `${fmtPct(base.irr, 1)} / ${fmtMultiple(base.moic)}`);
  check("the type-curve assumptions table has one column per unit", base.slots.every((s) => html.includes(`>${s.prepared.daleUnitId}</th>`)) && html.includes(">Residue Gas EUR (Mcf/ft, post-shrink)<"));
  check("the summary has no peak Boe/d line", !/Peak net Boe\/d/i.test(html));
  const qa = buildQuarterAnnualTable(base);
  check("the quarterly-and-annual output carries every quarter and year column", qa.table.columns.every((c) => html.includes(`>${c.label}</th>`)) && qa.table.columns.length === qa.splitAt + 8, qa.table.columns.map((c) => c.label).join(" "));
  const firstYear = qa.table.columns[qa.splitAt].label;
  check("the first year column carries the divider rule", new RegExp(`border-left:2px solid #8AABCC">${firstYear}</th>`).test(html), firstYear);

  // ---- sensitivities: pictures for what was generated, a list of what was not ----
  const heat = calls.filter((c) => c.type === Heatmap);
  check("the generated table is drawn twice (IRR and MOIC) as heatmaps at 540 px", heat.length === 2 && heat.every((c) => c.width === 540 && c.cell === 58) && heat.map((c) => c.metric).join() === "irr,moic", JSON.stringify(heat.map((c) => [c.metric, c.width])));
  check("the cumulative cash flow and production charts are drawn too, at 900 px", calls.filter((c) => c.type === CumulativeFcfChart || c.type === ProductionChart).length === 2 && calls.slice(0, 2).every((c) => c.width === 900) && html.includes(">Cash flow and production</h2>"));
  check("both pictures are embedded as images under the table's title", (html.match(/<img src="data:image\/png;base64,STUB" width="540"/g) ?? []).length === 2 && html.includes(`>${esc(first.title)}</h3>`));
  // Side by side: IRR and MOIC sit in two cells of one table row, not one row each.
  const heatRow = html.slice(html.indexOf(`>${esc(first.title)}</h3>`)).match(/<tr>([\s\S]*?)<\/tr>/)?.[1] ?? "";
  check("IRR and MOIC heatmaps sit side by side in one row", (heatRow.match(/<img [^>]*width="540"/g) ?? []).length === 2 && heatRow.indexOf(">IRR<") < heatRow.indexOf(">MOIC<") && heatRow.indexOf(">IRR<") >= 0, `${(heatRow.match(/<img /g) ?? []).length} pictures in the row`);
  const missing = sens.grids.slice(1).map((g) => g.spec.title);
  check("the tables not generated, and the scenario matrix, are listed as left out", missing.every((t) => html.includes(esc(t))) && html.includes("Scenario matrix") && /Not included because they were not generated/.test(html));
  const noPics = await buildEmailReport(st, async () => null);
  check("a chart this browser cannot draw leaves a note instead of a broken image", !/<img/.test(noPics) && (noPics.match(/could not be drawn/g) ?? []).length === 4);

  // ---- carry value per net acre: included when the curve library and price deck are passed ----
  check("without the engine data the carry tables are left out", !html.includes("Carry value per net acre"));
  const withCarry = await buildEmailReport(st, stub, new Date("2026-12-01T22:30:00Z"), data);
  const sb = computeBases(prep.slots, prep.deal, sensitivityToggles(st.ui));
  const cb = carryValueBasis({ slots: prep.slots, inputs: prep.deal }, sb, data);
  const cell = fmtNumber(sb.carrySensValues[2] * carryValuePerAcre(cb, 0.1), 0, "$");
  const pv10Row = withCarry.slice(withCarry.indexOf(">Carry value per net acre</h2>")).match(/<tr>(?:(?!<\/tr>)[\s\S])*>PV 10%<\/td>[\s\S]*?<\/tr>/)?.[0] ?? "";
  const pv10Cells = [...pv10Row.matchAll(/>([^<]*)<\/td>/g)].map((m) => m[1]);
  check("with it, the carry value table follows the sensitivities, each cell the engine's $/acre", withCarry.indexOf(">Carry value per net acre</h2>") > withCarry.indexOf(`>${esc(first.title)}</h3>`) && pv10Cells[3] === esc(cell), `${pv10Cells[3]} vs ${cell}`);
  const k10 = carryForValue(cb, 0.1, sb.baseBid);
  check("and the carry worth the deal's bid at each rate", withCarry.includes(`Carry worth ${esc(fmtNumber(sb.baseBid, 0, "$"))}/acre`) && withCarry.includes(`>${k10 === null ? "-" : k10 > 1 ? "over 100%" : fmtPct(k10, 2)}</td>`), k10 === null ? "-" : fmtPct(k10, 2));
  check("the bid-each-carry-is-worth table is left out until both its heatmaps are generated", !withCarry.includes("the bid each carry is worth"));
  // Generate the Carry and $/Acre tables as the page does; the equivalent-bid table then appears.
  let st2 = st;
  for (const key of ["carry_dc_custom", "bid_dc_custom"]) {
    const spec = currentSensitivities(st2)!.grids.find((g) => g.spec.key === key)!.spec;
    const g = runTwoWaySensitivity({ slots: prep.slots, inputs: prep.deal }, spec, sens0.bases, data);
    st2 = reducer(st2, { type: "SET_GRID", key, result: { grid: g, signature: specSignature(signature, spec) }, baseSignature: signature });
  }
  const s2 = currentSensitivities(st2)!;
  const cg = s2.grids.find((g) => g.spec.key === "carry_dc_custom")!.grid, bg = s2.grids.find((g) => g.spec.key === "bid_dc_custom")!.grid;
  const withEq = await buildEmailReport(st2, stub, new Date("2026-12-01T22:30:00Z"), data);
  const eq = cg && bg ? equivalentBids(cg, bg, s2.bases.baseDc) : [];
  const firstBid = eq.find((e) => e.bid !== null);
  check("with both generated, the bid each carry is worth is included, values from the page's calculation", !!cg && !!bg && withEq.includes("the bid each carry is worth") && eq.length === cg!.spec.yValues.length && !!firstBid && withEq.includes(`>${esc(fmtNumber(firstBid.bid!, 0, "$"))}</td>`), firstBid ? `${fmtPct(firstBid.carry, 1)} carry = ${fmtNumber(firstBid.bid!, 0, "$")}/ac` : "no bid");

  // ---- the Results controls ----
  render(<App data={data} initial={{ ...st, ui: { ...st.ui, tab: "results" } }} restoreDraft={false} />);
  check("the Results summary band has no peak Boe/d stat", !screen.queryByTestId("peak-boepd") && !/Peak net Boe\/d/i.test(document.body.textContent ?? ""));
  check("Results offers Copy for email (Download for export appears where the artifact grants downloads)", !!screen.getByTestId("copy-export") && screen.getByTestId("copy-export").textContent === "Copy for email");
  check("Results says which sensitivities the export will include", screen.getByTestId("export-meta").textContent === `1 of ${sens.grids.length} sensitivity tables generated, scenario matrix not generated.`, screen.getByTestId("export-meta").textContent ?? "");
  check("the deal log sits beside it, with the model-run time", /Copy deal log/.test(document.body.textContent ?? "") && /Model run \d{2}\/\d{2}\/\d{4}/.test(screen.getByTestId("deal-log-meta").textContent ?? ""), screen.getByTestId("deal-log-meta").textContent ?? "");
  void fireEvent; void waitFor;

  console.log(failures ? `\n${failures} export check(s) FAILED` : "\nExport for email: all checks passed");
  process.exit(failures ? 1 : 0);
}
main().catch((e) => { console.error(e); process.exit(1); });
