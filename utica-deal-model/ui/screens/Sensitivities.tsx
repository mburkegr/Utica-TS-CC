import React from "react";
import { useApp } from "../state/context";
import { Section, Row, Toggle, NumberField, Banner, Select } from "../components/fields";
import { Heatmap } from "../charts/Heatmap";
import { ScenarioMatrix } from "../charts/ScenarioMatrix";
import { DealCharts } from "../charts/DealCharts";
import { computeBases, buildStandardSpecs, buildCarryEntrySpecs, runTwoWaySensitivity, runScenarioMatrix, SCENARIO_DC_STEP } from "../../engine/index";
import type { SensitivitySpec } from "../../engine/index";
import { prepareRun } from "../adapters/prepareRun";
import { sensitivityToggles, specSignature } from "../adapters/sensitivityState";
import { equivalentBids } from "../adapters/equivalentBid";
import { carryValueBasis, carryValuePerAcre, carryForValue, carryValueRates } from "../../engine/index";
import { fmtNumber, fmtPct } from "../format/format";
import { ExportButtons } from "../components/ExportButtons";
import { sensitivityGridCsv, scenarioCsv, safeFileStem } from "../format/csv";

export function Sensitivities() {
  const { state, dispatch, data, busy, setBusy } = useApp();
  const base = state.results.base;
  const stale = state.results.signature !== null && state.results.signature !== currentSignature(state);
  const stem = safeFileStem(state.ui.opportunityName);
  if (!base || state.results.signature === null) return <Banner kind="info">Run the base model first.</Banner>;

  // Sensitivity cases are built from the same prepared inputs the base run used; the engine copies them per run.
  const run = prepareRun(state.inputs, state.ui);
  const caseInputs = { slots: run.slots, inputs: run.deal };
  const toggles = sensitivityToggles(state.ui);
  const bases = computeBases(run.slots, run.deal, toggles);
  const specs = buildStandardSpecs(bases, run.deal, toggles);
  const customs = buildCarryEntrySpecs(bases);
  const carryValid = state.ui.carryStartPct + 6 * state.ui.carryStepPct <= 100;
  const sig = state.results.signature;
  const specSig = (s: SensitivitySpec) => specSignature(sig, s);
  const generatedCount = [...specs, ...customs].filter((x) => state.results.grids[x.key]?.signature === specSig(x)).length
    + (state.results.scenario?.signature === `${sig}|scenario` ? 1 : 0);

  // Each generate call captures the base-run signature it was started from; the reducer drops the result
  // if a newer base run completed in between, so partial or stale grids never overwrite the latest run.
  // One control builds every table in sequence, yielding to the browser between
  // tables so the progress line paints. Each result carries the base-run
  // signature it started from, so a newer base run discards stale grids.
  const allSpecs = (): SensitivitySpec[] => [...specs, ...customs.filter((c) => c.key !== "carry_dc_custom" || carryValid)];
  const generateAll = (includeScenario: boolean) => {
    if (busy) return;
    const baseSignature = sig;
    const queue = allSpecs();
    const total = queue.length + (includeScenario ? 1 : 0);
    let done = 0;
    const step = () => {
      const spec = queue.shift();
      if (spec) {
        setBusy(`${spec.title} (${done + 1} of ${total})`);
        setTimeout(() => {
          try { const grid = runTwoWaySensitivity(caseInputs, spec, bases, data); dispatch({ type: "SET_GRID", key: spec.key, result: { grid, signature: specSig(spec) }, baseSignature }); }
          finally { done += 1; step(); }
        }, 0);
        return;
      }
      if (includeScenario) {
        setBusy(`Scenario matrix (${total} of ${total})`);
        setTimeout(() => {
          try { const r = runScenarioMatrix(caseInputs, bases, data); dispatch({ type: "SET_SCENARIO", result: { ...r, signature: `${sig}|scenario` }, baseSignature }); }
          finally { setBusy(null); }
        }, 0);
        return;
      }
      setBusy(null);
    };
    step();
  };

  const generate = (s: SensitivitySpec) => {
    if (busy) return;
    const baseSignature = sig;
    setBusy(s.key);
    setTimeout(() => {
      try { const grid = runTwoWaySensitivity(caseInputs, s, bases, data); dispatch({ type: "SET_GRID", key: s.key, result: { grid, signature: specSig(s) }, baseSignature }); }
      finally { setBusy(null); }
    }, 10);
  };
  const generateScenario = () => {
    if (busy) return;
    const baseSignature = sig;
    setBusy("scenario");
    setTimeout(() => {
      try { const r = runScenarioMatrix(caseInputs, bases, data); dispatch({ type: "SET_SCENARIO", result: { ...r, signature: `${sig}|scenario` }, baseSignature }); }
      finally { setBusy(null); }
    }, 10);
  };

  const card = (s: SensitivitySpec, enabled = true) => {
    const saved = state.results.grids[s.key];
    const current = saved && saved.signature === specSig(s);
    return (
      <Section key={s.key} title={s.title} note={s.caption} right={<Row>
        {current
          ? <ExportButtons filename={`${stem}_${safeFileStem(s.title.replace(/ Sensitivity$/, ""))}_Sensitivity.csv`} csv={() => sensitivityGridCsv(saved.grid)} />
          : <span className="status">{saved ? "Needs refresh" : !enabled ? "Carry range out of bounds" : "Not generated"}</span>}
        <button className="btn secondary" data-generate={s.key} disabled={stale || !enabled || busy !== null} onClick={() => generate(s)} title="Recalculate just this table">{current ? "Refresh" : "Generate"}</button></Row>}>
        {current ? <div className="two-up"><Heatmap grid={saved.grid} metric="irr" title="IRR" reverseY={Boolean(s.forcing)} /><Heatmap grid={saved.grid} metric="moic" title="MOIC" reverseY={Boolean(s.forcing)} /></div>
          : <p className="muted">{stale ? "Rerun the base model, then generate the tables." : !enabled ? "Adjust the carry range so all seven levels are 100% or less." : "Not calculated yet."}</p>}
      </Section>
    );
  };

  return (
    <>
      {stale && <Banner kind="warn">Inputs have changed since the model was last run. Rerun the base model before generating sensitivities.</Banner>}
      <Section title="Sensitivity tables" note={`D&C, TC risk and NGL yield sensitivities add the same delta to every slot's own value, and axis labels show the net-acre-weighted base.${run.deal.pricingMode === "file" ? " In monthly pricing mode, oil and gas sensitivities shift the entire deck by the change from the base terminal price and apply the sensitivity value as the new terminal flat price." : ""}`}>
        <Row>
          <button className="btn primary generate-all" data-testid="generate-all" disabled={stale || busy !== null} onClick={() => generateAll(true)}>
            {busy ? <><span className="spinner dark" /> Generating...</> : `Generate all tables (${allSpecs().length + 1})`}
          </button>
          <button className="btn secondary" data-testid="generate-all-no-scenario" disabled={stale || busy !== null} onClick={() => generateAll(false)} title="Skip the 189-run scenario matrix">Tables only</button>
          <span className="progress">{busy ? busy : `${generatedCount} of ${allSpecs().length + 1} current`}</span>
        </Row>
        <Row>
          <Toggle label="Use TC risk as the main (row) variable" checked={state.ui.useTcRiskAsMain} onChange={(v) => dispatch({ type: "SET_UI", patch: { useTcRiskAsMain: v } })} help="Off = $/acre bid is the row variable" />
          <Toggle label="Use 5% D&C steps" checked={state.ui.useDcPctSteps} onChange={(v) => dispatch({ type: "SET_UI", patch: { useDcPctSteps: v } })} help="Off = $50/ft increments" />
        </Row>

      </Section>
      {specs.map((s) => card(s))}
      <GroupDivider title="Carry and entry sensitivities" />
      <Section title="Carry / entry sensitivities" note="Seven user-defined carry or $/acre levels. Carry vs D&C forces acquisition to $1/acre and applies its own carry to every slot, so it works without any carry set on the deal; $/acre vs D&C forces carry off on every slot. Generate both to see the bid each carry is worth.">
        <Row>
          <Select label="Carry structure for this table" value={state.ui.carrySensType ?? "cost"} width={300}
            options={[{ value: "cost", label: "Cost carry: keep WI, pay seller's D&C" }, { value: "wi_given_up", label: "WI given up (earning / farmout)" }]}
            onChange={(v) => dispatch({ type: "SET_UI", patch: { carrySensType: v } })} />
          {(state.ui.carrySensType ?? "cost") === "cost" &&
            <NumberField label="Seller keeps (x our net acres)" value={state.ui.carrySensSellerMultiple ?? 1.0} step={0.25} min={0} decimals={2} suffix="x" width={190}
              help="The seller's retained acres, whose D&C we carry, as a multiple of our net acres. 1.00x: the seller keeps as many acres as it sells us (sells 80 of 160). A slot with seller net acres entered on Carry & Dale uses those instead."
              onChange={(v) => dispatch({ type: "SET_UI", patch: { carrySensSellerMultiple: v } })} />}
        </Row>
        <Row>
          <NumberField label="Starting carry (%)" value={state.ui.carryStartPct} step={1} min={0} max={100} decimals={1} suffix="%" onChange={(v) => dispatch({ type: "SET_UI", patch: { carryStartPct: v } })} />
          <NumberField label="Carry step (%)" value={state.ui.carryStepPct} step={0.5} min={0.1} decimals={1} suffix="%" onChange={(v) => dispatch({ type: "SET_UI", patch: { carryStepPct: v } })} />
          <NumberField label="Starting $/acre" value={state.ui.bidStart ?? bases.baseBid} step={250} min={1} decimals={0} prefix="$" onChange={(v) => dispatch({ type: "SET_UI", patch: { bidStart: v } })} />
          <NumberField label="$/acre step" value={state.ui.bidStep} step={50} min={1} decimals={0} prefix="$" onChange={(v) => dispatch({ type: "SET_UI", patch: { bidStep: v } })} />
        </Row>
        {!carryValid && <Banner kind="warn">Starting carry + six carry steps must be 100% or less.</Banner>}
      </Section>
      {customs.map((s) => card(s, s.key !== "carry_dc_custom" || carryValid))}
      <EquivalentBids />
      <CarryValueTables />
      <GroupDivider title="Charts" />
      <DealCharts r={base} />
      <Section title={`Scenario matrix: IRR vs $/acre bid (color = D&C at base ±$${SCENARIO_DC_STEP.toFixed(0)}/ft, size = TC risk 80/100/120%, pricing ±$5 oil / ±$0.25 gas)`}
        right={<Row><span className="status">{state.results.scenario?.signature === `${sig}|scenario` ? "Generated" : "Not generated"}</span>
          {state.results.scenario?.signature === `${sig}|scenario` && <ExportButtons filename={`${stem}_Scenario_Matrix.csv`} csv={() => scenarioCsv(state.results.scenario!.points)} />}
          <button className="btn secondary" data-generate="scenario" disabled={stale || busy !== null} onClick={generateScenario} title="Recalculate just the scenario matrix">{state.results.scenario?.signature === `${sig}|scenario` ? "Refresh" : "Generate"}</button></Row>}>
        {state.results.scenario?.signature === `${sig}|scenario`
          ? <ScenarioMatrix points={state.results.scenario.points} dcLabels={state.results.scenario.dcLabels} pricingLabels={state.results.scenario.pricingLabels} baseBid={bases.baseBid} baseTcRisk={bases.baseTcRisk} />
          : <p className="muted">Not calculated yet. 189 model runs, about two seconds.</p>}
      </Section>
    </>
  );
}

/**
 * Beside the carry and $/acre tables: for each carry level, the $/acre bid that
 * gives the same IRR at base D&C, read off the two generated tables.
 */
function EquivalentBids() {
  const { state } = useApp();
  const sig = state.results.signature;
  const run = prepareRun(state.inputs, state.ui);
  const bases = computeBases(run.slots, run.deal, sensitivityToggles(state.ui));
  const [carrySpec, bidSpec] = buildCarryEntrySpecs(bases);
  const cg = state.results.grids[carrySpec.key], bg = state.results.grids[bidSpec.key];
  const ready = sig !== null && cg?.signature === specSignature(sig, carrySpec) && bg?.signature === specSignature(sig, bidSpec);
  return (
    <Section title="Carry vs. $/acre: the bid each carry is worth" note="At base D&C, each carry level's IRR from the Carry table, and the $/acre bid with the same IRR from the $/Acre table (straight-line between its levels). Outside the $/acre range, widen it with the starting $/acre and step above.">
      {!ready ? <p className="muted" data-testid="equiv-bid-empty">Generate both Carry vs. D&C and $/Acre vs. D&C to compare.</p> : (
        <div className="table-wrap"><table className="mini" data-testid="equiv-bid-table">
          <thead><tr><th>Carry</th><th className="num">IRR (carry, $1/acre)</th><th className="num">Equivalent $/acre bid</th></tr></thead>
          <tbody>{equivalentBids(cg.grid, bg.grid, bases.baseDc).map((r) => (
            <tr key={r.carry}><td>{fmtPct(r.carry, 1)}</td><td className="num">{fmtPct(r.irr, 1)}</td>
              <td className="num">{r.bid !== null ? fmtNumber(r.bid, 0, "$") : r.side === "above" ? `above ${fmtNumber(r.bound, 0, "$")}` : r.side === "below" ? `below ${fmtNumber(r.bound, 0, "$")}` : "-"}</td></tr>))}
          </tbody>
        </table></div>)}
    </Section>
  );
}

/**
 * Carry value per net acre at the discount rates typed in: the $/acre bid each
 * carry level is worth, and the carry worth a chosen $/acre. Uses the carry
 * table's structure and levels, so it works with no carry on the deal.
 */
function CarryValueTables() {
  const { state, dispatch, data } = useApp();
  const ui = state.ui;
  const sig = state.results.signature;
  const stale = sig !== null && sig !== currentSignature(state);
  const run = prepareRun(state.inputs, ui);
  const toggles = sensitivityToggles(ui);
  const bases = computeBases(run.slots, run.deal, toggles);
  const start = ui.carryPvStartPct ?? 5, step = ui.carryPvStepPct ?? 2.5;
  const target = ui.carryPvMatchBid ?? bases.baseBid;
  const setupKey = `${sig}|${toggles.carrySensType}|${toggles.carrySensSellerMultiple}`;
  const basis = React.useMemo(() => {
    if (sig === null || stale || run.errors.length) return null;
    try { return carryValueBasis({ slots: run.slots, inputs: run.deal }, bases, data); } catch { return null; }
  }, [setupKey, stale]);
  const rates: (number | null)[] = [null, ...carryValueRates(start, step)];
  const rateLabel = (r: number | null) => (r === null ? "Undiscounted" : `PV ${fmtNumber(r * 100, Math.round(r * 1000) % 10 ? 1 : 0)}%`);
  const levels = bases.carrySensValues;
  const isCost = (toggles.carrySensType ?? "cost") === "cost";
  return (
    <Section title="Carry value per net acre" note={`What a carry is worth as a $/acre bid, at the discount rates below, discounted to the effective date the way Excel's XNPV does. ${isCost
      ? "Cost carry: the present value of the D&C we pay on the seller's share (seller's acres per the carry setup above)."
      : "WI given up: the present value of the operating cash flow (revenue less taxes and LOE, no capex) on the WI the carried party gets from first production, as in a PV Offer."} Per net acre on the deal's ${fmtNumber(basis?.netAcres ?? 0, 1)} net acres. Uses the carry structure and carry levels set above; no carry is needed on the deal.`}>
      <Row>
        <NumberField label="First discount rate (%)" value={start} step={0.5} min={0} decimals={1} suffix="%" onChange={(v) => dispatch({ type: "SET_UI", patch: { carryPvStartPct: v } })} />
        <NumberField label="Discount rate step (%)" value={step} step={0.5} min={0.1} decimals={1} suffix="%" onChange={(v) => dispatch({ type: "SET_UI", patch: { carryPvStepPct: v } })} />
        <NumberField label="$/acre to match" value={target} step={250} min={1} decimals={0} prefix="$" help="The carry worth this $/acre is shown at each discount rate. Defaults to the deal's bid." onChange={(v) => dispatch({ type: "SET_UI", patch: { carryPvMatchBid: v } })} />
      </Row>
      {!basis ? <p className="muted" data-testid="carry-value-empty">{stale ? "Rerun the base model to refresh these tables." : "Run the base model to see carry values."}</p> : (
        <div>
          <div className="table-wrap" style={{ marginBottom: 12 }}><table className="mini" data-testid="carry-value-table">
            <thead><tr><th>$/acre the carry is worth</th>{levels.map((c) => <th key={c} className="num">{fmtPct(c, 1)} carry</th>)}</tr></thead>
            <tbody>{rates.map((r) => { const v = carryValuePerAcre(basis, r); return (
              <tr key={String(r)} data-rate={r ?? "undiscounted"}><td>{rateLabel(r)}</td>{levels.map((c) => <td key={c} className="num">{fmtNumber(c * v, 0, "$")}</td>)}</tr>); })}
            </tbody>
          </table></div>
          <div className="table-wrap"><table className="mini" data-testid="carry-match-table">
            <thead><tr><th>Carry worth {fmtNumber(target, 0, "$")}/acre</th><th className="num">Carry</th><th className="num">Value of a 100% carry</th></tr></thead>
            <tbody>{rates.map((r) => { const k = carryForValue(basis, r, target); return (
              <tr key={String(r)} data-rate={r ?? "undiscounted"}><td>{rateLabel(r)}</td>
                <td className="num">{k === null ? "-" : k > 1 ? "over 100%" : fmtPct(k, 2)}</td>
                <td className="num">{fmtNumber(carryValuePerAcre(basis, r), 0, "$")}/ac</td></tr>); })}
            </tbody>
          </table></div>
        </div>)}
    </Section>
  );
}

import { inputSignature } from "../state/signature";
import type { AppState } from "../state/types";
function currentSignature(s: AppState) { return inputSignature(s.inputs, s.ui.includeSlot); }

/** A labelled rule between the page's groups: standard tables, carry/entry tables, charts. */
function GroupDivider({ title }: { title: string }) {
  return <div className="group-divider" role="separator" aria-label={title} data-group-divider={title}><span>{title}</span></div>;
}

