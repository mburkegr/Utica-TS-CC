/**
 * The Type Curve Areas' figures, from the model's curve library (built from the
 * owner's type-curve workbook): for TC 1-30, the curve with that number, its
 * base lateral and its EURs (gross, unrisked, raw gas, summed over its months).
 * The original curve represents an area where a "_v2" shares its number.
 */
import type { TypeCurveLibrary } from "../../engine/index";
import { curveForTcNumber, type TcCurveStats } from "../../gis/index";
import { curveEur } from "../format/curveLabel";

export function tcAreaCurveStats(lib: TypeCurveLibrary): Map<number, TcCurveStats> {
  const names = [...lib.keys()];
  const nums = new Set(names.map((n) => /^(\d+)_/.exec(n)?.[1]).filter((x): x is string => !!x).map(Number));
  const out = new Map<number, TcCurveStats>();
  for (const n of nums) {
    const name = curveForTcNumber(names, n);
    const c = name ? lib.get(name) : undefined;
    if (!c) continue;
    const e = curveEur(c);
    out.set(n, { curveName: c.rawName, baseLateralFt: c.baseLateral, oilEurBbl: e.oilBbl, gasEurMcf: e.gasMcf, oilEurPerFt: e.oilPerFt, gasEurPerFt: e.gasPerFt });
  }
  return out;
}
