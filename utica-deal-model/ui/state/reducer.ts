import type { DealInputs, SlotInput, NglProfile } from "../../engine/index";
import type { AppState, ModelInputs, UiState, GridResult, ScenarioResult, ResultsState, TradeSetup, TradeValuation, FrioStatus, FrioRiskColor, PdpSetup } from "./types";
import { defaultSlot, defaultUi, defaultInputs, defaultTrade, defaultFrio, stripMonthsOf, flatStartFromStrip } from "./defaults";
import type { PriceDeck, DealResult } from "../../engine/index";
import type { FrioUnitInfo } from "../../gis/index";
import { slotFromFrioUnit, frioWells, isUntouchedDefaultSlot } from "../adapters/frioUnits";
import { applyRiskColors, type RiskColorMap } from "../adapters/frioRisk";

export type Action =
  | { type: "SET_DEAL"; patch: Partial<DealInputs> }
  | { type: "SET_SLOT"; slotId: number; patch: Partial<SlotInput> }
  | { type: "SET_SLOT_COUNT"; count: number }
  | { type: "DUPLICATE_SLOT"; slotId: number }
  | { type: "REMOVE_SLOT"; slotId: number }
  | { type: "SET_INCLUDE"; slotId: number; include: boolean }
  | { type: "SET_UI"; patch: Partial<UiState> }
  | { type: "ADD_NGL_PROFILE"; profile: NglProfile }
  | { type: "UPDATE_NGL_PROFILE"; id: string; patch: Partial<Omit<NglProfile, "id">> }
  | { type: "REMOVE_NGL_PROFILE"; id: string }
  | { type: "ASSIGN_NGL_PROFILE"; profileId: string | null; slotIds: number[] | "all" }
  | { type: "RUN_DONE"; signature: string; base: DealResult; standalone: ResultsState["standalone"]; fullCycle?: ResultsState["fullCycle"]; ranAt?: string; runInputs?: ModelInputs }
  | { type: "RUN_FAILED"; error: string; validation: string[] }
  | { type: "SET_GRID"; key: string; result: GridResult; baseSignature: string }
  | { type: "SET_SCENARIO"; result: ScenarioResult; baseSignature: string }
  | { type: "SET_TRADE"; patch: Partial<TradeSetup> }
  | { type: "SET_PDP"; patch: Partial<PdpSetup> }
  | { type: "REMOVE_TRADE_PACKAGE"; id: string }
  | { type: "SET_TRADE_RESULT"; result: TradeValuation }
  | { type: "FRIO_TOGGLE"; unit: FrioUnitInfo }
  | { type: "FRIO_SET_STATUS"; unitId: string; status: FrioStatus }
  | { type: "FRIO_SET_RISKED_FACTOR"; factor: number }
  | { type: "FRIO_REMOVE"; unitId: string }
  | { type: "FRIO_CLEAR" }
  /** The map's risk colors, by UnitID: each tagged unit's slot takes its color's TC risk. */
  | { type: "FRIO_APPLY_COLORS"; colors: RiskColorMap }
  | { type: "FRIO_SET_RISK_FACTOR"; color: FrioRiskColor; factor: number }
  | { type: "LOAD_INPUTS"; inputs: ModelInputs; ui?: Partial<UiState> }
  | { type: "RESET_MODEL"; deck: PriceDeck | null };

const emptyResults = (): ResultsState => ({ signature: null, base: null, standalone: null, fullCycle: null, ranAt: null, runInputs: null, grids: {}, scenario: null, error: null, validation: [], trade: null });

function renumber(slots: SlotInput[]): SlotInput[] {
  return slots.map((s, i) => {
    const id = i + 1;
    const wasDefaultUnit = s.daleUnitId === `UNIT-${s.slotId}`;
    const wasDefaultGroup = s.dalePayoutGroup === s.daleUnitId;
    const daleUnitId = wasDefaultUnit ? `UNIT-${id}` : s.daleUnitId;
    return { ...s, slotId: id, daleUnitId, dalePayoutGroup: wasDefaultGroup ? daleUnitId : s.dalePayoutGroup };
  });
}

/**
 * Sets the slot list and renumbers it. `includeSlot` is keyed by slot id, so
 * each slot's include flag moves to its new number with it: `from` is the id
 * the slot had before (a duplicate gives its source's), null for a new slot,
 * which starts included. Flags of slots no longer in the list are dropped.
 * Every action that adds, removes or reorders slots goes through here.
 */
function placeSlots(state: AppState, next: { slot: SlotInput; from: number | null }[]): AppState {
  const includeSlot: Record<number, boolean> = {};
  next.forEach(({ from }, i) => { if (from !== null && from in state.ui.includeSlot) includeSlot[i + 1] = state.ui.includeSlot[from]; });
  return { ...state, inputs: { ...state.inputs, slots: renumber(next.map((n) => n.slot)) }, ui: { ...state.ui, includeSlot } };
}
const keep = (s: SlotInput): { slot: SlotInput; from: number | null } => ({ slot: s, from: s.slotId });

/** Drops the slots `drop` matches and renumbers the rest. Leaves one default slot if none remain. */
function dropSlots(state: AppState, drop: (s: SlotInput) => boolean): AppState {
  const kept = state.inputs.slots.filter((s) => !drop(s));
  if (kept.length === state.inputs.slots.length) return state;
  return placeSlots(state, kept.length ? kept.map(keep) : [{ slot: defaultSlot(1, state.inputs.slots[0]?.drillingSpudMonth ?? state.inputs.deal.effectiveDate), from: null }]);
}

/** Units no slot links to any more are dropped from the Frio setup. */
function pruneFrio(state: AppState): AppState {
  const linked = new Set(state.inputs.slots.map((s) => s.frioUnitId).filter(Boolean));
  const units = Object.fromEntries(Object.entries(state.ui.frio.units).filter(([id]) => linked.has(id)));
  const riskColors = Object.fromEntries(Object.entries(state.ui.frio.riskColors).filter(([id]) => linked.has(id)));
  return { ...state, ui: { ...state.ui, frio: { ...state.ui.frio, units, riskColors } } };
}

/** Every branch returns new objects; engine inputs are never mutated in place. */
export function reducer(state: AppState, action: Action): AppState {
  switch (action.type) {
    case "SET_DEAL": {
      // Strip pricing is entered as months from the effective date, so moving the
      // effective date moves both switch months with it unless the patch sets them.
      const d = state.inputs.deal, patch = { ...action.patch };
      if (patch.effectiveDate && patch.effectiveDate !== d.effectiveDate) {
        if (d.oilFlatStartDate && patch.oilFlatStartDate === undefined) patch.oilFlatStartDate = flatStartFromStrip(patch.effectiveDate, stripMonthsOf(d.effectiveDate, d.oilFlatStartDate));
        if (d.gasFlatStartDate && patch.gasFlatStartDate === undefined) patch.gasFlatStartDate = flatStartFromStrip(patch.effectiveDate, stripMonthsOf(d.effectiveDate, d.gasFlatStartDate));
      }
      return { ...state, inputs: { ...state.inputs, deal: { ...d, ...patch } } };
    }
    case "SET_SLOT":
      return { ...state, inputs: { ...state.inputs, slots: state.inputs.slots.map((s) => (s.slotId === action.slotId ? { ...s, ...action.patch } : s)) } };
    case "SET_SLOT_COUNT": {
      const n = Math.max(1, Math.trunc(action.count));
      const cur = state.inputs.slots;
      const next = cur.slice(0, n).map(keep);
      const spud = cur[0]?.drillingSpudMonth ?? state.inputs.deal.effectiveDate;
      for (let i = cur.length; i < n; i++) next.push({ slot: defaultSlot(i + 1, spud), from: null });
      return placeSlots(state, next);
    }
    case "DUPLICATE_SLOT": {
      const idx = state.inputs.slots.findIndex((s) => s.slotId === action.slotId);
      if (idx < 0) return state;
      const src = state.inputs.slots[idx];
      const next = state.inputs.slots.map(keep);
      next.splice(idx + 1, 0, { slot: { ...src }, from: src.slotId });
      return placeSlots(state, next);
    }
    case "REMOVE_SLOT": {
      if (state.inputs.slots.length <= 1) return state;
      return dropSlots(state, (s) => s.slotId === action.slotId);
    }
    case "SET_INCLUDE":
      return { ...state, ui: { ...state.ui, includeSlot: { ...state.ui.includeSlot, [action.slotId]: action.include } } };
    case "SET_UI":
      return { ...state, ui: { ...state.ui, ...action.patch } };
    case "ADD_NGL_PROFILE":
      return { ...state, inputs: { ...state.inputs, deal: { ...state.inputs.deal, nglProfiles: [...(state.inputs.deal.nglProfiles ?? []), action.profile] } } };
    case "UPDATE_NGL_PROFILE":
      return { ...state, inputs: { ...state.inputs, deal: { ...state.inputs.deal, nglProfiles: (state.inputs.deal.nglProfiles ?? []).map((p) => (p.id === action.id ? { ...p, ...action.patch } : p)) } } };
    case "REMOVE_NGL_PROFILE": {
      // Slots and the PDP package on the removed profile fall back to the deal default.
      const slots = state.inputs.slots.map((s) => (s.nglProfileId === action.id ? { ...s, nglProfileId: null } : s));
      const pdp = state.ui.pdp;
      const ui = pdp.nglProfileId === action.id || pdp.wells.some((w) => w.nglProfileId === action.id)
        ? { ...state.ui, pdp: { ...pdp, nglProfileId: pdp.nglProfileId === action.id ? null : pdp.nglProfileId, wells: pdp.wells.map((w) => (w.nglProfileId === action.id ? { ...w, nglProfileId: null } : w)) } }
        : state.ui;
      return { ...state, ui, inputs: { deal: { ...state.inputs.deal, nglProfiles: (state.inputs.deal.nglProfiles ?? []).filter((p) => p.id !== action.id) }, slots } };
    }
    case "ASSIGN_NGL_PROFILE": {
      const ids = action.slotIds === "all" ? new Set(state.inputs.slots.map((s) => s.slotId)) : new Set(action.slotIds);
      return { ...state, inputs: { ...state.inputs, slots: state.inputs.slots.map((s) => (ids.has(s.slotId) ? { ...s, nglProfileId: action.profileId } : s)) } };
    }
    case "RUN_DONE":
      return { ...state, results: { ...state.results, signature: action.signature, base: action.base, standalone: action.standalone, fullCycle: action.fullCycle ?? null, ranAt: action.ranAt ?? null, runInputs: action.runInputs ?? null, error: null, validation: [], grids: {}, scenario: null } };
    case "RUN_FAILED":
      return { ...state, results: { ...state.results, error: action.error, validation: action.validation } };
    case "SET_GRID":
      // A grid computed against an older base run must never overwrite results of the latest completed run.
      if (action.baseSignature !== state.results.signature) return state;
      return { ...state, results: { ...state.results, grids: { ...state.results.grids, [action.key]: action.result } } };
    case "SET_SCENARIO":
      if (action.baseSignature !== state.results.signature) return state;
      return { ...state, results: { ...state.results, scenario: action.result } };
    case "SET_PDP":
      return { ...state, ui: { ...state.ui, pdp: { ...state.ui.pdp, ...action.patch } } };
    case "SET_TRADE":
      return { ...state, ui: { ...state.ui, trade: { ...state.ui.trade, ...action.patch } } };
    case "REMOVE_TRADE_PACKAGE":
      // Slots in the removed package become unassigned.
      return { ...state,
        inputs: { ...state.inputs, slots: state.inputs.slots.map((s) => (s.tradePackageId === action.id ? { ...s, tradePackageId: undefined } : s)) },
        ui: { ...state.ui, trade: { ...state.ui.trade, packages: state.ui.trade.packages.filter((p) => p.id !== action.id) } } };
    case "SET_TRADE_RESULT":
      return { ...state, results: { ...state.results, trade: action.result } };
    case "FRIO_TOGGLE": {
      // A tagged unit is untagged (its slot removed); otherwise it becomes a new slot at the end, Standard.
      const id = action.unit.id;
      if (state.inputs.slots.some((s) => s.frioUnitId === id)) return pruneFrio(dropSlots(state, (s) => s.frioUnitId === id));
      const spud = state.inputs.slots[0]?.drillingSpudMonth ?? state.inputs.deal.effectiveDate;
      const base = dropSlots(state, isUntouchedDefaultSlot);
      const slots = base.inputs.slots.filter((s) => !isUntouchedDefaultSlot(s));
      const slot = slotFromFrioUnit(action.unit, slots.length + 1, spud, "standard", state.ui.frio.riskedFactor);
      return { ...base, inputs: { ...base.inputs, slots: [...slots, slot] },
        ui: { ...base.ui, includeSlot: { ...base.ui.includeSlot, [slot.slotId]: true }, frio: { ...base.ui.frio, units: { ...base.ui.frio.units, [id]: action.unit } } } };
    }
    case "FRIO_SET_STATUS": {
      const info = state.ui.frio.units[action.unitId];
      if (!info) return state;
      const grossWells = frioWells(action.status, info, state.ui.frio.riskedFactor);
      return { ...state, inputs: { ...state.inputs, slots: state.inputs.slots.map((s) => (s.frioUnitId === action.unitId ? { ...s, frioStatus: action.status, grossWells } : s)) } };
    }
    case "FRIO_SET_RISKED_FACTOR": {
      // Every Risked unit's wells follow the new factor.
      const factor = Math.min(1, Math.max(0, action.factor));
      const frio = { ...state.ui.frio, riskedFactor: factor };
      const slots = state.inputs.slots.map((s) => {
        const info = s.frioUnitId ? frio.units[s.frioUnitId] : undefined;
        return info && s.frioStatus === "risked" ? { ...s, grossWells: frioWells("risked", info, factor) } : s;
      });
      return { ...state, inputs: { ...state.inputs, slots }, ui: { ...state.ui, frio } };
    }
    case "FRIO_APPLY_COLORS": {
      const r = applyRiskColors(state.inputs.slots, state.ui.frio, action.colors);
      return r ? { ...state, inputs: { ...state.inputs, slots: r.slots }, ui: { ...state.ui, frio: { ...state.ui.frio, riskColors: r.riskColors } } } : state;
    }
    case "FRIO_SET_RISK_FACTOR": {
      if (!Number.isFinite(action.factor)) return state;
      const factor = Math.max(0, action.factor);
      const frio = { ...state.ui.frio, riskFactors: { ...state.ui.frio.riskFactors, [action.color]: factor } };
      const slots = state.inputs.slots.map((s) => (s.frioUnitId && frio.riskColors[s.frioUnitId] === action.color && s.tcRisk !== factor ? { ...s, tcRisk: factor } : s));
      return { ...state, inputs: { ...state.inputs, slots }, ui: { ...state.ui, frio } };
    }
    case "FRIO_REMOVE":
      return pruneFrio(dropSlots(state, (s) => s.frioUnitId === action.unitId));
    case "FRIO_CLEAR":
      return pruneFrio(dropSlots(state, (s) => Boolean(s.frioUnitId)));
    case "LOAD_INPUTS":
      return { ...state, inputs: action.inputs, ui: { ...state.ui, trade: defaultTrade(), frio: defaultFrio(), ...(action.ui ?? {}) }, results: emptyResults() };
    case "RESET_MODEL":
      return { ...state, inputs: defaultInputs(action.deck), ui: { ...defaultUi(), tab: state.ui.tab }, results: emptyResults() };
    default:
      return state;
  }
}
