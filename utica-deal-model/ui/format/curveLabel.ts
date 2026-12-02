/**
 * Type-curve titles for the curve dropdown: base lateral and the curve's EURs,
 * per well at its base lateral and per lateral foot (the units the GIS Type
 * Curve Areas use), so a mis-picked curve is visible before running. EURs are
 * the sums of the curve's own months: gross, unrisked, raw wellhead gas.
 */
import type { TypeCurve } from "../../engine/index";

export interface CurveEur { oilBbl: number; gasMcf: number; oilPerFt: number; gasPerFt: number }

export function curveEur(c: Pick<TypeCurve, "oil" | "gas" | "baseLateral">): CurveEur {
  const oilBbl = c.oil.reduce((a, v) => a + v, 0), gasMcf = c.gas.reduce((a, v) => a + v, 0);
  return { oilBbl, gasMcf, oilPerFt: oilBbl / c.baseLateral, gasPerFt: gasMcf / c.baseLateral };
}

const num = (v: number, d: number) => v.toLocaleString("en-US", { minimumFractionDigits: d, maximumFractionDigits: d });

export function curveOptionLabel(c: Pick<TypeCurve, "rawName" | "oil" | "gas" | "baseLateral">): string {
  const e = curveEur(c);
  return `${c.rawName}  (${num(c.baseLateral / 1000, 1)}k ft · EUR ${num(e.oilBbl / 1000, 0)} Mbbl, ${num(e.gasMcf / 1e6, 2)} Bcf · ${num(e.oilPerFt, 1)} bbl/ft, ${num(e.gasPerFt, 0)} Mcf/ft)`;
}
