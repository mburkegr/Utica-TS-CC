/**
 * PDP valuation (owner-requested addition, 2026-12-14). Values producing wells
 * from uploaded monthly gross volumes. It is new code beside the reconciled
 * engine, not part of it: nothing here changes how a development deal is
 * valued, and there is no Python reference for it.
 *
 * It reuses the engine's own pieces so a PDP well and a development slot are
 * priced and taxed the same way:
 *  - index prices from the deal's pricing (price deck or flat, flat-start
 *    months, and the parallel price shift used by sensitivities);
 *  - NGLs from the package's NGL profile (one of the deal's, or its default;
 *    owner request, 2026-12-15) and the deal's ethane recover/reject switch,
 *    through the engine's own calcNglFactors: residue gas = raw gas x
 *    (1 - shrink). NGL volumes are sales (recovered) barrels, raw gas x
 *    recovered GPM / 42, priced per recovered barrel at WTI x the recovered
 *    components' average % of WTI (owner request, 2026-12-15). The revenue is
 *    the engine's: it reports barrels at the full yield priced at the
 *    recovery-weighted basket, which is the same dollars; only the barrels
 *    (and so BOE, reserves and BOE/d) differ;
 *  - severance and ad valorem from the deal's tax settings, on net revenue
 *    (gas severance per Mcf is on wellhead volume, as in the engine);
 *  - gas and NGL costs always by split fees, whatever the deal's
 *    gasCostMethod (owner request, 2026-12-15), on the same volumes as a
 *    split-fee development slot (engine/well.ts): gas LOE and upstream G&P per
 *    WI wellhead Mcf, gas transportation per WI residue Mcf, NGL T&F (nglOpex)
 *    per WI recovered NGL bbl, and the gas diff is basis only. A deal on the
 *    combined diff still runs its development slots that way; its PDP does not.
 *
 * Per-well overrides (owner request, 2026-12-15): a well may carry its own
 * costs (a fee profile: diffs, NGL yield, LOE and fees) and its own NGL
 * profile; without them it uses the package's. The NGL factors are worked out
 * per (profile, yield) pair, since shrink and recovered GPM scale with yield.
 *
 * Methodology choices (first cut, open to the owner's refinement):
 *  - uploaded gas is raw wellhead gas, as in the type-curve library;
 *  - revenue is on the well's NRI; LOE (variable on gross volumes, fixed per
 *    gross well per month) on its WI; no capex;
 *  - months before the effective date are history and dropped;
 *  - economic limit per well, as in the engine: the first month whose net
 *    operating cash flow is negative shuts the well in for good;
 *  - discounting is the model's XNPV convention (carry value, XIRR): each
 *    month's cash flow dated the first of its month and discounted by
 *    (1 + r)^(days / 365) back to the effective date.
 */

import { monthStartDayNumber, type MonthIndex } from "./months";
import { calcNglFactors } from "./ngl";
import { prepareGlobalAssumptions, resolveNglComponents } from "./prepare";
import { buildIndexPriceSeries } from "./pricing";
import { xirr } from "./returns";
import { GALLONS_PER_BARREL, MCF_PER_BOE } from "./well";
import type { DealInputs, PriceDeck } from "./types";

/** One producing well: monthly gross (8/8ths) volumes from `firstMonth`, contiguous. */
export interface PdpWellInput {
  id: string;
  name: string;
  /** Working interest, decimal. Costs are borne at this share. */
  wi: number;
  /** Net revenue interest, decimal. Revenue is received at this share. */
  nri: number;
  firstMonth: MonthIndex;
  /** bbl per month, gross 8/8ths. */
  oil: number[];
  /** Mcf per month, gross 8/8ths, raw wellhead gas (pre-shrink). */
  gas: number[];
  /** This well's diffs, yield, LOE and fees; absent for the package's. */
  costs?: PdpCosts;
  /** This well's NGL profile: an id, null for the deal default, absent for the package's. */
  nglProfileId?: string | null;
}

/** The per-well cost assumptions a fee profile sets. */
export interface PdpCosts {
  oilDiff: number; gasDiff: number; nglYield: number;
  oilOpexBbl: number; gasOpexMcf: number; nglOpex: number;
  upstreamGpFee: number; gasTransportFee: number; fixedLoe: number;
}

/** Package-level assumptions. Pricing, NGL and taxes come from the deal's inputs. */
export interface PdpAssumptions {
  effectiveMonth: MonthIndex;
  oilDiff: number; // $/bbl, added to the index
  gasDiff: number; // $/Mcf residue, added to the index: basis to HH (split fees) or basis plus GP&T (combined diff)
  nglYield: number; // GPM on raw gas
  oilOpexBbl: number; // $/gross bbl
  gasOpexMcf: number; // $/gross wellhead Mcf (split fees) or $/gross residue Mcf (combined diff)
  nglOpex: number; // NGL T&F $/gross recovered bbl
  upstreamGpFee: number; // split fees only: $/gross wellhead Mcf
  gasTransportFee: number; // split fees only: $/gross residue Mcf
  fixedLoe: number; // $/gross well/month
  applyEconomicLimit: boolean;
  /** One of the deal's NGL profiles by id; null or absent for the deal's default components. */
  nglProfileId?: string | null;
}

/** The NGL basis a run used: the profile, its recovery case, and the factors calcNglFactors gave. */
export interface PdpNglBasis {
  profileName: string;
  recoveryCase: "recover" | "reject";
  /** Fraction of raw gas removed as liquids. */
  shrink: number;
  /** GPM recovered, of the yield. */
  recoveredGpm: number;
  /** The engine's NGL price: % of WTI per barrel at the full yield (recovery-weighted). */
  nglPctOfWti: number;
  /** PDP's NGL price: % of WTI per recovered (sales) barrel; 0 when nothing is recovered. */
  salesPctOfWti: number;
}

export interface PdpPriceShift { oil: number; gas: number }

export interface PdpMonth {
  month: MonthIndex;
  grossOil: number;
  grossGas: number; // raw
  netOil: number;
  netGas: number; // residue
  netNgl: number;
  netBoe: number;
  oilRevenue: number;
  gasRevenue: number;
  nglRevenue: number;
  revenue: number;
  loe: number; // negative
  taxes: number; // negative
  operatingCf: number;
}

export interface PdpWellResult {
  id: string;
  name: string;
  wi: number;
  nri: number;
  /** The NGL basis this well was valued on. */
  ngl: PdpNglBasis;
  /** Months from the effective date through the last producing month. */
  rows: PdpMonth[];
  /** First month the economic limit shut the well in; null when it produced to the end of its volumes. */
  shutInMonth: MonthIndex | null;
  totals: PdpMonth;
}

export interface PdpResult {
  effectiveMonth: MonthIndex;
  ngl: PdpNglBasis;
  wells: PdpWellResult[];
  /** Package total by calendar month, effective month first. */
  rows: PdpMonth[];
  totals: PdpMonth;
}

const emptyMonth = (month: MonthIndex): PdpMonth => ({ month, grossOil: 0, grossGas: 0, netOil: 0, netGas: 0, netNgl: 0, netBoe: 0, oilRevenue: 0, gasRevenue: 0, nglRevenue: 0, revenue: 0, loe: 0, taxes: 0, operatingCf: 0 });
const SUM_KEYS = ["grossOil", "grossGas", "netOil", "netGas", "netNgl", "netBoe", "oilRevenue", "gasRevenue", "nglRevenue", "revenue", "loe", "taxes", "operatingCf"] as const;
function addInto(t: PdpMonth, r: PdpMonth) { for (const k of SUM_KEYS) t[k] += r[k]; }

/** The package's NGL components: the named profile, or the deal default for null. A profile the deal no longer has is an error naming it. */
function pdpNglComponents(id: string | null, deal: DealInputs) {
  if (id !== null && !(deal.nglProfiles ?? []).some((p) => p.id === id)) throw new Error(`PDP: the NGL profile chosen for this package is not in the deal (id '${id}'). Choose one on the PDP tab.`);
  return resolveNglComponents({ nglProfileId: id, slotId: 0 }, deal);
}

export function runPdp(wells: PdpWellInput[], a: PdpAssumptions, deal: DealInputs, deck: PriceDeck | null, shift: PdpPriceShift = { oil: 0, gas: 0 }): PdpResult {
  // The deck's strip as filed, then the flat price: the base prices are the flat prices, as the
  // development run sets them (ui/adapters/prepareRun.ts). A deal's stored base prices must not move the strip.
  const g0 = prepareGlobalAssumptions({ ...deal, baseOilPrice: deal.oilPrice, baseGasPrice: deal.gasPrice });
  // A parallel shift of the whole strip and the terminal flat price, as the engine's price sensitivities do.
  const g = { ...g0, oilPrice: g0.oilPrice + shift.oil, gasPrice: g0.gasPrice + shift.gas };
  const bases = new Map<string, PdpNglBasis>();
  const basisFor = (id: string | null, nglYield: number): PdpNglBasis => {
    const key = `${id ?? ""}|${nglYield}`;
    let b = bases.get(key);
    if (!b) {
      const f = calcNglFactors({ nglYield, ngl: pdpNglComponents(id, deal) }, g);
      let recoveredGpm = 0;
      for (const d of f.detail) recoveredGpm += d.salesVolumeFactor;
      const salesPctOfWti = recoveredGpm > 0 ? (f.nglPctOfWti * nglYield) / recoveredGpm : 0;
      b = { profileName: f.profileName, recoveryCase: f.recoveryCase, shrink: f.shrink, recoveredGpm, nglPctOfWti: f.nglPctOfWti, salesPctOfWti };
      bases.set(key, b);
    }
    return b;
  };
  const packageBasis = basisFor(a.nglProfileId ?? null, a.nglYield);

  const out: PdpWellResult[] = wells.map((w) => {
    const c: PdpCosts = w.costs ?? a;
    const basis = basisFor(w.nglProfileId === undefined ? a.nglProfileId ?? null : w.nglProfileId, c.nglYield);
    const { shrink, recoveredGpm, salesPctOfWti } = basis;
    const months: MonthIndex[] = [];
    const idx: number[] = [];
    for (let i = 0; i < Math.max(w.oil.length, w.gas.length); i++) {
      const m = w.firstMonth + i;
      if (m >= a.effectiveMonth) { months.push(m); idx.push(i); }
    }
    const prices = months.length ? buildIndexPriceSeries(months, g, deck) : [];
    const rows: PdpMonth[] = [];
    let shutInMonth: MonthIndex | null = null;
    for (let k = 0; k < months.length; k++) {
      const i = idx[k];
      const rawGas = w.gas[i] ?? 0, grossOil = w.oil[i] ?? 0;
      const grossGas = rawGas * (1 - shrink);
      const grossNgl = (rawGas * recoveredGpm) / GALLONS_PER_BARREL; // sales (recovered) barrels
      const netOil = grossOil * w.nri, netGas = grossGas * w.nri, netNgl = grossNgl * w.nri;
      const oilRevenue = (prices[k].indexOilPrice + c.oilDiff) * netOil;
      const gasRevenue = (prices[k].indexGasPrice + c.gasDiff) * netGas;
      const nglRevenue = prices[k].indexOilPrice * salesPctOfWti * netNgl;
      const revenue = oilRevenue + gasRevenue + nglRevenue;
      // Split fees always: the deal's gas cost method does not apply to PDP.
      const variable = grossOil * c.oilOpexBbl + rawGas * (c.gasOpexMcf + c.upstreamGpFee) + grossGas * c.gasTransportFee
        + grossNgl * c.nglOpex;
      const loe = -w.wi * (variable + c.fixedLoe);
      const sev = g.useSevTaxPct ? g.oilSevTax * oilRevenue + g.gasSevTax * gasRevenue : g.oilSevTax * netOil + g.gasSevTax * (netGas / (1 - shrink));
      const taxes = -(g.adValTax * revenue + sev);
      const operatingCf = revenue + loe + taxes;
      if (a.applyEconomicLimit && operatingCf < 0) { shutInMonth = months[k]; break; }
      rows.push({ month: months[k], grossOil, grossGas: rawGas, netOil, netGas, netNgl, netBoe: netOil + netNgl + netGas / MCF_PER_BOE, oilRevenue, gasRevenue, nglRevenue, revenue, loe, taxes, operatingCf });
    }
    const totals = emptyMonth(a.effectiveMonth);
    for (const r of rows) addInto(totals, r);
    return { id: w.id, name: w.name, wi: w.wi, nri: w.nri, ngl: basis, rows, shutInMonth, totals };
  });

  const byMonth = new Map<MonthIndex, PdpMonth>();
  for (const w of out) for (const r of w.rows) {
    let t = byMonth.get(r.month);
    if (!t) { t = emptyMonth(r.month); byMonth.set(r.month, t); }
    addInto(t, r);
  }
  const rows = [...byMonth.values()].sort((x, y) => x.month - y.month);
  const totals = emptyMonth(a.effectiveMonth);
  for (const r of rows) addInto(totals, r);
  return { effectiveMonth: a.effectiveMonth, ngl: packageBasis, wells: out, rows, totals };
}

/** Present value at `rate` (decimal) of monthly cash flows, in the model's XNPV convention, to the effective month. */
export function pdpPv(rows: readonly PdpMonth[], effectiveMonth: MonthIndex, rate: number): number {
  const d0 = monthStartDayNumber(effectiveMonth);
  let pv = 0;
  for (const r of rows) pv += r.operatingCf / Math.pow(1 + rate, (monthStartDayNumber(r.month) - d0) / 365);
  return pv;
}

/** PV of the package for each price case (columns) at each rate (rows): cells[rate][case]. */
export function pdpPvGrid(wells: PdpWellInput[], a: PdpAssumptions, deal: DealInputs, deck: PriceDeck | null, rates: number[], cases: PdpPriceShift[]): number[][] {
  const runs = cases.map((c) => runPdp(wells, a, deal, deck, c));
  return rates.map((r) => runs.map((run) => pdpPv(run.rows, run.effectiveMonth, r)));
}

/** IRR of buying the package for `price` ($, paid in the effective month); null when it has no solution. */
export function pdpIrrAtPrice(result: PdpResult, price: number): number | null {
  if (!(price > 0) || result.rows.length === 0) return null;
  return xirr([result.effectiveMonth, ...result.rows.map((r) => r.month)], [-price, ...result.rows.map((r) => r.operatingCf)]);
}
