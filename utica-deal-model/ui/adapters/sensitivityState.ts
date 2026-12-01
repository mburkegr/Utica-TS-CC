/**
 * The sensitivity tables and scenario matrix that are current for the last base
 * run, built with the same engine calls and signature rule as the Sensitivities
 * page, so an export shows exactly what that page shows as generated.
 */
import { computeBases, buildStandardSpecs, buildCarryEntrySpecs } from "../../engine/index";
import type { SensitivitySpec, SensitivityGrid, SensitivityBases } from "../../engine/index";
import type { AppState, ScenarioResult } from "../state/types";
import { prepareRun } from "./prepareRun";

export interface CurrentSensitivities {
  bases: SensitivityBases;
  grids: { spec: SensitivitySpec; grid: SensitivityGrid | null }[];
  scenario: ScenarioResult | null;
}

export function currentSensitivities(state: AppState): CurrentSensitivities | null {
  const sig = state.results.signature;
  if (!state.results.base || sig === null) return null;
  const run = prepareRun(state.inputs, state.ui);
  const toggles = { useTcRiskAsMain: state.ui.useTcRiskAsMain, useDcPctSteps: state.ui.useDcPctSteps, carryStartPct: state.ui.carryStartPct, carryStepPct: state.ui.carryStepPct, bidStart: state.ui.bidStart ?? undefined, bidStep: state.ui.bidStep };
  const bases = computeBases(run.slots, run.deal, toggles);
  const specSig = (s: SensitivitySpec) => `${sig}|${s.key}|${JSON.stringify(s.xValues)}|${JSON.stringify(s.yValues)}|${s.xVariable}|${s.yVariable}`;
  const specs = [...buildStandardSpecs(bases, run.deal, toggles), ...buildCarryEntrySpecs(bases)];
  return {
    bases,
    grids: specs.map((spec) => { const saved = state.results.grids[spec.key]; return { spec, grid: saved && saved.signature === specSig(spec) ? saved.grid : null }; }),
    scenario: state.results.scenario?.signature === `${sig}|scenario` ? state.results.scenario : null,
  };
}
