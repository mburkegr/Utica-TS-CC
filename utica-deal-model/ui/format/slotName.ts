/**
 * Slot display names. A slot's name is a label only: the engine never reads it,
 * and the run signature leaves it out, so renaming a slot never marks results
 * stale or moves a number. The Dale unit id ("UNIT-1") stays the economic key
 * (first-well carry per unit, default payout group) and is the fallback label.
 */
import type { SlotInput } from "../../engine/index";

/** Resolves a slot's label from its id, falling back to the Dale unit id. */
export type SlotNames = (slotId: number, daleUnitId: string) => string;

export const slotLabel = (s: Pick<SlotInput, "slotName" | "daleUnitId">): string => s.slotName?.trim() || s.daleUnitId;

/** Labels read from the current inputs, so a rename shows on results without a rerun. */
export function slotNames(slots: Pick<SlotInput, "slotId" | "slotName">[]): SlotNames {
  const m = new Map(slots.map((s) => [s.slotId, s.slotName?.trim() ?? ""]));
  return (id, unit) => m.get(id) || unit;
}

export const unitIdOnly: SlotNames = (_id, unit) => unit;
