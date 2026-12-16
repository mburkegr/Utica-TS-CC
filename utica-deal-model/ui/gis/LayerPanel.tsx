import React from "react";
import type { LayerData, LayerDefinition, LayerFilter, LayerStatus, LegendEntry, Feature, WorkbookSubset } from "../../gis/index";
import { legendFor, attributesCsv, applyLayerFilters, filterOptions, optionLabel, activeFilterCount, layerTotals, formatTotal, xlsxBytes, XLSX_MIME } from "../../gis/index";
import { useDownloads, saveCsv, saveBytes } from "../adapters/downloads";
import type { GisState, GisAction } from "./state/gisReducer";

function Swatch({ e }: { e: LegendEntry }) {
  const line = `var(${e.style.stroke})`;
  if (e.kind === "line") return <span className={`gis-swatch line${e.style.dashArray ? " dashed" : ""}`} style={{ borderTopColor: line, borderTopWidth: Math.max(1, Math.round(e.style.weight)) }} />;
  return <span className="gis-swatch" style={{ background: `var(${e.style.fill})`, opacity: Math.min(1, (e.style.fillOpacity ?? 0.3) + 0.45), border: `1px solid ${line}` }} />;
}

/** Every feature's attributes as a CSV, for layers that opt in (`attributeDownload`). Shown once the layer has loaded. */
function AttributeDownload({ def, status, view }: { def: LayerDefinition; status: LayerStatus; view: LayerData | null }) {
  const dl = useDownloads();
  const [msg, setMsg] = React.useState("");
  if (!def.attributeDownload || status.state !== "ready") return null;
  // The download follows the filters: what is drawn is what is saved.
  const features = (view ?? status.data).collection.features;
  const n = features.length;
  const go = async () => {
    if (!dl) return;
    const r = await saveCsv(dl, def.attributeDownload!.filename, attributesCsv(features));
    setMsg(r === "saved" ? "Saved." : r === "error" ? "Download failed." : "");
  };
  return (
    <div className="gis-sub">
      <button className="btn secondary" onClick={() => void go()} disabled={!dl} data-testid={`layer-download-${def.id}`}
        title={dl ? `All ${n.toLocaleString()} records with every attribute` : "Downloads are available in the published page"}>Download attributes (CSV)</button>
      {msg && <span className="gis-layer-meta"> {msg}</span>}
    </div>
  );
}

/**
 * A workbook built from this layer and the layers it needs (`workbookDownload`), loading those on click. Unfiltered.
 * With a `subset` spec and a non-empty subset from the page (e.g. the Frio units tagged into the model), a second
 * button saves the workbook for just those.
 */
function WorkbookDownload({ def, status, loadLayer, subset }: { def: LayerDefinition; status: LayerStatus; loadLayer: (id: string) => Promise<LayerData>; subset?: WorkbookSubset }) {
  const dl = useDownloads();
  const [msg, setMsg] = React.useState<{ which: "all" | "subset"; text: string } | null>(null);
  const [busy, setBusy] = React.useState<"all" | "subset" | null>(null);
  const spec = def.workbookDownload;
  if (!spec || status.state !== "ready") return null;
  const sub = spec.subset && subset && subset.ids.length > 0 ? subset : undefined;
  const go = async (which: "all" | "subset") => {
    if (!dl) return;
    setBusy(which); setMsg(null);
    try {
      const ids = [def.id, ...spec.needs];
      const loaded = await Promise.all(ids.map((id) => loadLayer(id)));
      const data = Object.fromEntries(ids.map((id, i) => [id, loaded[i].collection.features.map((f) => (f.properties ?? {}) as Record<string, unknown>)]));
      const asOf = new Date().toLocaleDateString("en-US");
      const sheets = which === "subset" ? spec.sheets(data, asOf, sub) : spec.sheets(data, asOf);
      const r = await saveBytes(dl, which === "subset" ? spec.subset!.filename : spec.filename, xlsxBytes(sheets), XLSX_MIME);
      setMsg({ which, text: r === "saved" ? "Saved." : r === "error" ? "Download failed." : "" });
    } catch (e: any) {
      setMsg({ which, text: `Could not build the workbook: ${e?.message ?? e}` });
    } finally { setBusy(null); }
  };
  const note = (which: "all" | "subset", testid: string) => msg?.which === which && msg.text ? <span className="gis-layer-meta" data-testid={testid}> {msg.text}</span> : null;
  return (
    <>
      <div className="gis-sub">
        <button className="btn secondary" onClick={() => void go("all")} disabled={!dl || busy !== null} data-testid={`layer-workbook-${def.id}`}
          title={dl ? "Every record, whatever the filters, as an Excel workbook" : "Downloads are available in the published page"}>{busy === "all" ? "Building…" : spec.label}</button>
        {note("all", `layer-workbook-msg-${def.id}`)}
      </div>
      {sub && (
        <div className="gis-sub">
          <button className="btn secondary" onClick={() => void go("subset")} disabled={!dl || busy !== null} data-testid={`layer-workbook-subset-${def.id}`}
            title={dl ? `Only the ${sub.ids.length} in the model, whatever the filters, as an Excel workbook` : "Downloads are available in the published page"}>{busy === "subset" ? "Building…" : `${spec.subset!.label} (${sub.ids.length})`}</button>
          {note("subset", `layer-workbook-subset-msg-${def.id}`)}
        </div>
      )}
    </>
  );
}

/** One checkbox filter, collapsed to a summary line until opened. Counts are faceted: each option counts the features the other filters keep. */
function FilterBlock({ def, spec, features, selected, dispatch }: { def: LayerDefinition; spec: LayerFilter; features: readonly Feature[]; selected: readonly string[]; dispatch: React.Dispatch<GisAction> }) {
  const [open, setOpen] = React.useState(false);
  const options = React.useMemo(() => {
    const opts = filterOptions(spec, features);
    for (const v of selected) if (!opts.some((o) => o.value === v)) opts.push({ value: v, label: optionLabel(spec, v), count: 0 });
    return opts;
  }, [spec, features, selected]);
  const chosen = new Set(selected);
  const summary = selected.length === 0 ? "All" : selected.length === 1 ? optionLabel(spec, selected[0]) : `${selected.length} selected`;
  return (
    <div className="gis-filter gis-layer-filter" data-testid={`filter-${def.id}-${spec.id}`}>
      {/* The filter's name on its own line, so it is never cut off; the button shows only what is chosen. */}
      <div className="gis-filter-name" id={`filter-name-${def.id}-${spec.id}`} data-testid={`filter-name-${def.id}-${spec.id}`}>{spec.label}</div>
      <button type="button" className="gis-filter-toggle" aria-expanded={open} onClick={() => setOpen((v) => !v)} data-testid={`filter-toggle-${def.id}-${spec.id}`}
        aria-labelledby={`filter-name-${def.id}-${spec.id} filter-summary-${def.id}-${spec.id}`} title={`${spec.label}: ${selected.map((v) => optionLabel(spec, v)).join(", ") || "All"}`}>
        <span className="gis-filter-summary" id={`filter-summary-${def.id}-${spec.id}`}>{summary}</span>
        <span className="gis-filter-chevron" aria-hidden="true">{open ? "▴" : "▾"}</span>
      </button>
      {open && (
        <div className="gis-filter-list" role="group" aria-label={`Filter ${def.name} by ${spec.label}`}>
          {options.map((o) => (
            <label key={o.value} className="gis-filter-option">
              <input type="checkbox" checked={chosen.has(o.value)} onChange={() => dispatch({ type: "TOGGLE_FILTER", id: def.id, filter: spec.id, value: o.value })}
                data-testid={`filter-option-${def.id}-${spec.id}-${o.value || "blank"}`} />
              <span className="gis-filter-operator">{o.label}</span>
              <span className="gis-filter-count">{o.count.toLocaleString()}</span>
            </label>
          ))}
        </div>
      )}
    </div>
  );
}

/** Filters and running totals for a layer that declares them, shown while it is on and loaded. */
function LayerFilters({ def, status, view, state, dispatch }: { def: LayerDefinition; status: LayerStatus; view: LayerData | null; state: GisState; dispatch: React.Dispatch<GisAction> }) {
  if (status.state !== "ready" || (!def.filters?.length && !def.totals?.length)) return null;
  const raw = status.data;
  const sel = state.filters[def.id] ?? {};
  const shown = view ?? raw;
  const active = activeFilterCount(sel);
  const totals = def.totals ? layerTotals(def.totals, shown.collection.features) : [];
  return (
    <div className="gis-layer-filters" data-testid={`filters-${def.id}`}>
      {(def.filters ?? []).map((spec) => {
        const others = applyLayerFilters(def, raw, { ...sel, [spec.id]: [] });
        return <FilterBlock key={spec.id} def={def} spec={spec} features={others.collection.features} selected={sel[spec.id] ?? []} dispatch={dispatch} />;
      })}
      {active > 0 && (
        <button type="button" className="gis-filter-clear" onClick={() => dispatch({ type: "CLEAR_FILTERS", id: def.id })} data-testid={`filters-clear-${def.id}`}>
          {shown.featureCount.toLocaleString()} of {raw.featureCount.toLocaleString()} shown · clear filters
        </button>
      )}
      {totals.length > 0 && (
        <dl className="gis-totals" data-testid={`totals-${def.id}`}>
          {totals.map(({ total, value }) => (
            <React.Fragment key={total.key}><dt>{total.label}</dt><dd data-total={total.key}>{formatTotal(total, value)}</dd></React.Fragment>
          ))}
        </dl>
      )}
    </div>
  );
}

function LayerRow({ def, status, view, state, dispatch, onZoom, onRetry, loadLayer, subsets }: { def: LayerDefinition; status: LayerStatus; view: LayerData | null; state: GisState; dispatch: React.Dispatch<GisAction>; onZoom: (id: string) => void; onRetry: (id: string) => void; loadLayer?: (id: string) => Promise<LayerData>; subsets?: Readonly<Record<string, WorkbookSubset>> }) {
  const visible = state.visible[def.id] ?? false;
  const legend = legendFor(def);
  const filtered = status.state === "ready" && view && view.featureCount !== status.data.featureCount;
  const meta = status.state === "ready" ? (filtered ? `${view!.featureCount.toLocaleString()} of ${status.data.featureCount.toLocaleString()}` : `${status.data.featureCount.toLocaleString()} features`)
    : status.state === "loading" ? <span className="spinner" aria-label="loading" />
    : status.state === "error" ? (status.code === "not_published" ? "not published" : "failed") : "";
  return (
    <div className="gis-layer" data-layer={def.id} data-status={status.state}>
      <div className="gis-layer-row">
        <label title={def.description}>
          <input type="checkbox" checked={visible} onChange={(e) => dispatch({ type: "SET_VISIBLE", id: def.id, visible: e.target.checked })} data-testid={`layer-toggle-${def.id}`} />
          <span>{def.name}</span>
        </label>
        <span className={`gis-layer-meta${status.state === "error" ? " err" : ""}`} title={status.state === "error" ? status.message : undefined}>{meta}</span>
        {status.state === "error"
          ? <button className="gis-icon-btn" title={`Retry: ${status.message}`} onClick={() => onRetry(def.id)} aria-label={`Retry ${def.name}`}>↻</button>
          : <button className="gis-icon-btn" title={`Zoom to ${def.name}`} onClick={() => onZoom(def.id)} disabled={status.state !== "ready"} data-testid={`layer-zoom-${def.id}`} aria-label={`Zoom to ${def.name}`}>⤢</button>}
      </div>
      {def.label && !def.label.defaultOn && def.label.toggleLabel && (
        <label className="gis-sub">
          <input type="checkbox" checked={state.labels[def.id] ?? false} onChange={(e) => dispatch({ type: "SET_LABELS", id: def.id, on: e.target.checked })} data-testid={`label-toggle-${def.id}`} />
          Show {def.label.toggleLabel}{def.label.minZoom !== undefined ? <span className="gis-layer-meta"> (zoom in)</span> : null}
        </label>
      )}
      {visible && <LayerFilters def={def} status={status} view={view} state={state} dispatch={dispatch} />}
      {visible && <AttributeDownload def={def} status={status} view={view} />}
      {visible && loadLayer && <WorkbookDownload def={def} status={status} loadLayer={loadLayer} subset={def.workbookDownload?.subset ? subsets?.[def.workbookDownload.subset.of] : undefined} />}
      {visible && legend.length > 0 && (
        <div className="gis-legend" data-testid={`legend-${def.id}`}>
          {legend.map((e) => <div key={e.key} className="gis-legend-row"><Swatch e={e} /><span>{e.label}</span></div>)}
        </div>
      )}
    </div>
  );
}

/** A collapsible section of grouped layers (e.g. Frio). Opens by itself when one of its layers is on. */
function LayerGroup({ name, children, anyVisible }: { name: string; children: React.ReactNode; anyVisible: boolean }) {
  const [open, setOpen] = React.useState(anyVisible);
  return (
    <div className="gis-group" data-testid={`layer-group-${name}`}>
      <button type="button" className="gis-group-head" aria-expanded={open} onClick={() => setOpen((v) => !v)} data-testid={`layer-group-toggle-${name}`}>
        <span>{name}</span><span className="gis-filter-chevron" aria-hidden="true">{open ? "▴" : "▾"}</span>
      </button>
      {open && <div className="gis-group-body">{children}</div>}
    </div>
  );
}

export function LayerPanel({ defs, statusOf, viewOf = () => null, state, dispatch, onZoom, onRetry, loadLayer, subsets }: { defs: readonly LayerDefinition[]; statusOf: (id: string) => LayerStatus; viewOf?: (id: string) => LayerData | null; state: GisState; dispatch: React.Dispatch<GisAction>; onZoom: (id: string) => void; onRetry: (id: string) => void; loadLayer?: (id: string) => Promise<LayerData>; subsets?: Readonly<Record<string, WorkbookSubset>> }) {
  const reference = defs.filter((d) => d.tier === "reference"), optional = defs.filter((d) => d.tier === "optional");
  const loose = optional.filter((d) => !d.group);
  const groups = [...new Set(optional.flatMap((d) => (d.group ? [d.group] : [])))];
  // Panel lists counties first (the framework), then townships, then the phase overlay; draw order is the reverse.
  const byPanelOrder = (a: LayerDefinition, b: LayerDefinition) => b.zIndex - a.zIndex;
  const row = (d: LayerDefinition) => <LayerRow key={d.id} def={d} status={statusOf(d.id)} view={viewOf(d.id)} state={state} dispatch={dispatch} onZoom={onZoom} onRetry={onRetry} loadLayer={loadLayer} subsets={subsets} />;
  return (
    <div className="gis-rail" data-testid="layer-panel">
      <h4>Reference layers</h4>
      {[...reference].sort(byPanelOrder).map(row)}
      <h4>Layer library</h4>
      {optional.length === 0
        ? <div className="gis-empty" data-testid="optional-empty">No optional layers registered yet. Producing wells, Dale wells, units and opportunities will appear here, off by default and loaded on demand.</div>
        : [...loose].sort(byPanelOrder).map(row)}
      {groups.map((g) => {
        const members = optional.filter((d) => d.group === g).sort(byPanelOrder);
        return <LayerGroup key={g} name={g} anyVisible={members.some((d) => state.visible[d.id])}>{members.map(row)}</LayerGroup>;
      })}
    </div>
  );
}
