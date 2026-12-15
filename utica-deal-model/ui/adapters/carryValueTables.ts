/**
 * The carry tables from the Sensitivities tab as plain text rows, for the email
 * export: "Carry value per net acre" (the $/acre each carry level is worth at
 * each discount rate, and the carry worth a chosen $/acre) and, when both carry
 * heatmaps were generated for the run, "the bid each carry is worth".
 * Built from the inputs the model last ran with, so the export matches the run.
 */
import type { EngineData, CarryType } from "../../engine/index";
import { computeBases, carryValueBasis, carryValuePerAcre, carryForValue, carryValueRates } from "../../engine/index";
import type { AppState } from "../state/types";
import { sensitivityToggles, currentSensitivities } from "./sensitivityState";
import { equivalentBids } from "./equivalentBid";
import { fmtNumber, fmtPct } from "../format/format";

export interface TextTable { head: string[]; rows: string[][] }
export interface CarryTables { note: string; value: TextTable; match: TextTable; equivalent: TextTable | null }

export const carryRateLabel = (r: number | null) => (r === null ? "Undiscounted" : `PV ${fmtNumber(r * 100, Math.round(r * 1000) % 10 ? 1 : 0)}%`);

/** What the carry value tables measure, for the chosen structure. */
export function carryValueStructureNote(type: CarryType | "own" | undefined, sellerMultiple: number): string {
  if (type === "cost") return `Cost carry: the present value of the D&C we pay on the seller's share (seller keeps ${fmtNumber(sellerMultiple, 2)}x our net acres where a slot has none entered).`;
  if (type === "wi_given_up") return "WI given up: the present value of the operating cash flow (revenue less taxes and LOE, no capex) on the WI the carried party gets from first production, as in a PV Offer.";
  return `Each slot by its own carry type, as Run Model applies it: only slots with carry on in the deal are carried (every slot if none is). A cost-carry slot adds the D&C we pay on its seller's share (its seller net acres, otherwise ${fmtNumber(sellerMultiple, 2)}x our net acres); a WI-given-up slot adds the operating cash flow (revenue less taxes and LOE, no capex) on the WI the carried party gets from first production.`;
}

export function buildCarryTables(state: AppState, data: EngineData): CarryTables | null {
  const run = state.results.runInputs;
  if (!state.results.base || !run || run.slots.length === 0) return null;
  const ui = state.ui;
  const toggles = sensitivityToggles(ui);
  const bases = computeBases(run.slots, run.deal, toggles);
  let basis;
  try { basis = carryValueBasis({ slots: run.slots, inputs: run.deal }, bases, data); } catch { return null; }
  const rates: (number | null)[] = [null, ...carryValueRates(ui.carryPvStartPct ?? 5, ui.carryPvStepPct ?? 2.5)];
  const levels = bases.carrySensValues;
  const target = ui.carryPvMatchBid ?? bases.baseBid;
  const note = `${carryValueStructureNote(toggles.carrySensType, toggles.carrySensSellerMultiple)} Per net acre on the deal's ${fmtNumber(basis.netAcres, 1)} net acres, discounted to the effective date as Excel's XNPV does.`;

  const value: TextTable = {
    head: ["$/acre the carry is worth", ...levels.map((c) => `${fmtPct(c, 1)} carry`)],
    rows: rates.map((r) => { const v = carryValuePerAcre(basis, r); return [carryRateLabel(r), ...levels.map((c) => fmtNumber(c * v, 0, "$"))]; }),
  };
  const match: TextTable = {
    head: [`Carry worth ${fmtNumber(target, 0, "$")}/acre`, "Carry", "Value of a 100% carry"],
    rows: rates.map((r) => { const k = carryForValue(basis, r, target); return [carryRateLabel(r), k === null ? "-" : k > 1 ? "over 100%" : fmtPct(k, 2), `${fmtNumber(carryValuePerAcre(basis, r), 0, "$")}/ac`]; }),
  };

  // The bid each carry is worth: only when both carry tables are current for this run.
  const sens = currentSensitivities(state);
  const cg = sens?.grids.find((g) => g.spec.key === "carry_dc_custom")?.grid, bg = sens?.grids.find((g) => g.spec.key === "bid_dc_custom")?.grid;
  const equivalent: TextTable | null = sens && cg && bg ? {
    head: ["Carry", "IRR (carry, $1/acre)", "Equivalent $/acre bid"],
    rows: equivalentBids(cg, bg, sens.bases.baseDc).map((e) => [fmtPct(e.carry, 1), fmtPct(e.irr, 1),
      e.bid !== null ? fmtNumber(e.bid, 0, "$") : e.side === "above" ? `above ${fmtNumber(e.bound, 0, "$")}` : e.side === "below" ? `below ${fmtNumber(e.bound, 0, "$")}` : "-"]),
  } : null;
  return { note, value, match, equivalent };
}
