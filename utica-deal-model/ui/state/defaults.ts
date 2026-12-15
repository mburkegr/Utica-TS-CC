import type { DealInputs, SlotInput, PriceDeck } from "../../engine/index";
import { monthToIso, parseMonth } from "../../engine/index";
import type { AppState, ModelInputs, UiState, TradeSetup, FrioSetup, PdpSetup } from "./types";
import { STATE_SCHEMA_VERSION } from "./types";

/** UI-only date helpers (the engine never reads the clock). */
export function nextMonthStartIso(today = new Date()): string {
  const y = today.getFullYear(), m = today.getMonth() + 1;
  return m === 12 ? `${y + 1}-01-01` : `${y}-${String(m + 1).padStart(2, "0")}-01`;
}

/**
 * Strip months: how many months of deck pricing a deal runs, counting the
 * effective month, before switching to the flat price. The engine takes the
 * switch month (oilFlatStartDate / gasFlatStartDate), which is the effective
 * month plus the strip months: 48 months from Jan 2027 is Jan 2027 - Dec 2030
 * on the deck, flat from Jan 2031.
 */
export const DEFAULT_STRIP_MONTHS = 48;
export function stripMonthsOf(effectiveIso: string, flatStartIso: string | undefined): number {
  return flatStartIso ? parseMonth(flatStartIso) - parseMonth(effectiveIso) : 0;
}
export function flatStartFromStrip(effectiveIso: string, stripMonths: number): string {
  return monthToIso(parseMonth(effectiveIso) + Math.round(stripMonths));
}
/** The most strip months the deck can price from this effective date (the deck's last month is the last strip month). */
export function maxStripMonths(effectiveIso: string, deck: PriceDeck | null): number | undefined {
  return deck ? Math.max(0, deck.lastMonth + 1 - parseMonth(effectiveIso)) : undefined;
}

export function defaultDeal(deck: PriceDeck | null): DealInputs {
  const effectiveDate = nextMonthStartIso();
  const max = maxStripMonths(effectiveDate, deck);
  const flat = flatStartFromStrip(effectiveDate, max === undefined ? DEFAULT_STRIP_MONTHS : Math.min(DEFAULT_STRIP_MONTHS, max));
  return {
    effectiveDate, pricingMode: deck ? "file" : "flat", oilPrice: 70.0, gasPrice: 3.75,
    baseOilPrice: 70.0, baseGasPrice: 3.75, oilFlatStartDate: flat, gasFlatStartDate: flat,
    useDcOverride: false, dcOverride: 750.0, useBidOverride: false, bidOverride: 8000.0, useCarryOverride: false, carryOverridePct: 20.0,
    useSevTaxPct: false, oilSevTax: 0.10, gasSevTax: 0.025, adValTax: 0.025, gasCostMethod: "split_fees",
    ethaneRec: false,
    content: { ethane: 0.50, propane: 0.25, isobutane: 0.065, butane: 0.065, pentanes: 0.12 },
    recoverEthane: { ethane: 0.90, propane: 0.98, isobutane: 0.99, butane: 0.99, pentanes: 0.995 },
    rejectEthane: { ethane: 0.20, propane: 0.90, isobutane: 0.98, butane: 0.98, pentanes: 0.995 },
    nglShrink: { ethane: 0.06634, propane: 0.091563, isobutane: 0.09963, butane: 0.103744, pentanes: 0.10968 },
    nglPrices: { ethane: 0.23450, propane: 0.82528, isobutane: 0.76020, butane: 0.61473, pentanes: 1.28987 },
    daleInitialInterestPct: 6.25, promoteEnabled: false, promoteWiReversionPct: 6.25, promoteMultiple: 1.00,
  };
}

/** Percent-mode severance defaults, kept separately so toggling never loses the other mode's values. */
export const PCT_MODE_SEV_DEFAULTS = { oil: 0.0, gas: 0.0 };
export const UNIT_MODE_SEV_DEFAULTS = { oil: 0.10, gas: 0.025 };

export function defaultSlot(slotId: number, spud: string): SlotInput {
  return {
    slotId, tcName: "", grossWells: 1.0, netAcres: 25.0, unitAcres: 200.0, useCalcUnitAcres: false, pctUnitized: 1.0,
    drillingSpudMonth: spud, flowbackDelay: 4, netRevenueInterest: 0.80, lateralLength: 15000, dcCosts: 750.0, tcRisk: 1.00,
    bidPerAcre: 8000.0, oilDiff: -10.00, gasDiff: -0.40, oilOpexBbl: 1.78, gasOpexMcf: 0.05, nglOpex: 6.00, fixedLoe: 3534.0, nglYield: 4.2,
    // Split gas and NGL fees (the owner's expense-flow chart rates): basis-only gas diff, G&P and gas LOE per wellhead Mcf, transport per residue Mcf, NGL T&F per recovered bbl.
    upstreamGpFee: 1.40, gasTransportFee: 0.45,
    dalePromote: false, daleUnitId: `UNIT-${slotId}`, dalePayoutGroup: `UNIT-${slotId}`, daleFirstWellCarry: false,
    carryEnabled: false, carryWiReversionPct: 0.0, carryType: "cost", sellerNetAcres: 0.0,
  };
}

export function defaultInputs(deck: PriceDeck | null, slotCount = 2): ModelInputs {
  const spud = nextMonthStartIso();
  return { deal: defaultDeal(deck), slots: Array.from({ length: slotCount }, (_, i) => defaultSlot(i + 1, spud)) };
}

export function defaultTrade(): TradeSetup {
  return {
    packages: [{ id: "pkg-1", name: "Package A" }],
    ours: [{ id: "our-1", name: "Our acreage", netAcres: 0, nri: 0.80, pricePerAcre: 12000, pctTraded: 1 }],
    pctTraded: 1.0, cashBoot: 0, basis: "net", refNri: 0.80, targetIrr: 0.20, valueMode: "bid",
    gridTheirStart: null, gridTheirStep: 1000, gridOurStart: null, gridOurStep: 1000,
  };
}

/** Wells a Risked Frio unit drills, as a share of its wells to drill (ui/adapters/frioUnits.ts). */
export const DEFAULT_RISKED_FACTOR = 0.5;
/** TC risk per Frio risk color until the user sets their own on the Frio Units tab. */
export const DEFAULT_RISK_FACTORS: FrioSetup["riskFactors"] = { green: 1.0, yellow: 0.75, red: 0.5 };
export function defaultFrio(): FrioSetup { return { riskedFactor: DEFAULT_RISKED_FACTOR, riskFactors: { ...DEFAULT_RISK_FACTORS }, riskColors: {}, units: {} }; }

/** PDP defaults: the same LOE, fees and differentials a new development slot starts with (split gas and NGL fees). */
export function defaultPdp(): PdpSetup {
  return { name: "", wells: [], effectiveDate: null, oilDiff: -10.0, gasDiff: -0.40, nglYield: 4.2, nglProfileId: null, oilOpexBbl: 1.78, gasOpexMcf: 0.05, nglOpex: 6.00, fixedLoe: 3534.0, upstreamGpFee: 1.40, gasTransportFee: 0.45,
    applyEconomicLimit: true, feeProfiles: [], rates: [0, 5, 8, 10, 12, 15, 20], oilStep: 5.0, gasStep: 0.5, selectedRate: 10, offerPrice: null };
}

export function defaultUi(): UiState {
  return { tab: "development", trade: defaultTrade(), frio: defaultFrio(), pdp: defaultPdp(), includeSlot: {}, opportunityName: "", chartWindow: "10Y", useTcRiskAsMain: false, useDcPctSteps: false,
    carryStartPct: 10.0, carryStepPct: 5.0, bidStart: null, bidStep: 500.0, productionView: "stacked",
    carrySensType: "own", carrySensSellerMultiple: 1.0, carryPvStartPct: 5.0, carryPvStepPct: 2.5, carryPvMatchBid: null };
}

export function initialState(deck: PriceDeck | null): AppState {
  return { schemaVersion: STATE_SCHEMA_VERSION, inputs: defaultInputs(deck), ui: defaultUi(),
    results: { signature: null, base: null, standalone: null, fullCycle: null, ranAt: null, runInputs: null, grids: {}, scenario: null, error: null, validation: [] } };
}
