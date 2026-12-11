/**
 * Registry-declared layer filters and totals (framework-free). A layer lists
 * its filters in its definition; the map, the hit test and the totals all read
 * the filtered data, so they cannot disagree about what is shown.
 */
import type { Feature } from "./layers/geojsonTypes";
import type { LayerData, LayerDefinition, LayerFilter, LayerTotal } from "./layers/types";
import { indexCollection } from "./data/loaders";

/** Selected option values per filter id. A filter with nothing selected keeps every feature. */
export type FilterSelection = Record<string, readonly string[]>;

/** The option a feature falls in: the derived or raw value as text, "" when blank. */
export function filterValue(spec: LayerFilter, props: Record<string, unknown>): string {
  const v = spec.derive ? spec.derive(props) : props[spec.field];
  return v === null || v === undefined ? "" : String(v).trim();
}

export interface FilterOption { value: string; label: string; count: number }

export function optionLabel(spec: LayerFilter, value: string): string {
  if (value === "") return spec.blankLabel ?? "Not stated";
  return spec.optionLabel ? spec.optionLabel(value) : value;
}

/** Options present in the data with their counts: `order` first, then by count (or by value), blank last. */
export function filterOptions(spec: LayerFilter, features: readonly Feature[]): FilterOption[] {
  const counts = new Map<string, number>();
  for (const f of features) { const v = filterValue(spec, f.properties ?? {}); counts.set(v, (counts.get(v) ?? 0) + 1); }
  const rank = (v: string) => { const i = spec.order?.indexOf(v) ?? -1; return i < 0 ? Number.MAX_SAFE_INTEGER : i; };
  return [...counts]
    .map(([value, count]) => ({ value, label: optionLabel(spec, value), count }))
    .sort((a, b) => (a.value === "" ? 1 : 0) - (b.value === "" ? 1 : 0) || rank(a.value) - rank(b.value)
      || (spec.sortByValue ? a.value.localeCompare(b.value, "en", { numeric: true }) : b.count - a.count || a.label.localeCompare(b.label)));
}

export function activeFilterCount(sel: FilterSelection | undefined): number {
  return sel ? Object.values(sel).filter((v) => v.length > 0).length : 0;
}

/**
 * The layer narrowed by its filters, re-indexed so bbox, byId and feature
 * count describe the subset. With nothing selected it returns the data it was
 * given, so the unfiltered case allocates nothing.
 */
export function applyLayerFilters(def: LayerDefinition, data: LayerData, sel: FilterSelection | undefined): LayerData {
  const active = (def.filters ?? []).flatMap((spec) => { const v = sel?.[spec.id]; return v && v.length ? [{ spec, keep: new Set(v) }] : []; });
  if (active.length === 0) return data;
  const features = data.collection.features.filter((f) => active.every(({ spec, keep }) => keep.has(filterValue(spec, f.properties ?? {}))));
  if (features.length === data.collection.features.length) return data;
  if (features.length === 0) return { collection: { ...data.collection, features }, bbox: data.bbox, featureCount: 0, byId: new Map() };
  return indexCollection(def, { ...data.collection, features });
}

/** Sum of each declared total over the features given; non-numeric values count as zero. */
export function layerTotals(totals: readonly LayerTotal[], features: readonly Feature[]): { total: LayerTotal; value: number }[] {
  return totals.map((total) => ({ total, value: features.reduce((n, f) => { const v = f.properties?.[total.key]; return n + (typeof v === "number" && Number.isFinite(v) ? v : 0); }, 0) }));
}

export function formatTotal(t: LayerTotal, v: number): string {
  if (t.format === "usd") return `$${Math.round(v).toLocaleString("en-US")}`;
  if (t.format === "integer") return Math.round(v).toLocaleString("en-US");
  return v.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
}

/** "2030-05-01" → "2030"; anything without a leading year → null (blank option). */
export function yearOf(value: unknown): string | null {
  const m = /^(\d{4})-\d{2}-\d{2}/.exec(String(value ?? "").trim());
  return m ? m[1] : null;
}
