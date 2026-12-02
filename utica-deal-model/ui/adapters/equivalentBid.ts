/**
 * The $/acre bid each carry level is worth: at base D&C, take each carry level's
 * IRR from the Carry vs. D&C table and find the bid with the same IRR in the
 * $/Acre vs. D&C table, straight-line between its two nearest levels. Read off
 * grids the engine already computed; nothing is re-run here.
 */
import type { SensitivityGrid } from "../../engine/index";

export interface EquivalentBid {
  carry: number;
  irr: number | null;
  /** The interpolated bid, or null when the IRR falls outside the $/acre table's range. */
  bid: number | null;
  /** Outside the range: "below" the lowest bid level (the carry beats every bid tested) or "above" the highest. */
  side: "below" | "above" | null;
  bound: number | null;
}

/** Index of the D&C column nearest the base D&C. */
function baseColumn(xs: readonly unknown[], baseDc: number): number {
  let best = 0;
  xs.forEach((x, i) => { if (Math.abs(Number(x) - baseDc) < Math.abs(Number(xs[best]) - baseDc)) best = i; });
  return best;
}

export function equivalentBids(carryGrid: SensitivityGrid, bidGrid: SensitivityGrid, baseDc: number): EquivalentBid[] {
  const cCol = baseColumn(carryGrid.spec.xValues, baseDc), bCol = baseColumn(bidGrid.spec.xValues, baseDc);
  // (bid, IRR) pairs at base D&C, in ascending bid order, skipping failed runs.
  const pts = bidGrid.spec.yValues.map((b, i) => ({ bid: Number(b), irr: bidGrid.irr[i]?.[bCol] ?? null }))
    .filter((p): p is { bid: number; irr: number } => p.irr !== null)
    .sort((a, b) => a.bid - b.bid);
  return carryGrid.spec.yValues.map((c, i) => {
    const irr = carryGrid.irr[i]?.[cCol] ?? null;
    const out: EquivalentBid = { carry: Number(c), irr, bid: null, side: null, bound: null };
    if (irr === null || pts.length === 0) return out;
    for (let k = 0; k + 1 < pts.length; k++) {
      const a = pts[k], b = pts[k + 1];
      const lo = Math.min(a.irr, b.irr), hi = Math.max(a.irr, b.irr);
      if (irr >= lo && irr <= hi) {
        out.bid = a.irr === b.irr ? a.bid : a.bid + ((irr - a.irr) / (b.irr - a.irr)) * (b.bid - a.bid);
        return out;
      }
    }
    if (pts.length === 1 && irr === pts[0].irr) { out.bid = pts[0].bid; return out; }
    // IRR falls as the bid rises: an IRR above the lowest bid's is worth less than that bid.
    const first = pts[0], last = pts[pts.length - 1];
    const fallsWithBid = first.irr >= last.irr;
    const higherThanAll = irr > Math.max(first.irr, last.irr);
    out.side = higherThanAll === fallsWithBid ? "below" : "above";
    out.bound = out.side === "below" ? first.bid : last.bid;
    return out;
  });
}
