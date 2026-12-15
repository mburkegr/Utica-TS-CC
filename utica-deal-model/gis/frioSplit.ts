/** Parsing of the Frio lease tracts' UNIT_SPLIT field (framework-free, no imports, so the registry and the crosswalk can both use it). */
/**
 * A Frio tract's UNIT_SPLIT ("O14130=0.693353;O14131=0.138810;OUTSIDE=0.1"), as
 * written by gis-data/scripts/build_frio.py (unit_split): the share of the tract's
 * mapped area in each unit, largest first, OUTSIDE for the part in no unit.
 */
export function frioUnitSplit(value: unknown): { unit: string; share: number }[] {
  if (typeof value !== "string" || !value) return [];
  return value.split(";").flatMap((part) => { const i = part.lastIndexOf("="); const share = Number(part.slice(i + 1)); return i > 0 && Number.isFinite(share) ? [{ unit: part.slice(0, i), share }] : []; });
}

