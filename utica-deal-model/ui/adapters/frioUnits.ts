/**
 * Frio units tagged into the Deal Model. Each tagged unit is one slot, made
 * from the unit's TenOaks figures (gis/frioUnits.ts) and linked to it by
 * `frioUnitId`; its status sets how many of the unit's wells the slot drills.
 *
 *   Standard  every well still to drill (all but the producing ones)
 *   Risked    those wells x the risked factor (default 50%): capital,
 *             production and costs scale together, like a chance of development
 *   No value  no wells: the unit's acres stay in the deal at their bid, and
 *             nothing is developed on them
 *
 * The slot stays included in every case, so the acres and their acquisition
 * cost are always in the deal. Status only writes `grossWells`; every other
 * slot field stays the user's to edit after the unit is tagged.
 *
 * UI only: these are ordinary slot inputs, run by the unchanged engine.
 */
import type { SlotInput } from "../../engine/index";
import type { FrioUnitInfo } from "../../gis/index";
import type { FrioStatus, FrioSetup } from "../state/types";
import { defaultSlot, DEFAULT_RISKED_FACTOR } from "../state/defaults";

export { DEFAULT_RISKED_FACTOR };

export const FRIO_STATUS_ORDER: readonly FrioStatus[] = ["standard", "risked", "no_value"];
export const FRIO_STATUS_LABELS: Record<FrioStatus, string> = { standard: "Standard", risked: "Risked", no_value: "No value" };
export const FRIO_STATUS_HELP: Record<FrioStatus, string> = {
  standard: "Good to go: every well still to drill",
  risked: "Wells to drill x the risked factor",
  no_value: "No value or minimal value: acres stay in the deal at their bid, no wells",
};

/** Gross wells the slot drills for a unit at a status. */
export function frioWells(status: FrioStatus, info: Pick<FrioUnitInfo, "wellsToDrill">, riskedFactor: number): number {
  if (status === "no_value") return 0;
  return status === "risked" ? info.wellsToDrill * riskedFactor : info.wellsToDrill;
}

/**
 * A new slot for a tagged unit: TenOaks' gross and net acres at 100% unitized
 * (so the slot's WI is TenOaks' pooled WI), the unit's lease NRI, its average
 * lateral and the type curve of the area it sits in. Fields the unit does not
 * supply keep the model's slot defaults, as does anything missing from the
 * unit (no lateral filed: the default lateral; no area: no type curve, which
 * the run reports).
 */
export function slotFromFrioUnit(info: FrioUnitInfo, slotId: number, spud: string, status: FrioStatus, riskedFactor: number): SlotInput {
  const d = defaultSlot(slotId, spud);
  return {
    ...d, slotName: info.id, frioUnitId: info.id, frioStatus: status,
    tcName: info.tcName ?? "", grossWells: frioWells(status, info, riskedFactor),
    netAcres: info.netAcres, unitAcres: info.grossAcres, useCalcUnitAcres: false, pctUnitized: 1.0,
    netRevenueInterest: info.leaseNri ?? d.netRevenueInterest,
    lateralLength: info.avgLateralFt === null ? d.lateralLength : Math.round(info.avgLateralFt),
  };
}

/** A slot exactly as "Number of slots" makes it, never edited: dropped when the first Frio unit is tagged, so the deal is not left with blank slots. */
export function isUntouchedDefaultSlot(s: SlotInput): boolean {
  if (s.frioUnitId || s.tcName) return false;
  const d = defaultSlot(s.slotId, s.drillingSpudMonth) as unknown as Record<string, unknown>;
  const o = s as unknown as Record<string, unknown>;
  return [...new Set([...Object.keys(d), ...Object.keys(o)])].every((k) => d[k] === o[k] || (d[k] === undefined && o[k] === undefined));
}

/** One tagged unit: its slot, the figures it was made from, and its status. */
export interface FrioRow { slot: SlotInput; info: FrioUnitInfo; status: FrioStatus; /** The slot's WI as the engine computes it: net / unit acres x % unitized. */ wi: number }

/** Slots linked to a Frio unit, in slot order. A slot whose unit figures are missing is skipped. */
export function frioRows(slots: readonly SlotInput[], frio: FrioSetup): FrioRow[] {
  return slots.flatMap((slot) => {
    const info = slot.frioUnitId ? frio.units[slot.frioUnitId] : undefined;
    if (!info) return [];
    const wi = !slot.useCalcUnitAcres && slot.unitAcres > 0 ? (slot.netAcres / slot.unitAcres) * slot.pctUnitized : 0;
    return [{ slot, info, status: slot.frioStatus ?? "standard", wi }];
  });
}

export interface FrioTotals { units: number; grossAcres: number; netAcres: number; wellsToDrill: number; wellsModeled: number; netWells: number }
const totalsOf = (rows: readonly FrioRow[]): FrioTotals => rows.reduce<FrioTotals>((t, r) => ({
  units: t.units + 1, grossAcres: t.grossAcres + r.slot.unitAcres, netAcres: t.netAcres + r.slot.netAcres,
  wellsToDrill: t.wellsToDrill + r.info.wellsToDrill, wellsModeled: t.wellsModeled + r.slot.grossWells, netWells: t.netWells + r.wi * r.slot.grossWells,
}), { units: 0, grossAcres: 0, netAcres: 0, wellsToDrill: 0, wellsModeled: 0, netWells: 0 });

/**
 * Totals per status (every status listed, even with no units) and over all units in the run: a unit whose slot's
 * Include box is off is left out of both, as the run leaves it out, and totalled on its own in `excluded`.
 * Acres and wells are the slots' current inputs.
 */
export function frioSummary(rows: readonly FrioRow[], includeSlot: Readonly<Record<number, boolean>> = {}): { byStatus: (FrioTotals & { status: FrioStatus })[]; total: FrioTotals; excluded: FrioTotals } {
  const inRun = rows.filter((r) => includeSlot[r.slot.slotId] !== false);
  return { byStatus: FRIO_STATUS_ORDER.map((status) => ({ status, ...totalsOf(inRun.filter((r) => r.status === status)) })), total: totalsOf(inRun),
    excluded: totalsOf(rows.filter((r) => includeSlot[r.slot.slotId] === false)) };
}
