/** Per-browser GIS preferences: layer and label visibility plus the last map view. Never feature data. */
import type { LayerDefinition } from "../../../gis/index";
import { GIS_SCHEMA_VERSION, initialGisState, type GisState } from "./gisReducer";

export const GIS_STORAGE_KEY = "utica-gis-v1";
export const GIS_SAVE_DEBOUNCE_MS = 400;

interface Saved { schemaVersion: string; savedAt: string; visible: GisState["visible"]; labels: GisState["labels"]; view: GisState["view"]; unitOperators: GisState["unitOperators"]; filters?: GisState["filters"];
  /** v1 of the operator filter saved a single operator; read for migration only. */
  unitOperator?: string | null }

export function saveGisState(s: GisState): void {
  try { const d: Saved = { schemaVersion: GIS_SCHEMA_VERSION, savedAt: new Date().toISOString(), visible: s.visible, labels: s.labels, view: s.view, unitOperators: s.unitOperators, filters: s.filters }; globalThis.localStorage?.setItem(GIS_STORAGE_KEY, JSON.stringify(d)); } catch { /* ignore */ }
}

/** Restore on top of registry defaults so newly registered layers get their default visibility. */
export function loadGisState(defs: readonly LayerDefinition[]): GisState {
  const base = initialGisState(defs);
  try {
    const raw = globalThis.localStorage?.getItem(GIS_STORAGE_KEY); if (!raw) return base;
    const d = JSON.parse(raw) as Saved; if (d.schemaVersion !== GIS_SCHEMA_VERSION) return base;
    const visible = { ...base.visible }, labels = { ...base.labels };
    for (const k of Object.keys(visible)) if (typeof d.visible?.[k] === "boolean") visible[k] = d.visible[k];
    for (const k of Object.keys(labels)) if (typeof d.labels?.[k] === "boolean") labels[k] = d.labels[k];
    const view = d.view && Array.isArray(d.view.center) && typeof d.view.zoom === "number" ? d.view : null;
    // Migration: a preference saved when the filter was single-select carries
    // `unitOperator`; keep that choice rather than silently dropping it.
    const unitOperators = Array.isArray(d.unitOperators) ? d.unitOperators.filter((o): o is string => typeof o === "string" && o.length > 0)
      : typeof d.unitOperator === "string" && d.unitOperator ? [d.unitOperator]
      : [];
    // Filters are kept only for registered layers and filters, so a renamed filter cannot hide features with no way to clear it.
    const filters: GisState["filters"] = {};
    for (const def of defs) {
      const saved = d.filters?.[def.id]; if (!saved || typeof saved !== "object") continue;
      for (const f of def.filters ?? []) {
        const v = (saved as Record<string, unknown>)[f.id];
        if (Array.isArray(v)) { const vals = v.filter((x): x is string => typeof x === "string"); if (vals.length) (filters[def.id] ??= {})[f.id] = vals; }
      }
    }
    return { ...base, visible, labels, view, unitOperators, filters };
  } catch { return base; }
}
export function clearGisState(): void { try { globalThis.localStorage?.removeItem(GIS_STORAGE_KEY); } catch { /* ignore */ } }
