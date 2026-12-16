import React from "react";
import { Logo } from "../components/Logo";
import { Banner } from "../components/fields";
import {
  LAYER_REGISTRY, LayerStore, createLeafletAdapter, hitTest, pixelToleranceDeg, applyLayerFilters, popupHtml, popupSection, bboxOfGeometry, labelAnchor, unionBbox, padBbox, layersInDrawOrder, filterUnitsByOperators,
  toggleUnitId, unitAnalysisRows, frioUnitInfo, type UnitAnalysisRow, type FrioUnitInfo, type Feature,
  type LayerDefinition, type LayerData, type LayerStatus, type MapAdapterFactory, type MapView, type ManifestLike, type FetchLike, type Bbox, type Position,
} from "../../gis/index";
import manifestJson from "../../gis-data/manifest.json";
import { gisReducer, initialGisState, type GisState } from "./state/gisReducer";
import { loadGisState, saveGisState, GIS_SAVE_DEBOUNCE_MS } from "./state/gisPersistence";
import { LayerPanel } from "./LayerPanel";
import { FeaturePanel, type ResolvedHit } from "./FeaturePanel";
import { UnitSearch } from "./UnitSearch";
import { UnitFilter } from "./UnitFilter";
import { UticaMap } from "./UticaMap";
import { RISK_COLORS, RISK_COLOR_LABELS, type RiskColorMap } from "../adapters/frioRisk";
import type { FrioRiskColor } from "../state/types";

/** The searchable layer. Search is scoped to units; see gis/search.ts. */
const UNITS_LAYER = "opt.odnr_units";
/** Tag mode: Frio units are tagged into the Deal Model, with their wells' laterals and the Type Curve Area they sit in. */
const FRIO_UNITS = "opt.frio_units", FRIO_WELLS = "opt.frio_wells", TC_AREAS = "opt.tc_areas";

export interface GisModuleProps {
  moduleNav?: React.ReactNode;
  hidden?: boolean;
  /** Test seams: a fake map adapter and a store with an injected fetch. */
  adapterFactory?: MapAdapterFactory;
  store?: LayerStore;
  defs?: readonly LayerDefinition[];
  restorePrefs?: boolean;
  /**
   * Units picked for analysis, by unit id. The shell owns the list so the Deal
   * Model's Unit Analysis tab can show and edit it; without these props the
   * module keeps its own list (standalone use and tests).
   */
  selectedUnits?: readonly string[];
  onSelectedUnitsChange?: (ids: string[]) => void;
  /** The picked units joined across the unit layers, re-sent whenever the picks or the loaded layers change. */
  onUnitRows?: (rows: UnitAnalysisRow[]) => void;
  /** Shown as "Open in Deal Model" when provided. */
  onOpenUnitAnalysis?: () => void;
  /**
   * Frio units tagged into the Deal Model, by UnitID. The model owns them (each
   * is a slot), so the shell passes them down; a click in tag mode sends the
   * unit's figures up and the model adds or removes its slot. Without these
   * props the module keeps its own list of ids (standalone use and tests).
   */
  frioTagged?: readonly string[];
  onToggleFrioUnit?: (unit: FrioUnitInfo) => void;
  /** Shown as "Open Frio units" when provided. */
  onOpenFrioUnits?: () => void;
  /**
   * Risk colors on Frio units, by UnitID, set from the selection panel and drawn
   * on the Frio units layer. The shell keeps them (shared through the page's db);
   * without these props the module keeps its own (standalone use and tests).
   */
  frioColors?: RiskColorMap;
  onSetFrioColor?: (unitId: string, color: FrioRiskColor | null) => void;
  /** Where the colors are kept: "local" adds a note that they stay in this browser. */
  frioColorsWhere?: "db" | "local" | null;
  frioColorsError?: string | null;
}

/** Center of the Utica-area reference geography; replaced by a data-driven fit once reference layers load. */
const FALLBACK_VIEW: MapView = { center: [-81.12, 40.27], zoom: 8.5 };
const defaultFetch: FetchLike = (url) => fetch(url);
const unionAll = (bs: Bbox[]): Bbox | null => bs.reduce<Bbox | null>((acc, x) => (acc ? unionBbox(acc, x) : x), null);

/**
 * GIS module. Framework-free logic (registry, store, hit test, popup HTML)
 * lives in gis/; this component wires it to React state and the MapAdapter.
 */
export function GisModule({ moduleNav, hidden = false, adapterFactory = createLeafletAdapter, store: storeProp, defs = LAYER_REGISTRY, restorePrefs = true, selectedUnits, onSelectedUnitsChange, onUnitRows, onOpenUnitAnalysis, frioTagged, onToggleFrioUnit, onOpenFrioUnits, frioColors, onSetFrioColor, frioColorsWhere = null, frioColorsError = null }: GisModuleProps) {
  const store = React.useMemo(() => storeProp ?? new LayerStore(defs, manifestJson as ManifestLike, defaultFetch), [storeProp, defs]);
  const adapter = React.useMemo(() => adapterFactory(), [adapterFactory]);
  const [state, dispatch] = React.useReducer(gisReducer, undefined, () => (restorePrefs ? loadGisState(defs) : initialGisState(defs)));
  const [, bump] = React.useReducer((n: number) => n + 1, 0);
  const [mapStatus, setMapStatus] = React.useState<{ state: "loading" } | { state: "ready" } | { state: "error"; message: string }>({ state: "loading" });
  const fitted = React.useRef(state.view !== null);
  const stateRef = React.useRef<GisState>(state); stateRef.current = state;

  // Store → re-render; reference layers load when the module first mounts (i.e. when GIS is first opened).
  React.useEffect(() => { const off = store.subscribe(() => bump()); void store.loadEager(); return off; }, [store]);
  // Lazy layers: the first time a layer is switched on, fetch it (cached for the session afterwards).
  React.useEffect(() => {
    for (const d of defs) if (state.visible[d.id] && store.get(d.id).state === "idle") void store.load(d.id).catch(() => undefined);
  }, [state.visible, store, defs]);
  // Persist layer/label visibility and the view.
  React.useEffect(() => { if (!restorePrefs) return; const t = setTimeout(() => saveGisState(state), GIS_SAVE_DEBOUNCE_MS); return () => clearTimeout(t); }, [state.visible, state.labels, state.view, restorePrefs]);

  const statusOf = (id: string): LayerStatus => store.get(id);

  /**
   * The data a layer renders from: the units layer narrowed to the selected
   * operator, every other layer as loaded. Everything downstream — the map,
   * the hit test, the selection, the feature count, zoom to layer — reads
   * through here, so none of them can disagree about what is filtered out.
   * Memoized on the operator and the loaded units, so panning does not
   * re-filter 829 polygons.
   */
  const unitsRaw = store.data(UNITS_LAYER);
  const unitsDef = React.useMemo(() => defs.find((d) => d.id === UNITS_LAYER) ?? null, [defs]);
  const unitsView = React.useMemo(
    () => (unitsDef && unitsRaw ? filterUnitsByOperators(unitsDef, unitsRaw, state.unitOperators) : unitsRaw),
    [unitsDef, unitsRaw, state.unitOperators],
  );
  // Read through a ref, not the closure: `events` is memoized on [adapter, store],
  // so a click handler captured on the first render would otherwise keep filtering
  // against the units view from before the layer loaded.
  const unitsViewRef = React.useRef<LayerData | null>(unitsView);
  unitsViewRef.current = unitsView;
  /**
   * Layers with registry filters (the Frio layers), narrowed by what is ticked.
   * Same rule as the units filter: everything reads through dataFor.
   */
  const filterDefs = React.useMemo(() => defs.filter((d) => d.filters?.length && d.id !== UNITS_LAYER), [defs]);
  const filterRaw = filterDefs.map((d) => store.data(d.id));
  const filteredViews = React.useMemo(() => {
    const m = new Map<string, LayerData>();
    filterDefs.forEach((d, i) => { const raw = filterRaw[i]; if (raw) m.set(d.id, applyLayerFilters(d, raw, state.filters[d.id])); });
    return m;
  }, [filterDefs, state.filters, ...filterRaw]);
  const filteredRef = React.useRef(filteredViews);
  filteredRef.current = filteredViews;
  const dataFor = (id: string): LayerData | null => (id === UNITS_LAYER ? unitsViewRef.current : filteredRef.current.get(id) ?? store.data(id));

  /**
   * Analysis selection. Every layer in the "units" category keys its features
   * by unit id, so a pick on any of them is the same unit, and the rows join
   * their attributes (operator from ODNR Units, D&C fields from Unit D&C).
   * Rows read the unfiltered layers: the operator filter changes what is drawn,
   * not what was picked.
   */
  const [localPicks, setLocalPicks] = React.useState<string[]>([]);
  const picks = selectedUnits ?? localPicks;
  const setPicks = onSelectedUnitsChange ?? setLocalPicks;
  const picksRef = React.useRef({ picks, setPicks }); picksRef.current = { picks, setPicks };
  const unitDefs = React.useMemo(() => defs.filter((d) => d.category === "units"), [defs]);
  const unitData = unitDefs.map((d) => store.data(d.id));
  const unitRows = React.useMemo(() => unitAnalysisRows(picks, unitData), [picks, ...unitData]);
  /**
   * Frio tags. Figures are read from the unfiltered layers, so a unit tagged
   * while a Frio filter is on still gets its wells' laterals.
   */
  const [localTags, setLocalTags] = React.useState<string[]>([]);
  const tags = frioTagged ?? localTags;
  const frioRef = React.useRef({ tags, onToggle: onToggleFrioUnit }); frioRef.current = { tags, onToggle: onToggleFrioUnit };
  const frioRaw = store.data(FRIO_UNITS);
  const toggleFrio = async (id: string) => {
    const units = store.data(FRIO_UNITS); if (!units) return;
    // The wells and areas load with tag mode; a click that beats them waits, so the slot gets its lateral and curve.
    const [wells, areas] = await Promise.all([FRIO_WELLS, TC_AREAS].map((l) => store.load(l).catch(() => null)));
    const info = frioUnitInfo(id, units, wells, areas); if (!info) return;
    const { onToggle } = frioRef.current;
    if (onToggle) onToggle(info); else setLocalTags((t) => toggleUnitId(t, id));
  };
  /** Risk colors, drawn as fills on the Frio units while that layer is on (and narrowed by its filters, like the layer). */
  const [localColors, setLocalColors] = React.useState<RiskColorMap>({});
  const colors = frioColors ?? localColors;
  const setColor = (id: string, color: FrioRiskColor | null) => {
    if (onSetFrioColor) onSetFrioColor(id, color);
    else setLocalColors((c) => { const { [id]: _old, ...rest } = c; return color ? { ...rest, [id]: color } : rest; });
  };
  const frioShown = filteredViews.get(FRIO_UNITS) ?? frioRaw;
  const tintGroups = React.useMemo(() => {
    if (!state.visible[FRIO_UNITS] || !frioShown) return [];
    return RISK_COLORS.map((tone) => ({ tone, features: Object.entries(colors).flatMap(([id, c]): Feature[] => { const f = c === tone ? frioShown.byId.get(id) : undefined; return f ? [f] : []; }) }));
  }, [colors, frioShown, state.visible[FRIO_UNITS]]);
  const markedFeatures = React.useMemo(() => [
    ...picks.flatMap((id): Feature[] => { for (const d of unitData) { const f = d?.byId.get(id); if (f) return [f]; } return []; }),
    ...tags.flatMap((id): Feature[] => { const f = frioRaw?.byId.get(id); return f ? [f] : []; }),
  ], [picks, tags, frioRaw, ...unitData]);
  // A tagged Frio unit with a risk color on the map is outlined only, so its color shows through the pink.
  const outlineOnly = React.useMemo(() => {
    const tinted = new Set(tintGroups.flatMap((g) => g.features));
    return tags.flatMap((id): Feature[] => { const f = frioRaw?.byId.get(id); return f && tinted.has(frioShown?.byId.get(id) as Feature) ? [f] : []; });
  }, [tags, frioRaw, frioShown, tintGroups]);
  // Sent only when the rows' content changes. A layer finishing its load rebuilds
  // the rows, and with nothing picked that is an empty list each time; passing it
  // up anyway re-rendered the shell for nothing, and that render's stale map
  // reconcile could close a popup a click had just opened.
  const sentRows = React.useRef("[]");
  React.useEffect(() => {
    const key = JSON.stringify(unitRows);
    if (key === sentRows.current) return;
    sentRows.current = key; onUnitRows?.(unitRows);
  }, [unitRows]);

  const readyLayers = (): { def: LayerDefinition; data: LayerData }[] => layersInDrawOrder(defs).flatMap((def) => { const data = dataFor(def.id); return data ? [{ def, data }] : []; });
  const visibleReady = () => readyLayers().filter(({ def }) => stateRef.current.visible[def.id]);

  // Reconcile the map with state after every render: layers, labels, highlight. Adapter calls are idempotent.
  const ready = mapStatus.state === "ready";
  React.useEffect(() => {
    if (!ready) return;
    for (const def of layersInDrawOrder(defs)) {
      const data = dataFor(def.id); const on = Boolean(state.visible[def.id]) && data !== null;
      adapter.setLayer(def, on ? data : null);
      if (def.label) adapter.setLabels(def, on && Boolean(state.labels[def.id]) ? data : null);
    }
    const sel = state.selection; const primary = sel?.hits[sel.primary];
    const pdef = primary ? defs.find((d) => d.id === primary.layerId) ?? null : null;
    adapter.setHighlight(pdef, pdef ? dataFor(pdef.id) : null, primary ?? null);
    adapter.setMarked(markedFeatures, outlineOnly);
    adapter.setTinted(tintGroups);
    if (!sel) adapter.closePopup();
  });

  // First fit: union of the loaded reference layers, once every eager layer has settled, unless a view was restored.
  const loadedCount = readyLayers().length;
  React.useEffect(() => {
    if (!ready || fitted.current || loadedCount === 0) return;
    const settled = defs.filter((d) => d.loading === "eager").every((d) => { const s = store.get(d.id); return s.state === "ready" || s.state === "error"; });
    if (!settled) return;
    const b = unionAll(readyLayers().map((l) => l.data.bbox));
    if (b) { adapter.fitBbox(padBbox(b, 0.02), 12); fitted.current = true; }
  }, [ready, loadedCount]);

  const events = React.useMemo(() => ({
    onReady: () => setMapStatus({ state: "ready" }),
    onError: (message: string) => setMapStatus({ state: "error", message }),
    onViewChange: (view: MapView) => dispatch({ type: "SET_VIEW", view }),
    onClick: (p: Position) => {
      // Lines (Frio wells) are picked within 6 screen pixels at the current zoom.
      const view = adapter.getView();
      const hits = hitTest(p, visibleReady(), view ? pixelToleranceDeg(6, view.zoom, p[1]) : 0);
      if (stateRef.current.tagMode) {
        // Tag mode: the Frio unit under the cursor is tagged into the Deal Model or untagged; anything else is ignored.
        const unit = hits.find((h) => h.def.id === FRIO_UNITS);
        if (unit) void toggleFrio(unit.featureId);
        adapter.closePopup();
        return;
      }
      if (stateRef.current.selectMode) {
        // Select mode: the top unit under the cursor toggles in or out; anything else is ignored.
        const unit = hits.find((h) => h.def.category === "units");
        if (unit) picksRef.current.setPicks(toggleUnitId(picksRef.current.picks, unit.featureId));
        adapter.closePopup();
        return;
      }
      dispatch({ type: "SELECT", at: p, hits: hits.map((h) => ({ layerId: h.def.id, featureId: h.featureId })) });
      if (hits.length) adapter.openPopup(p, popupHtml(hits.map((h) => popupSection(h.def, h.feature.properties ?? {}))));
      else adapter.closePopup();
    },
  }), [adapter, store]);

  /** Switch the units layer on and fetch it; idempotent, so callers need not check. */
  const needUnits = () => { dispatch({ type: "SET_VISIBLE", id: UNITS_LAYER, visible: true }); void store.load(UNITS_LAYER).catch(() => undefined); };

  /**
   * Search result picked: switch the units layer on, select the feature exactly
   * as a map click would (highlight + popup + detail drawer), and fly to it.
   * Selecting before the layer has rendered is fine — the reconcile effect
   * above applies the highlight once the data is on the map.
   */
  const pickSearchHit = (hit: { id: string; feature: { geometry: any; properties: Record<string, unknown> | null } }) => {
    const def = defs.find((d) => d.id === UNITS_LAYER); if (!def) return;
    if (!stateRef.current.visible[UNITS_LAYER]) dispatch({ type: "SET_VISIBLE", id: UNITS_LAYER, visible: true });
    const at = labelAnchor(hit.feature.geometry);
    const b = bboxOfGeometry(hit.feature.geometry);
    if (stateRef.current.selectMode) {
      // Select mode: searching is how you find one unit among 829, so a pick adds it (never removes) and flies there.
      const { picks: cur, setPicks: set } = picksRef.current;
      if (!cur.includes(hit.id)) set([...cur, hit.id]);
      if (b) adapter.fitBbox(padBbox(b, 0.6), 15);
      return;
    }
    if (at) {
      dispatch({ type: "SELECT", at, hits: [{ layerId: UNITS_LAYER, featureId: hit.id }] });
      adapter.openPopup(at, popupHtml([popupSection(def, hit.feature.properties ?? {})]));
    }
    if (b) adapter.fitBbox(padBbox(b, 0.6), 15);
  };

  /** Select mode needs the units on the map to click, and every unit layer loaded so the rows carry D&C even when its layer is hidden. */
  const setSelectMode = (on: boolean) => {
    dispatch({ type: "SET_SELECT_MODE", on });
    if (!on) return;
    needUnits();
    for (const d of unitDefs) void store.load(d.id).catch(() => undefined);
  };
  /** Tag mode shows the Frio units and loads what a tagged unit's slot is made from. */
  const setTagMode = (on: boolean) => {
    dispatch({ type: "SET_TAG_MODE", on });
    if (!on) return;
    dispatch({ type: "SET_VISIBLE", id: FRIO_UNITS, visible: true });
    for (const id of [FRIO_UNITS, FRIO_WELLS, TC_AREAS]) void store.load(id).catch(() => undefined);
  };
  // Units tagged in the model (a restored draft, a loaded deal) need the Frio units layer to be outlined.
  React.useEffect(() => { if (tags.length) void store.load(FRIO_UNITS).catch(() => undefined); }, [tags.length > 0]);
  // Picks made in an earlier GIS session (the shell keeps them) still need their layers to draw and join.
  React.useEffect(() => { if (picks.length) for (const d of unitDefs) void store.load(d.id).catch(() => undefined); }, [picks.length > 0]);

  const zoomToLayer = (id: string) => { const d = dataFor(id); if (d) adapter.fitBbox(padBbox(d.bbox, 0.02), 12); };
  const zoomToExtent = () => { const b = unionAll(readyLayers().filter((l) => l.def.tier === "reference").map((l) => l.data.bbox)); if (b) adapter.fitBbox(padBbox(b, 0.02), 12); };
  const zoomToFeature = (h: ResolvedHit) => { const b = bboxOfGeometry(h.feature.geometry); if (b) adapter.fitBbox(padBbox(b, 0.15), 24); };

  const hits: ResolvedHit[] = (state.selection?.hits ?? []).flatMap((h) => { const def = defs.find((d) => d.id === h.layerId); const f = def ? dataFor(def.id)?.byId.get(h.featureId) : undefined; return def && f ? [{ def, featureId: h.featureId, feature: f }] : []; });
  const totalFeatures = readyLayers().reduce((n, l) => n + l.data.featureCount, 0);
  const loading = defs.some((d) => store.get(d.id).state === "loading");
  const errors = defs.filter((d) => store.get(d.id).state === "error");
  const errorText = (id: string) => { const s = store.get(id); return s.state === "error" ? s.message : ""; };

  return (
    <div className={`app${hidden ? " hidden" : ""}`} data-module="gis" aria-hidden={hidden || undefined}>
      <aside className="rail">
        <div className="brand"><Logo size={134} /><div className="brand-text">Utica<small>Map and spatial reference</small></div></div>
        {moduleNav}
        <UnitSearch
          status={statusOf(UNITS_LAYER)}
          operators={state.unitOperators}
          onNeedLayer={needUnits}
          onPick={pickSearchHit}
        />
        <UnitFilter
          status={statusOf(UNITS_LAYER)}
          operators={state.unitOperators}
          onNeedLayer={needUnits}
          onToggle={(operator) => { dispatch({ type: "TOGGLE_UNIT_OPERATOR", operator }); dispatch({ type: "SET_VISIBLE", id: UNITS_LAYER, visible: true }); }}
          onClear={() => dispatch({ type: "SET_UNIT_OPERATORS", operators: [] })}
        />
        <LayerPanel defs={defs} statusOf={statusOf} viewOf={dataFor} state={state} dispatch={dispatch} onZoom={zoomToLayer} onRetry={(id) => void store.retry(id).catch(() => undefined)} loadLayer={(id) => store.load(id)} subsets={{ [FRIO_UNITS]: { ids: tags, colors } }} />
        <div className="rail-foot">EPSG:4326 GeoJSON, vector only. Click the map to identify the township, county and phase window at that point.</div>
      </aside>
      <div className="main">
        <header className="topbar">
          <h1>GIS</h1>
          <div className="gis-toolbar">
            <span className="muted" data-testid="gis-status">{loading ? <><span className="spinner" /> Loading reference layers</> : `${readyLayers().length} layers · ${totalFeatures.toLocaleString()} features`}</span>
            <button className="btn secondary" onClick={zoomToExtent} disabled={!ready || loadedCount === 0} data-testid="zoom-extent">Zoom to Utica extent</button>
            {state.selection && <button className="btn secondary" onClick={() => dispatch({ type: "CLEAR_SELECTION" })} data-testid="clear-selection">Clear selection</button>}
            <label className={`gis-switch${state.selectMode ? " on" : ""}`} title="While on, clicking a unit adds it to or removes it from the analysis list">
              <input type="checkbox" role="switch" checked={state.selectMode} onChange={(e) => setSelectMode(e.target.checked)} data-testid="select-units" />
              <span className="gis-switch-track" aria-hidden="true"><span className="gis-switch-thumb" /></span>
              Select units
            </label>
            {(state.selectMode || picks.length > 0) && <span className="gis-picks" data-testid="picks-count">{picks.length === 0 ? "Click units to add them" : `${picks.length} unit${picks.length === 1 ? "" : "s"} selected`}</span>}
            {picks.length > 0 && onOpenUnitAnalysis && <button className="btn primary" onClick={onOpenUnitAnalysis} data-testid="open-unit-analysis">Open in Deal Model</button>}
            {picks.length > 0 && <button className="btn secondary" onClick={() => setPicks([])} data-testid="clear-picks">Clear units</button>}
            <label className={`gis-switch${state.tagMode ? " on" : ""}`} title="While on, clicking a Frio unit adds it to the Deal Model as a slot, or removes it">
              <input type="checkbox" role="switch" checked={state.tagMode} onChange={(e) => setTagMode(e.target.checked)} data-testid="tag-frio" />
              <span className="gis-switch-track" aria-hidden="true"><span className="gis-switch-thumb" /></span>
              Tag Frio units
            </label>
            {(state.tagMode || tags.length > 0) && <span className="gis-picks" data-testid="frio-tag-count">{tags.length === 0 ? "Click Frio units to add them to the model" : `${tags.length} Frio unit${tags.length === 1 ? "" : "s"} in the model`}</span>}
            {tags.length > 0 && onOpenFrioUnits && <button className="btn primary" onClick={onOpenFrioUnits} data-testid="open-frio-units">Open Frio units</button>}
          </div>
        </header>
        <div className="gis-stage">
          <UticaMap adapter={adapter} initialView={state.view ?? FALLBACK_VIEW} events={events} hidden={hidden} />
          {(mapStatus.state !== "ready" || errors.length > 0) && (
            <div className="gis-overlay">
              {mapStatus.state === "loading" && <Banner kind="info"><span className="spinner" /> Loading map library…</Banner>}
              {mapStatus.state === "error" && <Banner kind="error">The map library could not be loaded ({mapStatus.message}). Check network access to cdnjs.cloudflare.com and reload.</Banner>}
              {mapStatus.state === "ready" && errors.length > 0 && <Banner kind="warn">{errors.map((d) => `${d.name}: ${errorText(d.id)}`).join(" · ")}</Banner>}
            </div>
          )}
          {state.selection && state.detailOpen && hits.length > 0 && <FeaturePanel selection={state.selection} hits={hits} dispatch={dispatch} onZoomFeature={zoomToFeature}
            actions={(h) => h.def.id === FRIO_UNITS ? <RiskColorPicker unitId={h.featureId} color={colors[h.featureId] ?? null} onSet={(c) => setColor(h.featureId, c)} where={frioColorsWhere} error={frioColorsError} /> : null} />}
        </div>
      </div>
    </div>
  );
}

/** Risk color for the selected Frio unit: green, yellow or red, or none. */
function RiskColorPicker({ unitId, color, onSet, where, error }: { unitId: string; color: FrioRiskColor | null; onSet: (c: FrioRiskColor | null) => void; where: "db" | "local" | null; error: string | null }) {
  return (
    <div className="gis-risk" data-testid="frio-risk-picker">
      <div className="kicker">Risk color</div>
      <div className="gis-risk-row" role="radiogroup" aria-label={`Risk color for ${unitId}`}>
        {RISK_COLORS.map((c) => (
          <button key={c} role="radio" aria-checked={color === c} className={`gis-risk-btn ${c}${color === c ? " on" : ""}`} onClick={() => onSet(color === c ? null : c)} data-testid={`frio-risk-${c}`}>
            <span className="gis-risk-swatch" aria-hidden="true" />{RISK_COLOR_LABELS[c]}
          </button>
        ))}
        <button className="btn secondary" disabled={color === null} onClick={() => onSet(null)} data-testid="frio-risk-clear">Clear</button>
      </div>
      <p className="muted">Tagged into the Deal Model, this unit runs at its color's TC risk (set on the Frio Units tab).{where === "local" ? " Colors are kept in this browser only: this copy of the page has no shared storage." : ""}</p>
      {error && <p className="gis-risk-error" role="alert">{error}</p>}
    </div>
  );
}
