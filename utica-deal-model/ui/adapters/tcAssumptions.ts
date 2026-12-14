/**
 * Rows of the type-curve assumptions table, shared by the Results table and the
 * deal log: raw values per slot, read from the run, plus each row's display
 * formatter. Nothing is recomputed here.
 */
import type { DealResult, FullCycleSummary, SlotEur } from "../../engine/index";
import { monthToIso, EUR_LABELS } from "../../engine/index";
import type { TcAssumptionRow } from "../format/csv";
import { unitIdOnly, type SlotNames } from "../format/slotName";
import { fmtNumber, fmtPct, fmtMultiple, fmtMonth } from "../format/format";

/** "Cost carry 50% of seller (80 ac)", "WI given up 20%" or "None"; the percent is the prepared fraction. */
function carryLabel(p: DealResult["slots"][number]["prepared"]): string {
  if (!p.carryEnabled || p.carryWiReversionPct <= 0) return "None";
  const pc = fmtPct(Math.min(1, p.carryWiReversionPct), 0);
  return p.carryType === "cost" ? `Cost carry ${pc} of seller (${fmtNumber(p.sellerNetAcres, 1, "", "", false)} ac)` : `WI given up ${pc}`;
}

export function buildTcAssumptions(r: DealResult, eur: SlotEur[], perSlot: Record<number, FullCycleSummary | null> | null, names: SlotNames = unitIdOnly): { heads: { id: number; unit: string }[]; rows: TcAssumptionRow[] } {
  type V = string | number | null;
  const money = (d: number) => (x: V) => fmtNumber(x as number | null, d, "$", "", false);
  const num = (d: number) => (x: V) => fmtNumber(x as number | null, d, "", "", false);
  const pct = (d: number) => (x: V) => fmtPct(x as number | null, d);
  const split = r.globals.gasCostMethod === "split_fees";
  const rows: TcAssumptionRow[] = [
    { group: "Development" },
    { label: "Type Curve", values: r.slots.map((s) => s.prepared.tcName), show: (v) => String(v) },
    { label: "Gross Wells", values: r.slots.map((s) => s.prepared.grossWells), show: num(2) },
    { label: "Net Acres", values: r.slots.map((s) => s.prepared.netAcres), show: num(1) },
    { label: "Unit Acres", values: r.slots.map((s) => s.ownership.unitAcresFinal), show: num(0) },
    { label: "% Unitized", values: r.slots.map((s) => s.prepared.pctUnitized), show: pct(0) },
    { label: "Spud Month", values: r.slots.map((s) => monthToIso(s.prepared.spudMonth)), show: (v) => fmtMonth(String(v)) },
    { label: "Flowback Delay (months)", values: r.slots.map((s) => s.prepared.flowbackDelay), show: num(0) },
    { label: "Lateral Length (ft)", values: r.slots.map((s) => s.prepared.lateralLength), show: num(0) },
    { label: "Carry", values: r.slots.map((s) => carryLabel(s.prepared)), show: (v) => String(v) },
    { label: "Dale Promote", values: r.slots.map((s) => (s.prepared.dalePromote ? "Yes" : "No")), show: (v) => String(v) },
    { group: "Production" },
    { label: "TC Risk", values: r.slots.map((s) => s.prepared.tcRisk), show: pct(0) },
    { label: "NRI", values: r.slots.map((s) => s.prepared.netRevenueInterest), show: pct(1) },
    { label: "Gas Shrink %", values: eur.map((e) => e.gasShrinkFraction), show: pct(1) },
    { label: "Oil EUR (bbl/ft)", values: eur.map((e) => e.oilEurPerFt), show: num(0), title: EUR_LABELS.oilEurPerFt },
    { label: "Residue Gas EUR (Mcf/ft, post-shrink)", values: eur.map((e) => e.residueGasEurPerFt), show: num(0), title: EUR_LABELS.residueGasEurPerFt },
    { label: "NGL Yield (GPM)", values: r.slots.map((s) => s.prepared.nglYield), show: num(2) },
    { group: "Returns (individual full-cycle)" },
    { label: "IRR", values: r.slots.map((s) => perSlot?.[s.prepared.slotId]?.irr ?? null), show: pct(1) },
    { label: "MOIC", values: r.slots.map((s) => perSlot?.[s.prepared.slotId]?.moic ?? null), show: (v) => fmtMultiple(v as number | null) },
    { group: "Economics" },
    { label: "D&C ($/ft)", values: r.slots.map((s) => s.prepared.dcCosts), show: money(0) },
    { label: "$/Acre Bid", values: r.slots.map((s) => s.ownership.bidPriceFinal), show: money(0) },
    { label: "Oil Diff ($/bbl)", values: r.slots.map((s) => s.prepared.oilDiff), show: money(2) },
    { label: split ? "Gas Diff to HH ($/Mcf)" : "Gas Diff incl. GP&T ($/Mcf)", values: r.slots.map((s) => s.prepared.gasDiff), show: money(2) },
    { group: "Operating Costs" },
    { label: "Oil Opex ($/bbl)", values: r.slots.map((s) => s.prepared.oilOpexBbl), show: money(2) },
    ...(split ? [{ label: "Upstream G&P ($/wellhead Mcf)", values: r.slots.map((s) => s.prepared.upstreamGpFee), show: money(2) }] : []),
    { label: split ? "Gas Opex ($/wellhead Mcf)" : "Gas Opex ($/residue Mcf)", values: r.slots.map((s) => s.prepared.gasOpexMcf), show: money(2) },
    ...(split ? [{ label: "Gas Transport ($/residue Mcf)", values: r.slots.map((s) => s.prepared.gasTransportFee), show: money(2) }] : []),
    { label: split ? "NGL T&F ($/recovered bbl)" : "NGL Opex ($/bbl, pre-recovery)", values: r.slots.map((s) => s.prepared.nglOpex), show: money(2) },
    { label: "Fixed LOE ($/well/month)", values: r.slots.map((s) => s.prepared.fixedLoe), show: money(0) },
  ];
  const heads = r.slots.map((s) => ({ id: s.prepared.slotId, unit: names(s.prepared.slotId, s.prepared.daleUnitId) }));
  return { heads, rows };
}
