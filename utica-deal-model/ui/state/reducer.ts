import type { DealInputs, SlotInput, NglProfile } from "../../engine/index";
import type { AppState, ModelInputs, UiState, GridResult, ScenarioResult, ResultsState, TradeSetup, TradeValuation } from "./types";
import { defaultSlot, defaultUi, defaultInputs, defaultTrade, stripMonthsOf, flatStartFromStrip } from "./defaults";
import type { PriceDeck, DealResult } from "../../engine/index";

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
  | { type: "REMOVE_TRADE_PACKAGE"; id: string }
  | { type: "SET_TRADE_RESULT"; result: TradeValuation }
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
 * Rebuilds the include flags after slots are renumbered. `fromIds[i]` is the old
 * slotId of the slot that becomes slot i + 1 (undefined for a brand-new slot), so
 * each flag follows its slot rather than staying with the slot number. Flags of
 * removed slots are dropped; a new slot gets none (included by default).
 */
function remapInclude(includeSlot: UiState["includeSlot"], fromIds: (number | undefined)[]): UiState["includeSlot"] {
  const out: UiState["includeSlot"] = {};
  fromIds.forEach((old, i) => { if (old !== undefined && old in includeSlot) out[i + 1] = includeSlot[old]; });
  return out;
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
      let slots = cur.slice(0, n);
      const spud = cur[0]?.drillingSpudMonth ?? state.inputs.deal.effectiveDate;
      for (let i = cur.length; i < n; i++) slots.push(defaultSlot(i + 1, spud));
      const fromIds = slots.map((s, i) => (i < cur.length ? cur[i].slotId : undefined));
      return { ...state, inputs: { ...state.inputs, slots: renumber(slots) }, ui: { ...state.ui, includeSlot: remapInclude(state.ui.includeSlot, fromIds) } };
    }
    case "DUPLICATE_SLOT": {
      const idx = state.inputs.slots.findIndex((s) => s.slotId === action.slotId);
      if (idx < 0) return state;
      const copy = { ...state.inputs.slots[idx] };
      const slots = [...state.inputs.slots.slice(0, idx + 1), copy, ...state.inputs.slots.slice(idx + 1)];
      // The copy carries its source's slotId until renumbered, so it takes the source's flag.
      return { ...state, inputs: { ...state.inputs, slots: renumber(slots) }, ui: { ...state.ui, includeSlot: remapInclude(state.ui.includeSlot, slots.map((s) => s.slotId)) } };
    }
    case "REMOVE_SLOT": {
      if (state.inputs.slots.length <= 1) return state;
      const kept = state.inputs.slots.filter((s) => s.slotId !== action.slotId);
      return { ...state, inputs: { ...state.inputs, slots: renumber(kept) }, ui: { ...state.ui, includeSlot: remapInclude(state.ui.includeSlot, kept.map((s) => s.slotId)) } };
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
      // Slots on the removed profile fall back to the deal default.
      const slots = state.inputs.slots.map((s) => (s.nglProfileId === action.id ? { ...s, nglProfileId: null } : s));
      return { ...state, inputs: { deal: { ...state.inputs.deal, nglProfiles: (state.inputs.deal.nglProfiles ?? []).filter((p) => p.id !== action.id) }, slots } };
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
    case "SET_TRADE":
      return { ...state, ui: { ...state.ui, trade: { ...state.ui.trade, ...action.patch } } };
    case "REMOVE_TRADE_PACKAGE":
      // Slots in the removed package become unassigned.
      return { ...state,
        inputs: { ...state.inputs, slots: state.inputs.slots.map((s) => (s.tradePackageId === action.id ? { ...s, tradePackageId: undefined } : s)) },
        ui: { ...state.ui, trade: { ...state.ui.trade, packages: state.ui.trade.packages.filter((p) => p.id !== action.id) } } };
    case "SET_TRADE_RESULT":
      return { ...state, results: { ...state.results, trade: action.result } };
    case "LOAD_INPUTS":
      return { ...state, inputs: action.inputs, ui: { ...state.ui, trade: defaultTrade(), ...(action.ui ?? {}) }, results: emptyResults() };
    case "RESET_MODEL":
      return { ...state, inputs: defaultInputs(action.deck), ui: { ...defaultUi(), tab: state.ui.tab }, results: emptyResults() };
    default:
      return state;
  }
}
