/**
 * Type-curve figures for the Type Curve Areas layer, from the owner's type-curve
 * workbook (the model's curve library), keyed by TC number. The map file's own
 * EUR and base-lateral attributes are not used for display: the workbook is the
 * source of truth. Framework-free and engine-free: the app computes the numbers
 * from its library and hands them in with setTcCurveStats().
 */
export interface TcCurveStats {
  /** Library curve name, e.g. "20_core_lean_condensate_s". */
  curveName: string;
  baseLateralFt: number;
  oilEurBbl: number; gasEurMcf: number;
  oilEurPerFt: number; gasEurPerFt: number;
}

let stats = new Map<number, TcCurveStats>();

export function setTcCurveStats(next: Map<number, TcCurveStats>): void { stats = new Map(next); }
export function tcCurveStats(tcNumber: unknown): TcCurveStats | undefined {
  const n = typeof tcNumber === "number" ? tcNumber : Number(tcNumber);
  return Number.isFinite(n) ? stats.get(n) : undefined;
}

/**
 * Picks each TC number's curve from a list of library curve names: names that
 * start with "<n>_". Where several share a number (a curve and its "_v2"), the
 * original, unversioned curve represents the area.
 */
export function curveForTcNumber(names: readonly string[], tcNumber: number): string | undefined {
  const own = names.filter((n) => n.startsWith(`${tcNumber}_`));
  return own.find((n) => !/_v\d+$/i.test(n)) ?? own[0];
}

const whole = new Intl.NumberFormat("en-US", { maximumFractionDigits: 0 });
const one = new Intl.NumberFormat("en-US", { minimumFractionDigits: 1, maximumFractionDigits: 1 });
export const tcBaseLateral = (p: Record<string, unknown>): string => { const s = tcCurveStats(p.TC_NUMBER); return s ? `${whole.format(s.baseLateralFt)} ft` : "n/a"; };
export const tcOilEur = (p: Record<string, unknown>): string => { const s = tcCurveStats(p.TC_NUMBER); return s ? `${one.format(s.oilEurPerFt)} bbl/ft (${whole.format(s.oilEurBbl / 1000)} Mbbl)` : "n/a"; };
export const tcGasEur = (p: Record<string, unknown>): string => { const s = tcCurveStats(p.TC_NUMBER); return s ? `${whole.format(s.gasEurPerFt)} Mcf/ft (${(s.gasEurMcf / 1e6).toFixed(2)} Bcf)` : "n/a"; };
export const tcCurveName = (p: Record<string, unknown>): string => tcCurveStats(p.TC_NUMBER)?.curveName ?? "n/a";

/**
 * The map label for a Type Curve Area: TC number, then the workbook curve's base
 * lateral and EUR per foot, e.g. "20 · 15k ft · 8.2 bbl/ft · 694 Mcf/ft". Without
 * workbook figures it is the bare TC number, never the map file's own values.
 */
export const tcAreaLabel = (p: Record<string, unknown>): string => {
  const n = p.TC_NUMBER === null || p.TC_NUMBER === undefined ? "" : String(p.TC_NUMBER);
  const s = tcCurveStats(p.TC_NUMBER);
  if (!s) return n;
  const ll = s.baseLateralFt % 1000 === 0 ? `${s.baseLateralFt / 1000}k ft` : `${one.format(s.baseLateralFt / 1000)}k ft`;
  return `${n} · ${ll} · ${one.format(s.oilEurPerFt)} bbl/ft · ${whole.format(s.gasEurPerFt)} Mcf/ft`;
};
