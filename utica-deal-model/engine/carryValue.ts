/**
 * Carry value per net acre at chosen discount rates: the $/acre bid a carry is
 * worth, and the carry worth a given $/acre. Read off existing engine runs;
 * nothing here changes how a deal is valued.
 *
 * What a carry is worth depends on its structure (the owner's call, 2026-12-03):
 *  - WI given up: the present value of the operating cash flow (revenue less
 *    severance/ad valorem and LOE, no capex) on the WI the carried party gets
 *    from first production. This is the "PV Offer" in the owner's Pinon Sundown
 *    workbook. Our WI drops by the carry % from production month 1 and our
 *    operating cash flow scales with WI, so the carried party's share is
 *    carry % x the operating profit of the same deal with no carry.
 *  - Cost carry: the present value of the D&C we pay on the seller's share
 *    (the engine's seller-carry D&C line).
 * Both are linear in the carry %, so one stream at a 100% carry serves every
 * level: value(c) = c x value(100%).
 *
 * Discounting follows Excel's XNPV, as the workbook does: each month's cash flow
 * is dated the first of its month and discounted by (1 + r)^(days / 365) back to
 * the effective date.
 */
import { runDeal, type EngineData } from "./deal";
import { applyForcing, applySensitivityValue, type SensitivityBases, type SensitivityCase } from "./sensitivities";
import type { MonthIndex } from "./months";
import type { CarryType } from "./types";

export interface CarryValueBasis {
  type: CarryType;
  effectiveMonth: MonthIndex;
  months: MonthIndex[];
  /** Positive $ per month at a 100% carry (the carried party's cash flow, or the D&C we carry). */
  unit: number[];
  /** Net acres of the included slots: the per-acre denominator, as in the workbook. */
  netAcres: number;
}

const dayOf = (m: MonthIndex) => Date.UTC(Math.floor(m / 12), m % 12, 1) / 86400000;

export function carryValueBasis(c: SensitivityCase, b: SensitivityBases, data: EngineData): CarryValueBasis {
  const type: CarryType = b.carrySensSetup?.type ?? "wi_given_up";
  const run = type === "cost"
    ? (() => { const k = applySensitivityValue(c, "carry", 1.0, b); return runDeal(k.slots, k.inputs, data); })()
    : (() => { const k = applyForcing(c, "carry_off"); return runDeal(k.slots, k.inputs, data); })();
  const rows = run.deal.rows;
  return {
    type,
    effectiveMonth: run.settings.effectiveDate,
    months: rows.map((m) => m.month),
    unit: rows.map((m) => (type === "cost" ? -m.slotSellerCarryCapex : m.slotOperatingProfit)),
    netAcres: run.slots.reduce((s, x) => s + (Number(x.prepared.netAcres) || 0), 0),
  };
}

/** Present value of a stream in the workbook's XNPV convention; rate null = undiscounted sum. */
export function xnpv(rate: number | null, months: MonthIndex[], cash: number[], effectiveMonth: MonthIndex): number {
  const d0 = dayOf(effectiveMonth);
  let pv = 0;
  for (let i = 0; i < months.length; i++) {
    const cf = cash[i];
    if (!cf) continue;
    pv += rate === null ? cf : cf / Math.pow(1 + rate, (dayOf(months[i]) - d0) / 365);
  }
  return pv;
}

/** $/net acre a 100% carry is worth at this rate (null = undiscounted). */
export function carryValuePerAcre(basis: CarryValueBasis, rate: number | null): number {
  return basis.netAcres > 0 ? xnpv(rate, basis.months, basis.unit, basis.effectiveMonth) / basis.netAcres : NaN;
}

/** The carry (decimal) worth `perAcre` $/net acre at this rate; null where the carry has no value. */
export function carryForValue(basis: CarryValueBasis, rate: number | null, perAcre: number): number | null {
  const v = carryValuePerAcre(basis, rate);
  return Number.isFinite(v) && v > 0 ? perAcre / v : null;
}

/** Discount rates: start, then six steps (seven levels, like the other carry tables). */
export function carryValueRates(startPct: number, stepPct: number): number[] {
  return Array.from({ length: 7 }, (_, i) => Math.round((startPct + stepPct * i) * 1e6) / 1e8);
}
