import type { DealInputs, SlotInput, DealResult, FullCycleSummary, SensitivityGrid, ScenarioPoint, CarryType } from "../../engine/index";
import type { FrioUnitInfo } from "../../gis/index";

export const STATE_SCHEMA_VERSION = "utica-ui-v1";

export type TabKey = "development" | "pricing" | "costs" | "carry" | "results" | "sensitivities" | "trade" | "pdp" | "units" | "frio" | "archive";

/** Acreage trade setup (UI only; nothing here is an engine input). */
export type TradeBasis = "net" | "nri";
export type TradeValueMode = "bid" | "target";
export interface TradePackage { id: string; name: string }
/** One block of our acreage offered in the trade. `pricePerAcre` is $ per acre on the trade's acre basis; `pctTraded` the share of it we would trade (decimal; missing: the setup's `pctTraded`). */
export interface TradeOurRow { id: string; name: string; netAcres: number; nri: number; pricePerAcre: number; pctTraded?: number }
export interface TradeSetup {
  packages: TradePackage[];
  ours: TradeOurRow[];
  /** Default share traded for a row without its own `pctTraded`, decimal (the workbook's "% of acreage traded"). Setups saved before per-row shares carry their single % here. */
  pctTraded: number;
  /** Share of our modeled acreage (the Our acreage package) that is traded, decimal; missing: `pctTraded`. */
  modeledPctTraded?: number;
  /** Cash added to balance the trade, $: positive when we pay them, negative when they pay us. */
  cashBoot: number;
  basis: TradeBasis;
  /** NRI the NRI basis normalizes to, decimal: NRI acres = net acres x NRI / this. */
  refNri: number;
  /** IRR the "at target IRR" valuation solves for, decimal. */
  targetIrr: number;
  /** Which valuation of their acreage the balancing figures use. */
  valueMode: TradeValueMode;
  /** Ratio vs. price table: their and our $/acre axes (null start = centred on the current values). */
  gridTheirStart: number | null; gridTheirStep: number; gridOurStart: number | null; gridOurStep: number;
}
/** Status of a Frio unit tagged into the model; see ui/adapters/frioUnits.ts for what each does to its slot. */
export type FrioStatus = NonNullable<SlotInput["frioStatus"]>;
/** Risk color set on a Frio unit from the GIS map; see ui/adapters/frioRisk.ts. */
export type FrioRiskColor = "green" | "yellow" | "red";
/** Frio units tagged into the model (UI only). The slots carry the link and status; this keeps the factors and each unit's source figures. */
export interface FrioSetup {
  /** Share of a Risked unit's wells to drill that its slot drills, decimal. */
  riskedFactor: number;
  /** TC risk (the slot's tcRisk) a tagged unit runs at for each risk color, decimal. */
  riskFactors: Record<FrioRiskColor, number>;
  /** The color each tagged unit's slot was last given, by UnitID (set from the map's colors; see applyRiskColors). */
  riskColors: Record<string, FrioRiskColor>;
  /** The unit's figures as read from the Frio layers when it was tagged, by UnitID. */
  units: Record<string, FrioUnitInfo>;
}
/** A producing well on the PDP tab: monthly gross volumes from `start` (UI state; ui/adapters/pdp.ts turns it into engine input). */
export interface PdpWellRow {
  id: string; name: string; wi: number; nri: number; start: string; oil: number[]; gas: number[];
  /** One of the package's fee profiles; null or absent for the package's Default costs. */
  feeProfileId?: string | null;
  /** One of the deal's NGL profiles, PDP_NGL_DEAL_DEFAULT for the deal's Default components, or null or absent for the package's NGL profile. */
  nglProfileId?: string | null;
}
/** A named set of PDP cost assumptions some wells use instead of the package's Default ones. */
export interface PdpFeeProfile {
  id: string; name: string;
  oilDiff: number; gasDiff: number; nglYield: number;
  oilOpexBbl: number; gasOpexMcf: number; nglOpex: number;
  upstreamGpFee: number; gasTransportFee: number; fixedLoe: number;
}
/** A well's NGL profile choice meaning the deal's Default components, whatever the package uses. */
export const PDP_NGL_DEAL_DEFAULT = "deal-default";
/** PDP valuation setup. Pricing, taxes, the NGL profiles and the ethane switch come from the deal's inputs; everything else is here. */
export interface PdpSetup {
  /** Package name (e.g. FRIO): the wells loaded here are one package, archived under this name. */
  name: string;
  wells: PdpWellRow[];
  /** Valuation date; null follows the deal's effective date. */
  effectiveDate: string | null;
  oilDiff: number; gasDiff: number; nglYield: number;
  /** Which of the deal's NGL profiles the package uses; null for the deal's default. Absent in packages archived before it existed. */
  nglProfileId?: string | null;
  oilOpexBbl: number; gasOpexMcf: number; nglOpex: number; fixedLoe: number;
  /** Split fees only (the deal's gas cost method): upstream G&P per wellhead Mcf, gas transportation per residue Mcf. */
  upstreamGpFee: number; gasTransportFee: number;
  applyEconomicLimit: boolean;
  /** Fee profiles wells can be put on; the fields above are the package's Default. Absent in packages archived before them. */
  feeProfiles?: PdpFeeProfile[];
  /** Discount rates for the PV table, whole percent. */
  rates: number[];
  /** Price case steps: each column moves oil and gas together by this much. */
  oilStep: number; gasStep: number;
  /** Rate (whole %) for the headline, per-well and annual figures. */
  selectedRate: number;
  /** Purchase price to test, $; null for none. */
  offerPrice: number | null;
}
export type ChartWindowKey = "5Y" | "10Y" | "20Y" | "FULL";

export interface UiState {
  tab: TabKey;
  includeSlot: Record<number, boolean>;
  opportunityName: string;
  chartWindow: ChartWindowKey;
  useTcRiskAsMain: boolean;
  useDcPctSteps: boolean;
  carryStartPct: number; carryStepPct: number; bidStart: number | null; bidStep: number;
  /** Carry structure the Carry vs. D&C table uses on its own, and the seller's retained acres as a multiple of ours (cost carry). */
  /** Carry structure for the carry tables; "own" (the default) uses each slot's own carry type, as Run Model does. */
  carrySensType: CarryType | "own"; carrySensSellerMultiple: number;
  /** Carry value tables: first discount rate and step (whole %), and the $/acre to match (null = the deal's bid). */
  carryPvStartPct: number; carryPvStepPct: number; carryPvMatchBid: number | null;
  productionView: "stacked" | "split";
  trade: TradeSetup;
  frio: FrioSetup;
  pdp: PdpSetup;
}

/** Everything the engine consumes lives in `inputs` and maps 1:1 to the engine schema. */
export interface ModelInputs { deal: DealInputs; slots: SlotInput[] }

export interface GridResult { grid: SensitivityGrid; signature: string }
export interface ScenarioResult { points: ScenarioPoint[]; dcLabels: Record<string, string>; pricingLabels: Record<string, string>; signature: string }

/** One package's valuation, from engine runs of that package's slots as their own deal. */
export interface TradePackageValue {
  id: string;
  slotIds: number[];
  netAcres: number;
  /** Sum of net acres x lease NRI (absolute NRI acres, before normalizing). */
  nriNetAcres: number;
  /** At the bids on the slots (or the deal's bid override): value is the acquisition cost. */
  atBid: { value: number; irr: number | null; moic: number | null; pv10: number } | null;
  /** At the flat $/net acre that gives the target IRR; null with `targetNote` when it cannot be reached. */
  atTarget: { bid: number; value: number; irr: number | null; moic: number | null; pv10: number } | null;
  targetNote?: string;
  error?: string;
}
export interface TradeValuation { signature: string; targetIrr: number; packages: TradePackageValue[]; ranAt: string }

export interface ResultsState {
  signature: string | null;
  base: DealResult | null;
  standalone: Record<number, { irr: number | null; moic: number | null }> | null;
  /** Full-cycle totals and returns of each standalone slot run (null where the run failed). */
  fullCycle: Record<number, FullCycleSummary | null> | null;
  /** When the model was run (ISO), and the exact inputs it ran with (included slots only); for the deal log. */
  ranAt: string | null;
  runInputs: ModelInputs | null;
  grids: Record<string, GridResult>;
  scenario: ScenarioResult | null;
  error: string | null;
  validation: string[];
  /** Acreage trade valuation (independent of the base run; stale when its signature no longer matches). */
  trade?: TradeValuation | null;
}

export interface AppState {
  schemaVersion: typeof STATE_SCHEMA_VERSION;
  inputs: ModelInputs;
  ui: UiState;
  results: ResultsState;
}
