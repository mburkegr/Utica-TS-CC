/**
 * Frio units tagged for the Deal Model: one TenOaks unit read into the figures
 * a deal slot needs, from the Frio Units layer, the Frio Wells layer and the
 * Type Curve Area the unit sits in.
 *
 * Raw values stay as the sources give them; this only gathers them:
 *  - acres and interest: GrossAcres, NA_ppls and WI_ppls are TenOaks' Point
 *    Pleasant figures, and NA_ppls = WI_ppls x GrossAcres on every unit, so a
 *    slot with these net and unit acres at 100% unitized has exactly TenOaks' WI.
 *    The lease NRI is NRI_ppls / WI_ppls (the unit's NRI per unit of WI).
 *  - wells: the unit's well and location counts by reserve category. Producing
 *    wells (PDP) are already drilled; the slot models new wells from a spud
 *    date, so only the rest (DUC, permitted, named not permitted, upside
 *    locations) are counted as wells to drill.
 *  - lateral: the average of the TenOaks laterals filed under the unit, the
 *    undeveloped ones where there are any; null when the unit has none.
 *  - type curve: the Type Curve Area under the unit's label point, and the
 *    library curve for that area; null where no area covers it.
 *
 * Framework-free and engine-free, like the rest of gis/.
 */
import type { LayerData } from "./layers/types";
import { labelAnchor, pointInGeometry } from "./geo/geometry";
import { tcCurveStats } from "./tcCurves";

export interface FrioWellCounts { pdp: number; duc: number; perm: number; preperm: number; loc: number }

export interface FrioUnitInfo {
  /** TenOaks UnitID, as filed in the Frio Units shapefile. */
  id: string;
  /** Raw `Unit Type`: EXISTING (named) or ASSUMED (upside). */
  unitType: string | null;
  operator: string;
  county: string;
  grossAcres: number;
  /** TenOaks Point Pleasant net acres (NA_ppls). */
  netAcres: number;
  /** TenOaks pooled working interest (WI_ppls), decimal. */
  wi: number;
  /** NRI_ppls / WI_ppls, decimal; null when the unit has no WI. */
  leaseNri: number | null;
  /** Every well and location TenOaks files under the unit. */
  wells: number;
  wellsByCategory: FrioWellCounts;
  /** Wells still to drill or complete: every well and location but the producing ones. */
  wellsToDrill: number;
  /** Frio lease net acres in the unit, each tract by its share of area there (UNIT_SPLIT; lease schedule). */
  frioNetAcres: number;
  avgLateralFt: number | null;
  tcNumber: number | null;
  tcName: string | null;
}

const num = (v: unknown): number => (typeof v === "number" && Number.isFinite(v) ? v : 0);
const text = (v: unknown): string => (v === null || v === undefined ? "" : String(v));

/**
 * The unit's figures, or null when the units layer does not have it. Wells and
 * Type Curve Areas are optional: without them the lateral and curve are null.
 */
export function frioUnitInfo(id: string, units: LayerData, wells: LayerData | null, tcAreas: LayerData | null): FrioUnitInfo | null {
  const f = units.byId.get(id);
  if (!f) return null;
  const p = f.properties ?? {};
  const byCat: FrioWellCounts = { pdp: num(p.WELLS_PDP), duc: num(p.WELLS_DUC), perm: num(p.WELLS_PERM), preperm: num(p.WELLS_PREPERM), loc: num(p.WELLS_LOC) };
  const wi = num(p.WI_ppls);

  let avgLateralFt: number | null = null;
  if (wells) {
    const own = wells.collection.features.filter((w) => w.properties?.UnitID === id);
    const undeveloped = own.filter((w) => w.properties?.Rescat !== "1PDP");
    const pick = (undeveloped.length ? undeveloped : own).map((w) => num(w.properties?.["LatLength (ft)"])).filter((x) => x > 0);
    if (pick.length) avgLateralFt = pick.reduce((a, b) => a + b, 0) / pick.length;
  }

  let tcNumber: number | null = null;
  const at = labelAnchor(f.geometry);
  if (tcAreas && at) {
    const area = tcAreas.collection.features.find((a) => pointInGeometry(at, a.geometry));
    const n = Number(area?.properties?.TC_NUMBER);
    if (area && Number.isFinite(n)) tcNumber = n;
  }

  return {
    id, unitType: p["Unit Type"] == null ? null : String(p["Unit Type"]), operator: text(p.Operator), county: text(p.SUMMARY_COUNTY ?? p.County),
    grossAcres: num(p.GrossAcres), netAcres: num(p.NA_ppls), wi, leaseNri: wi > 0 ? num(p.NRI_ppls) / wi : null,
    wells: num(p.WELLS), wellsByCategory: byCat, wellsToDrill: Math.max(0, num(p.WELLS) - byCat.pdp),
    frioNetAcres: num(p.FRIO_NET_AC), avgLateralFt,
    tcNumber, tcName: tcNumber === null ? null : tcCurveStats(tcNumber)?.curveName ?? null,
  };
}
