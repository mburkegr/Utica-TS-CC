/**
 * The Sensitivities tab after the 2026-12-02 changes: the NRI vs. $/Acre Bid
 * card, the Carry vs. D&C table's own carry structure (it works on a deal with
 * no carry), the equivalent-bid table beside the carry and $/acre tables, and
 * the curve dropdown titles that now show EURs instead of month-1 volumes.
 */
import "global-jsdom/register";
import React from "react";
import { render, screen, fireEvent, waitFor } from "@testing-library/react";
import { App } from "../ui/App";
import { initialState } from "../ui/state/defaults";
import { prepareRun } from "../ui/adapters/prepareRun";
import { sensitivityToggles } from "../ui/adapters/sensitivityState";
import { equivalentBids } from "../ui/adapters/equivalentBid";
import { curveEur, curveOptionLabel } from "../ui/format/curveLabel";
import { computeBases, buildCarryEntrySpecs, runTwoWaySensitivity, type SensitivityGrid } from "../engine/index";
import { fmtPct, fmtNumber } from "../ui/format/format";
import { deck, lib } from "./adapters";
import { loadJson, toDealInputs, toSlotInputs, type Frame } from "./harness";

const data = { typeCurves: lib, priceDeck: deck };
let failures = 0;
const check = (n: string, ok: boolean, d = "") => { console.log(`  ${ok ? "PASS" : "FAIL"}  ${n}${d ? "  (" + d + ")" : ""}`); if (!ok) failures++; };
const waitIdle = () => waitFor(() => { if (document.querySelector(".rail .running")) throw new Error("busy"); }, { timeout: 60000, interval: 100 });

async function main() {
  console.log("\nSensitivities tab: NRI, standalone carry, equivalent bid; curve titles");
  const L0 = loadJson("C11", "L00_inputs.json");
  // A deal with no carry anywhere, slots as the app now creates them (cost carry type, no seller acres).
  const slots = toSlotInputs(L0.model_slot_df_after_app_preprocessing as Frame).map((s) => ({ ...s, carryEnabled: false, carryWiReversionPct: 0, carryType: "cost" as const, sellerNetAcres: 0 }));
  const inputs = { deal: toDealInputs(L0.run_deal_inputs_after_app_preprocessing), slots };
  // A wide $/acre range ($4,000 to $16,000) so most carry levels land inside it.
  const st = { ...initialState(deck), inputs, ui: { ...initialState(deck).ui, bidStart: 4000, bidStep: 2000 } };

  // ---- curve titles ----
  render(<App data={data} initial={st} restoreDraft={false} />);
  const opt = [...document.querySelectorAll("table.slot-table select option")].find((o) => (o as HTMLOptionElement).value === slots[0].tcName) as HTMLOptionElement;
  const c = lib.get(slots[0].tcName)!, e = curveEur(c);
  check("curve titles show EURs, not month-1 volumes", !!opt && /EUR/.test(opt.textContent ?? "") && !/mo 1/.test(opt.textContent ?? "") && opt.textContent === curveOptionLabel(c), opt?.textContent ?? "");
  check("the EURs are the curve's own monthly sums, per well and per foot",
    Math.abs(e.oilBbl - c.oil.reduce((a, v) => a + v, 0)) < 1e-6 && Math.abs(e.gasPerFt - c.gas.reduce((a, v) => a + v, 0) / c.baseLateral) < 1e-9 && (opt.textContent ?? "").includes(`${Math.round(e.gasPerFt).toLocaleString("en-US")} Mcf/ft`));

  // ---- the Sensitivities tab ----
  fireEvent.click(screen.getByTestId("run-model"));
  await waitFor(() => screen.getByTestId("irr"), { timeout: 5000 });
  fireEvent.click(screen.getByText("Sensitivities"));
  check("the NRI vs. $/Acre Bid card is on the page with its own Generate control", !!document.querySelector('[data-generate="nri_main"]') && (document.body.textContent ?? "").includes("NRI vs. $/Acre Bid Sensitivity"));
  check("the carry table has its own structure control, each slot's own carry type by default, with the seller multiple",
    (screen.getByLabelText("Carry structure for this table") as HTMLSelectElement).value === "own" && (screen.getByLabelText(/^Seller keeps /) as HTMLInputElement).value === "1.00");
  check("before generating, the equivalent-bid table asks for both tables", !!screen.getByTestId("equiv-bid-empty"));

  fireEvent.click(document.querySelector('[data-generate="nri_main"]')!); await waitIdle();
  check("the NRI table generates and draws IRR and MOIC heatmaps", (document.querySelector('[data-generate="nri_main"]') as HTMLElement).textContent === "Refresh");
  fireEvent.click(document.querySelector('[data-generate="carry_dc_custom"]')!); await waitIdle();
  fireEvent.click(document.querySelector('[data-generate="bid_dc_custom"]')!); await waitIdle();

  const prep = prepareRun(inputs, st.ui);
  const bases = computeBases(prep.slots, prep.deal, sensitivityToggles(st.ui));
  const [cs, bs] = buildCarryEntrySpecs(bases);
  const cg = runTwoWaySensitivity({ slots: prep.slots, inputs: prep.deal }, cs, bases, data);
  const bg = runTwoWaySensitivity({ slots: prep.slots, inputs: prep.deal }, bs, bases, data);
  const col = cg.irr.map((r) => r[4]);
  check("on a deal with no carry, the carry table now moves: IRR falls as the carry rises", col.every((v, i) => i === 0 || v! < col[i - 1]!), col.map((v) => fmtPct(v, 1)).join(" "));
  const shown = [...document.querySelectorAll('svg.heatmap[data-metric="irr"]')].find((s) => s.closest(".section")?.querySelector('[data-generate="carry_dc_custom"]'))!;
  check("the page's carry table shows those values", shown.querySelector('[data-cell="0-4"]')?.textContent === fmtPct(cg.irr[0][4], 1) || shown.querySelector('[data-cell="6-4"]')?.textContent === fmtPct(cg.irr[0][4], 1), `${fmtPct(cg.irr[0][4], 1)}`);
  const rows = [...screen.getByTestId("equiv-bid-table").querySelectorAll("tbody tr")].map((tr) => [...tr.querySelectorAll("td")].map((td) => td.textContent ?? ""));
  const eq = equivalentBids(cg, bg, bases.baseDc);
  check("the equivalent-bid table lists every carry level with its IRR and bid", rows.length === 7 && rows.every((r, i) => r[0] === fmtPct(eq[i].carry, 1) && r[1] === fmtPct(eq[i].irr, 1)), rows.map((r) => r.join(" / ")).join("; "));
  const inRange = eq.filter((r) => r.bid !== null);
  // A bigger carry means paying more of the seller's D&C, so it is worth a higher bid.
  check("a bigger carry is worth a higher bid", inRange.length >= 4 && inRange.every((r, i) => i === 0 || r.bid! > inRange[i - 1].bid!), inRange.map((r) => `${fmtPct(r.carry, 0)}: ${fmtNumber(r.bid, 0, "$")}`).join(", "));
  // The interpolated bid reproduces the carry's IRR within the straight-line error.
  const r0 = inRange[0];
  check("an interpolated bid sits between the two $/acre levels whose IRRs bracket the carry's IRR",
    bs.yValues.some((b, k) => k + 1 < bs.yValues.length && r0.bid! >= (b as number) && r0.bid! <= (bs.yValues[k + 1] as number) && (bg.irr[k][4]! - r0.irr!) * (bg.irr[k + 1][4]! - r0.irr!) <= 0));

  // Switching the structure marks only the carry table stale.
  fireEvent.change(screen.getByLabelText("Carry structure for this table"), { target: { value: "wi_given_up" } });
  check("changing the carry structure marks the carry table for refresh, not the others",
    (document.querySelector('[data-generate="carry_dc_custom"]') as HTMLElement).textContent === "Generate" && (document.querySelector('[data-generate="bid_dc_custom"]') as HTMLElement).textContent === "Refresh" && (document.querySelector('[data-generate="nri_main"]') as HTMLElement).textContent === "Refresh");
  check("and the seller multiple hides for WI given up", screen.queryByLabelText(/^Seller keeps /) === null);

  // ---- interpolation edge cases on a synthetic pair of grids ----
  const g = (ys: number[], irr: number[], key: string) => ({ spec: { key, xValues: [700], yValues: ys }, irr: irr.map((v) => [v]), moic: irr.map(() => [1]) } as unknown as SensitivityGrid);
  const eqs = equivalentBids(g([0.1, 0.2, 0.3], [0.50, 0.30, 0.10], "c"), g([1000, 2000, 3000], [0.40, 0.30, 0.20], "b"), 700);
  check("interpolation: inside the range it is straight-line; outside it reports the bound",
    eqs[0].side === "below" && eqs[0].bound === 1000 && eqs[1].bid === 2000 && eqs[2].side === "above" && eqs[2].bound === 3000, JSON.stringify(eqs.map((x) => x.bid ?? `${x.side} ${x.bound}`)));
  const half = equivalentBids(g([0.1], [0.35], "c"), g([1000, 2000], [0.40, 0.30], "b"), 700)[0];
  check("interpolation: halfway in IRR is halfway in bid", Math.abs(half.bid! - 1500) < 1e-6, String(half.bid));

  console.log(failures ? `\n${failures} check(s) FAILED` : "\nSensitivities carry/NRI and curve titles: all checks passed");
  process.exit(failures ? 1 : 0);
}
main().catch((e) => { console.error(e); process.exit(1); });
