/**
 * Engine types. No UI concepts here. Percent conventions follow the Python
 * app: fields documented as "whole percent" (6.25 = 6.25%) are converted to
 * decimals by prepare.ts; everything else is already a decimal.
 */

import type { MonthIndex } from "./months";

// ---------------------------------------------------------------------------
// Data contracts (loaded from JSON exported from the workbooks)
// ---------------------------------------------------------------------------
export interface TypeCurve {
  /** Normalized key: trim, lower-case, spaces -> underscores. */
  name: string;
  rawName: string;
  baseLateral: number;
  /** Curve months, contiguous, starting at 1. */
  months: number[];
  /** bbl/month, gross 8/8ths, one well at baseLateral. */
  oil: number[];
  /** Mcf/month raw wellhead gas (pre-shrink), gross 8/8ths, one well at baseLateral. */
  gas: number[];
}
export type TypeCurveLibrary = Map<string, TypeCurve>;

export interface PriceDeckRow {
  month: MonthIndex;
  oilPrice: number;
  gasPrice: number;
}
export interface PriceDeck {
  rows: PriceDeckRow[]; // sorted, contiguous
  firstMonth: MonthIndex;
  lastMonth: MonthIndex;
}

// ---------------------------------------------------------------------------
// App-level inputs (what the UI collects; mirrors app.py deal_inputs)
// ---------------------------------------------------------------------------
export type PricingMode = "flat" | "file";

export interface DealInputs {
  effectiveDate: string; // ISO date
  pricingMode: PricingMode;
  /** Flat price in flat mode; terminal flat price in file mode. $/bbl, $/Mcf. */
  oilPrice: number;
  gasPrice: number;
  /** Base-case prices retained during sensitivities (defaults to oil/gas price). */
  baseOilPrice?: number;
  baseGasPrice?: number;
  /** File mode: month from which the flat price applies (per commodity). Ignored in flat mode. */
  oilFlatStartDate?: string;
  gasFlatStartDate?: string;

  useDcOverride: boolean;
  dcOverride: number; // $/ft
  useBidOverride: boolean;
  bidOverride: number; // $/acre
  useCarryOverride: boolean;
  carryOverridePct: number; // whole percent

  useSevTaxPct: boolean;
  /** perUnit mode: $/bbl and $/Mcf. pct mode: whole percents of net oil/gas revenue. */
  oilSevTax: number;
  gasSevTax: number;
  adValTax: number; // decimal share of total net revenue
  /**
   * How gas and NGL costs are charged (owner-approved 2026-12-14, per the "Gas & NGL production and expense flow"
   * chart). "split_fees": the gas diff is basis to Henry Hub and hits price only; upstream G&P and gas opex are per
   * wellhead (pre-shrink) Mcf, gas transportation per residue Mcf, NGL T&F (nglOpex) per recovered NGL bbl, all on
   * WI volumes. "combined_diff" (also when absent, the original method): the gas diff includes GP&T, gas opex is per
   * residue Mcf and NGL opex per theoretical (pre-recovery) NGL bbl; the two fee fields are not used.
   */
  gasCostMethod?: GasCostMethod;

  ethaneRec: boolean;
  content: NglComponents;
  recoverEthane: NglComponents;
  rejectEthane: NglComponents;
  nglShrink: NglComponents;
  nglPrices: NglComponents; // $/gal
  /** Additional named profiles a slot may point at via SlotInput.nglProfileId. */
  nglProfiles?: NglProfile[];

  daleInitialInterestPct: number; // whole percent
  promoteEnabled: boolean; // set from slot flags before the run
  promoteWiReversionPct: number; // whole percent
  promoteMultiple: number;

  /** Sensitivity-only toggles (do not affect the base case). */
  useTcRiskAsMainSensitivity?: boolean;
  useDcPctSensitivity?: boolean;
}

export const NGL_COMPONENTS = ["ethane", "propane", "isobutane", "butane", "pentanes"] as const;

/** A named NGL component profile (content split, recovery tables, shrink factors, $/gal prices). */
export interface NglProfile {
  id: string;
  name: string;
  content: NglComponents;
  recoverEthane: NglComponents;
  rejectEthane: NglComponents;
  nglShrink: NglComponents;
  nglPrices: NglComponents;
}

/** Component assumptions resolved for one slot (profile or deal default). */
export interface NglComponentSet {
  profileId: string | null; // null = deal default
  profileName: string;
  content: NglComponents;
  recoverEthane: NglComponents;
  rejectEthane: NglComponents;
  nglShrink: NglComponents;
  nglPrices: NglComponents;
}
export type NglComponent = (typeof NGL_COMPONENTS)[number];
export type NglComponents = Record<NglComponent, number>;

export interface SlotInput {
  slotId: number;
  tcName: string;
  grossWells: number;
  netAcres: number;
  unitAcres: number;
  useCalcUnitAcres: boolean;
  pctUnitized: number; // decimal
  drillingSpudMonth: string; // ISO date
  flowbackDelay: number; // integer months, 0 allowed
  netRevenueInterest: number; // decimal
  lateralLength: number; // ft
  dcCosts: number; // $/ft
  tcRisk: number; // decimal multiplier
  bidPerAcre: number; // $/acre
  oilDiff: number; // $/bbl additive
  gasDiff: number; // $/Mcf additive to the gas index, on residue gas: basis to HH (split fees), or basis plus GP&T (combined diff)
  oilOpexBbl: number;
  gasOpexMcf: number; // per wellhead Mcf (split fees) or per residue Mcf (combined diff)
  nglOpex: number; // NGL T&F per recovered NGL bbl (split fees), or NGL opex per theoretical NGL bbl (combined diff)
  fixedLoe: number; // $/well/month
  nglYield: number; // GPM on raw gas
  /** Split-fees method only: upstream gathering & processing, $ per wellhead (pre-shrink) Mcf. */
  upstreamGpFee?: number;
  /** Split-fees method only: gas transportation, $ per residue (post-shrink) Mcf. */
  gasTransportFee?: number;
  /** Optional NGL profile id; undefined or null uses the deal default profile. */
  nglProfileId?: string | null;
  /** Optional display name for the slot (UI label only; the engine never reads it). */
  slotName?: string;
  /** Optional acreage-trade package the slot belongs to (UI grouping only; the engine never reads it). */
  tradePackageId?: string;
  /** Optional Frio unit the slot was made from, by TenOaks UnitID (UI link only; the engine never reads it). */
  frioUnitId?: string;
  /** Optional Frio unit status (UI only; the engine never reads it: the UI applies it through tcRisk and the include flag). */
  frioStatus?: "standard" | "risked" | "no_value";

  dalePromote: boolean;
  daleUnitId: string;
  dalePayoutGroup: string;
  daleFirstWellCarry: boolean;
  carryEnabled: boolean;
  /**
   * Whole percent. With carryType "wi_given_up": the share of our post-Dale WI given to the carried party
   * from first production. With carryType "cost": the share of the seller's D&C we pay on top of our own.
   */
  carryWiReversionPct: number; // whole percent
  /**
   * How the carry works (owner-approved 2026-12-01). "cost": we keep our full WI and also pay the carry % of
   * the seller's D&C share; revenue, LOE and taxes stay at our WI. "wi_given_up" (also when absent, the
   * original method): we pay D&C at our full WI and give up the carry % of our WI from first production.
   */
  carryType?: CarryType;
  /** Cost carry: the seller's retained net acres in the unit; its WI is these acres / unit acres x % unitized. */
  sellerNetAcres?: number;
}

export type CarryType = "cost" | "wi_given_up";
export type GasCostMethod = "split_fees" | "combined_diff";

// ---------------------------------------------------------------------------
// Prepared inputs (output of prepare.ts; mirrors model.prepare_* outputs)
// ---------------------------------------------------------------------------
export interface DealSettings {
  effectiveDate: MonthIndex;
  useBidOverride: boolean;
  bidOverride: number;
  promoteEnabled: boolean;
  daleInitialInterestPct: number; // decimal
  promoteWiReversionPct: number; // decimal, 0 when promote disabled
  promoteMultiple: number; // 0 when promote disabled
}

export interface GlobalAssumptions {
  pricingMode: PricingMode;
  oilPrice: number;
  gasPrice: number;
  baseOilPrice: number;
  baseGasPrice: number;
  oilFlatStartDate: MonthIndex;
  gasFlatStartDate: MonthIndex;
  useSevTaxPct: boolean;
  oilSevTax: number; // decimal in pct mode, $/bbl in per-unit mode
  gasSevTax: number;
  adValTax: number;
  gasCostMethod: GasCostMethod;
  ethaneRec: 0 | 1;
  contentPercentages: NglComponents;
  recoverEthanePercentages: NglComponents;
  rejectEthanePercentages: NglComponents;
  nglPrices: NglComponents;
  nglShrinkFactors: NglComponents;
}

export interface PreparedSlot {
  slotId: number;
  tcName: string; // as entered (normalized at lookup time, like Python)
  grossWells: number;
  netAcres: number;
  unitAcres: number;
  useCalcUnitAcres: boolean;
  pctUnitized: number;
  spudMonth: MonthIndex;
  flowbackDelay: number;
  netRevenueInterest: number;
  lateralLength: number;
  dcCosts: number;
  tcRisk: number;
  bidPerAcre: number;
  oilDiff: number;
  gasDiff: number;
  oilOpexBbl: number;
  gasOpexMcf: number;
  nglOpex: number;
  fixedLoe: number;
  nglYield: number;
  upstreamGpFee: number;
  gasTransportFee: number;
  ngl: NglComponentSet;
  dalePromote: boolean;
  daleUnitId: string;
  dalePayoutGroup: string;
  daleFirstWellCarry: boolean;
  carryEnabled: boolean;
  carryWiReversionPct: number; // decimal
  carryType: CarryType;
  sellerNetAcres: number;
}
