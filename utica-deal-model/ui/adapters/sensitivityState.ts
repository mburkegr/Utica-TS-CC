/**
 * The sensitivity tables and scenario matrix that are current for the last base
 * run, built with the same engine calls and signature rule as the Sensitivities
 * page, so an export shows exactly what that page shows as generated.
 */
import { computeBases, buildStandardSpecs, buildCarryEntrySpecs } from "../../engine/index";
import type { SensitivitySpec, SensitivityGrid, SensitivityBases } from "../../engine/index";
import type { AppState, ScenarioResult, UiState } from "../state/types";
import { prepareRun } from "./prepareRun";

export interface CurrentSensitivities {
  bases: SensitivityBases;
  grids: { spec: SensitivitySpec; grid: SensitivityGrid | null }[];
  scenario: ScenarioResult | null;
}

/** The sensitivity settings from the page's controls, as the engine takes them. */
export function sensitivityToggles(ui: UiState) {
  return { useTcRiskAsMain: ui.useTcRiskAsMain, useDcPctSteps: ui.useDcPctSteps, carryStartPct: ui.carryStartPct, carryStepPct: ui.carryStepPct,
    bidStart: ui.bidStart ?? undefined, bidStep: ui.bidStep, carrySensType: ui.carrySensType ?? "cost", carrySensSellerMultiple: ui.carrySensSellerMultiple ?? 1.0 };
}

/** A table's identity for a base run: axes and variables, plus the carry setup on a carry table, so changing it marks the table stale. */
export function specSignature(runSig: string, s: SensitivitySpec): string {
  return `${runSig}|${s.key}|${JSON.stringify(s.xValues)}|${JSON.stringify(s.yValues)}|${s.xVariable}|${s.yVariable}${s.carrySetup ? `|${JSON.stringify(s.carrySetup)}` : ""}`;
}

export function currentSensitivities(state: AppState): CurrentSensitivities | null {
  const sig = state.results.signature;
  if (!state.results.base || sig === null) return null;
  const run = prepareRun(state.inputs, state.ui);
  const toggles = sensitivityToggles(state.ui);
  const bases = computeBases(run.slots, run.deal, toggles);
  const specSig = (s: SensitivitySpec) => specSignature(sig, s);
  const specs = [...buildStandardSpecs(bases, run.deal, toggles), ...buildCarryEntrySpecs(bases)];
  return {
    bases,
    grids: specs.map((spec) => { const saved = state.results.grids[spec.key]; return { spec, grid: saved && saved.signature === specSig(spec) ? saved.grid : null }; }),
    scenario: state.results.scenario?.signature === `${sig}|scenario` ? state.results.scenario : null,
  };
}
