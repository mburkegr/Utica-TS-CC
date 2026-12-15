import React from "react";
import type { EngineData, FullCycleSummary } from "../engine/index";
import { runDeal, runStandaloneSlots, fullCycleSummary } from "../engine/index";
import { AppContext } from "./state/context";
import { reducer } from "./state/reducer";
import { initialState } from "./state/defaults";
import type { AppState, TabKey } from "./state/types";
import { inputSignature } from "./state/signature";
import { loadDraft, saveDraft, DRAFT_DEBOUNCE_MS } from "./state/draft";
import { prepareRun } from "./adapters/prepareRun";
import { Development } from "./screens/Development";
import { PricingNgl } from "./screens/PricingNgl";
import { CostsTaxes } from "./screens/CostsTaxes";
import { CarryDale } from "./screens/CarryDale";
import { Results } from "./screens/Results";
import { Sensitivities } from "./screens/Sensitivities";
import { AcreageTrade } from "./screens/AcreageTrade";
import { UnitAnalysis, type UnitAnalysisProps } from "./screens/UnitAnalysis";
import { ArchivedDeals } from "./screens/ArchivedDeals";
import { FrioUnits } from "./screens/FrioUnits";
import { Pdp } from "./screens/Pdp";
import type { FrioUnitInfo } from "../gis/index";
import { ArchiveContext, useArchiveValue } from "./state/archiveContext";
import type { ArchiveStore } from "./adapters/archive";
import type { PdpArchiveStore } from "./adapters/pdpArchive";
import type { RiskColorMap } from "./adapters/frioRisk";
import { PdpArchiveStoreContext } from "./state/pdpArchiveContext";
import { safeFileStem } from "./format/csv";
import { compareCurveNames } from "./format/curveOrder";
import { curveOptionLabel } from "./format/curveLabel";
import { Banner } from "./components/fields";
import { FootnoteScope, FootnoteList } from "./components/footnotes";
import { Logo } from "./components/Logo";
import { fmtPct, fmtMultiple } from "./format/format";

const TABS: { key: TabKey; label: string }[] = [
  { key: "development", label: "Development" }, { key: "pricing", label: "Pricing & NGL" },
  { key: "costs", label: "Costs & Taxes" }, { key: "carry", label: "Carry & Dale" }, { key: "results", label: "Results" }, { key: "sensitivities", label: "Sensitivities" }, { key: "trade", label: "Acreage Trade" }, { key: "pdp", label: "PDP Valuation" },
  { key: "units", label: "Unit Analysis" }, { key: "frio", label: "Frio Units" }, { key: "archive", label: "Archived Deals" },
];

export interface AppBrand { title: string; subtitle: string }
const DEFAULT_BRAND: AppBrand = { title: "Utica Deal Model", subtitle: "Acreage underwriting" };

/**
 * Deal Model module. `moduleNav` and `hidden` are shell hooks only: the shell
 * renders the module switch under the brand and hides this module (keeping its
 * state mounted) while another module is active. No behavior below changes.
 */
const NO_UNITS: UnitAnalysisProps = { rows: [], onRemove: () => undefined, onClear: () => undefined };

/**
 * `unitAnalysis` is the shell's GIS unit selection, shown on the Unit Analysis
 * tab; `focusTab` lets the shell open a tab (a new `n` each time it asks).
 * `frioToggle` tags or untags a Frio unit clicked on the map (a new `n` each
 * click), and `onFrioUnitIds` reports the tagged units, which live in the
 * model's slots, so the map can outline them.
 */
export function App({ data, initial, restoreDraft = true, moduleNav, hidden = false, brand = DEFAULT_BRAND, unitAnalysis = NO_UNITS, focusTab = null, frioToggle = null, onFrioUnitIds, archiveStore, pdpArchiveStore, frioRisk }: {
  data: EngineData; initial?: AppState; restoreDraft?: boolean; moduleNav?: React.ReactNode; hidden?: boolean; brand?: AppBrand;
  unitAnalysis?: UnitAnalysisProps; focusTab?: { tab: TabKey; n: number } | null;
  frioToggle?: { unit: FrioUnitInfo; n: number } | null; onFrioUnitIds?: (ids: string[]) => void;
  /** Archive store for the Archived Deals tab: omit to use the published page's db; null for none (tests pass their own). */
  archiveStore?: ArchiveStore | null;
  /** Store for archived PDP packages, the same way: omit for the page's db, null for none. */
  pdpArchiveStore?: PdpArchiveStore | null;
  /** Frio risk colors set on the map; each tagged unit's slot runs at its color's TC risk once they have loaded. */
  frioRisk?: { loaded: boolean; colors: RiskColorMap };
}) {
  const archive = useArchiveValue(archiveStore);
  const [state, dispatch] = React.useReducer(reducer, undefined, () => {
    const base = initial ?? initialState(data.priceDeck);
    if (initial || !restoreDraft) return base;
    const d = loadDraft();
    // A draft saved before a trade field existed takes today's default for it.
    return d ? { ...base, inputs: d.inputs, ui: { ...base.ui, ...d.ui, trade: { ...base.ui.trade, ...(d.ui.trade ?? {}) }, frio: { ...base.ui.frio, ...(d.ui.frio ?? {}) }, pdp: { ...base.ui.pdp, ...(d.ui.pdp ?? {}) } } } : base;
  });
  const [restored] = React.useState(() => !initial && restoreDraft && loadDraft() !== null);

  React.useEffect(() => { if (focusTab) dispatch({ type: "SET_UI", patch: { tab: focusTab.tab } }); }, [focusTab?.n]);
  React.useEffect(() => { if (frioToggle) dispatch({ type: "FRIO_TOGGLE", unit: frioToggle.unit }); }, [frioToggle?.n]);
  const frioIds = state.inputs.slots.flatMap((s) => (s.frioUnitId ? [s.frioUnitId] : [])).join("\n");
  React.useEffect(() => { onFrioUnitIds?.(frioIds ? frioIds.split("\n") : []); }, [frioIds]);
  // A colored unit's slot follows its color: re-applied when the colors change, a unit is tagged, or its TC risk is edited.
  const frioRiskKey = state.inputs.slots.map((s) => (s.frioUnitId ? `${s.frioUnitId}:${s.tcRisk}` : "")).join("|");
  React.useEffect(() => { if (frioRisk?.loaded) dispatch({ type: "FRIO_APPLY_COLORS", colors: frioRisk.colors }); }, [frioRisk?.loaded, frioRisk?.colors, frioRiskKey]);

  // Debounced working-draft autosave of the canonical inputs.
  React.useEffect(() => {
    const t = setTimeout(() => saveDraft(state), DRAFT_DEBOUNCE_MS);
    return () => clearTimeout(t);
  }, [state.inputs, state.ui.includeSlot, state.ui.opportunityName, state.ui.chartWindow, state.ui.trade, state.ui.frio, state.ui.pdp]);

  // Dropdown shows base lateral and the curve's EURs so a mis-picked curve is visible before running.
  const tcOptions = React.useMemo(() => [...data.typeCurves.values()].map((c) => ({
    value: c.name,
    label: curveOptionLabel(c),
  })).sort((a, b) => compareCurveNames(a.value, b.value)), [data]);
  const signature = inputSignature(state.inputs, state.ui.includeSlot);
  const stale = state.results.signature !== null && state.results.signature !== signature;
  const [busy, setBusy] = React.useState<string | null>(null);
  const running = busy === "base";
  const setRunning = (b: boolean) => setBusy(b ? "base" : null);

  const runModel = (opts?: { stay?: boolean }) => {
    const prep = prepareRun(state.inputs, state.ui);
    if (prep.errors.length) { dispatch({ type: "RUN_FAILED", error: prep.errors.join(" "), validation: prep.errors }); return; }
    setRunning(true);
    setTimeout(() => {
      try {
        const base = runDeal(prep.slots, prep.deal, data);
        // One standalone run per slot feeds both the Development columns and the full-cycle table.
        const runs = runStandaloneSlots(prep.slots, prep.deal, data);
        const standalone: Record<number, { irr: number | null; moic: number | null }> = {};
        const fullCycle: Record<number, FullCycleSummary | null> = {};
        for (const [id, run] of Object.entries(runs)) {
          standalone[Number(id)] = run ? { irr: run.irr, moic: run.moic } : { irr: null, moic: null };
          fullCycle[Number(id)] = run ? fullCycleSummary(run) : null;
        }
        dispatch({ type: "RUN_DONE", signature, base, standalone, fullCycle, ranAt: new Date().toISOString(), runInputs: { deal: prep.deal, slots: prep.slots } });
        if (!opts?.stay) dispatch({ type: "SET_UI", patch: { tab: "results" } });
      } catch (e) {
        dispatch({ type: "RUN_FAILED", error: e instanceof Error ? e.message : String(e), validation: [] });
      } finally { setRunning(false); }
    }, 10);
  };

  const r = state.results.base;
  const visited = (k: TabKey) => (k === "results" || k === "sensitivities" ? Boolean(r) : k === "units" ? unitAnalysis.rows.length > 0 : k === "pdp" ? state.ui.pdp.wells.length > 0 : k === "frio" ? frioIds !== "" : k === "archive" ? archive.deals.length > 0 : k === "trade" ? Boolean(state.results.trade) : true);
  return (
    <AppContext.Provider value={{ state, dispatch, data, tcOptions, busy, setBusy, runModel }}>
    <ArchiveContext.Provider value={archive}>
      <div className={`app${hidden ? " hidden" : ""}`} data-module="deal" aria-hidden={hidden || undefined}>
        <aside className="rail">
          <div className="brand"><Logo size={134} /><div className="brand-text">{brand.title}<small>{brand.subtitle}</small></div></div>
          {moduleNav}
          <div className="rail-run"><button className="btn primary run" data-testid="run-model" onClick={() => runModel()} disabled={busy !== null}>{running ? "Running..." : "Run Model"}</button></div>
          <div className="rail-status">
            {busy ? <span className="running"><span className="spinner" /> {busy === "base" ? "Base model" : busy}</span>
              : stale ? <span className="stale">Inputs changed since last run</span>
              : r ? <span>Last run <b data-testid="topbar-irr">{fmtPct(r.irr, 1)}</b> IRR, <b>{fmtMultiple(r.moic)}</b></span>
              : <span>Not run yet</span>}
          </div>
          <nav>{TABS.map((t) => <button key={t.key} className={`tab${t.key === state.ui.tab ? " active" : ""}${visited(t.key) ? " done" : ""}`} onClick={() => dispatch({ type: "SET_UI", patch: { tab: t.key } })}><span>{t.label}</span><span className="dot" /></button>)}</nav>
          <div className="rail-foot">Full type-curve life, economic-limit termination. Reconciled to the Python reference model.</div>
        </aside>
        <div className="main">
          <header className="topbar">
            <h1>{TABS.find((t) => t.key === state.ui.tab)?.label}{state.ui.opportunityName ? <span className="opp"> for {state.ui.opportunityName}</span> : null}</h1>
            <div className="quick">
              {r && !stale && <><span className="q-item">IRR<b>{fmtPct(r.irr, 1)}</b></span><span className="q-item">MOIC<b>{fmtMultiple(r.moic)}</b></span><span className="q-item">Payback<b>{r.payback.paybackYears === null ? "N/A" : `${r.payback.paybackYears.toFixed(1)} yrs`}</b></span></>}
              {stale && <span className="q-item stale">inputs changed, rerun to refresh</span>}
            </div>
          </header>
          <main className="content">
            <FootnoteScope resetKey={state.ui.tab}>
            {restored && state.ui.tab === "development" && <Banner kind="info">Restored your saved working draft from this browser.</Banner>}
            {state.results.error && state.ui.tab !== "development" && <Banner kind="error">{state.results.error}</Banner>}
            {stale && (state.ui.tab === "results") && <Banner kind="warn">Inputs have changed since the model was last run. These results are from the previous inputs; run the model to refresh them.</Banner>}
            {state.ui.tab === "development" && <Development />}
            {state.ui.tab === "pricing" && <PricingNgl />}
            {state.ui.tab === "costs" && <CostsTaxes />}
            {state.ui.tab === "carry" && <CarryDale />}
            {state.ui.tab === "results" && <Results />}
            {state.ui.tab === "sensitivities" && <Sensitivities />}
            {state.ui.tab === "trade" && <AcreageTrade />}
            {state.ui.tab === "pdp" && <PdpArchiveStoreContext.Provider value={pdpArchiveStore}><Pdp /></PdpArchiveStoreContext.Provider>}
            {state.ui.tab === "units" && <UnitAnalysis {...unitAnalysis} stem={safeFileStem(state.ui.opportunityName)} />}
            {state.ui.tab === "frio" && <FrioUnits />}
            {state.ui.tab === "archive" && <ArchivedDeals />}
            <FootnoteList />
            </FootnoteScope>
          </main>
        </div>
      </div>
    </ArchiveContext.Provider>
    </AppContext.Provider>
  );
}
