/** GIS module state. Separate from the Deal Model reducer; persisted under its own key. */
import type { LayerDefinition, LayerId, MapView, Position } from "../../../gis/index";

export const GIS_SCHEMA_VERSION = "utica-gis-v1";

export interface SelectionHit { layerId: LayerId; featureId: string }
export interface GisSelection { at: Position; hits: SelectionHit[]; primary: number }

export interface GisState {
  schemaVersion: typeof GIS_SCHEMA_VERSION;
  /** Layer visibility. Label toggles are separate so "Show Township Names" never hides the boundary layer. */
  visible: Record<LayerId, boolean>;
  labels: Record<LayerId, boolean>;
  view: MapView | null;
  /** Canonical operators the ODNR units layer is narrowed to; empty is every operator. */
  unitOperators: string[];
  /** Registry-declared filters: per layer, per filter id, the option values ticked. Absent or empty keeps every feature. */
  filters: Record<LayerId, Record<string, string[]>>;
  selection: GisSelection | null;
  detailOpen: boolean;
  /** While on, a click on a unit adds it to or removes it from the analysis selection instead of identifying it. Not persisted. */
  selectMode: boolean;
  /** While on, a click on a Frio unit tags it into the Deal Model or untags it. Exclusive with selectMode. Not persisted. */
  tagMode: boolean;
}

export type GisAction =
  | { type: "SET_VISIBLE"; id: LayerId; visible: boolean }
  | { type: "TOGGLE_VISIBLE"; id: LayerId }
  | { type: "SET_LABELS"; id: LayerId; on: boolean }
  | { type: "SET_VIEW"; view: MapView }
  | { type: "TOGGLE_UNIT_OPERATOR"; operator: string }
  | { type: "SET_UNIT_OPERATORS"; operators: string[] }
  | { type: "TOGGLE_FILTER"; id: LayerId; filter: string; value: string }
  | { type: "CLEAR_FILTERS"; id: LayerId }
  | { type: "SELECT"; at: Position; hits: SelectionHit[] }
  | { type: "SET_PRIMARY"; index: number }
  | { type: "CLEAR_SELECTION" }
  | { type: "SET_DETAIL_OPEN"; open: boolean }
  | { type: "SET_SELECT_MODE"; on: boolean }
  | { type: "SET_TAG_MODE"; on: boolean }
  | { type: "RESET"; defs: readonly LayerDefinition[] };

export function initialGisState(defs: readonly LayerDefinition[]): GisState {
  const visible: Record<string, boolean> = {}, labels: Record<string, boolean> = {};
  for (const d of defs) { visible[d.id] = d.defaultVisible; if (d.label) labels[d.id] = d.label.defaultOn; }
  return { schemaVersion: GIS_SCHEMA_VERSION, visible, labels, view: null, unitOperators: [], filters: {}, selection: null, detailOpen: false, selectMode: false, tagMode: false };
}

export function gisReducer(s: GisState, a: GisAction): GisState {
  switch (a.type) {
    case "SET_VISIBLE": return { ...s, visible: { ...s.visible, [a.id]: a.visible } };
    case "TOGGLE_VISIBLE": return { ...s, visible: { ...s.visible, [a.id]: !s.visible[a.id] } };
    case "SET_LABELS": return { ...s, labels: { ...s.labels, [a.id]: a.on } };
    case "SET_VIEW": return { ...s, view: a.view };
    // Changing the filter drops a selection that the map is about to stop drawing.
    case "TOGGLE_UNIT_OPERATOR": {
      const on = s.unitOperators.includes(a.operator);
      return { ...s, unitOperators: on ? s.unitOperators.filter((o) => o !== a.operator) : [...s.unitOperators, a.operator], selection: null };
    }
    case "SET_UNIT_OPERATORS": return { ...s, unitOperators: a.operators, selection: null };
    case "TOGGLE_FILTER": {
      const layer = s.filters[a.id] ?? {}, cur = layer[a.filter] ?? [];
      const next = cur.includes(a.value) ? cur.filter((v) => v !== a.value) : [...cur, a.value];
      return { ...s, filters: { ...s.filters, [a.id]: { ...layer, [a.filter]: next } }, selection: null };
    }
    case "CLEAR_FILTERS": { const { [a.id]: _gone, ...rest } = s.filters; return { ...s, filters: rest, selection: null }; }
    case "SELECT": return a.hits.length ? { ...s, selection: { at: a.at, hits: a.hits, primary: 0 }, detailOpen: true } : { ...s, selection: null };
    case "SET_PRIMARY": return s.selection ? { ...s, selection: { ...s.selection, primary: Math.max(0, Math.min(a.index, s.selection.hits.length - 1)) } } : s;
    case "CLEAR_SELECTION": return { ...s, selection: null };
    case "SET_DETAIL_OPEN": return { ...s, detailOpen: a.open };
    // Entering select mode drops the identify selection, so its popup and drawer do not sit over the picks.
    case "SET_SELECT_MODE": return a.on ? { ...s, selectMode: true, tagMode: false, selection: null } : { ...s, selectMode: false };
    // Same for tagging Frio units; one click mode at a time, so a click never both picks and tags.
    case "SET_TAG_MODE": return a.on ? { ...s, tagMode: true, selectMode: false, selection: null } : { ...s, tagMode: false };
    case "RESET": return initialGisState(a.defs);
  }
}
