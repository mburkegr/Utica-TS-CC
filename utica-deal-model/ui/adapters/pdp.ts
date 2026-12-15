/**
 * PDP tab: turns the setup into engine input, runs the valuation and lays out
 * its tables. The calculation is engine/pdp.ts; this file only arranges it.
 */
import { runPdp, pdpPv, pdpPvGrid, pdpIrrAtPrice, parseMonth, monthToIso, monthYear, daysInMonth, type DealInputs, type PriceDeck, type PdpAssumptions, type PdpWellInput, type PdpResult, type PdpPriceShift, type PdpMonth } from "../../engine/index";
import { PDP_NGL_DEAL_DEFAULT, type PdpSetup, type PdpWellRow, type PdpFeeProfile } from "../state/types";
import type { PdpUploadWell } from "./pdpUpload";

export const PDP_CASE_STEPS = [-2, -1, 0, 1, 2] as const;

export function pdpEffectiveDate(setup: PdpSetup, deal: DealInputs): string { return setup.effectiveDate ?? deal.effectiveDate; }

/** The package's NGL profile id when the deal has it; null (the deal default) otherwise, as when an archived package names a profile this deal lacks. */
export function pdpNglProfileId(setup: PdpSetup, deal: DealInputs): string | null {
  const id = setup.nglProfileId ?? null;
  return id !== null && (deal.nglProfiles ?? []).some((p) => p.id === id) ? id : null;
}

export function pdpAssumptions(setup: PdpSetup, deal: DealInputs): PdpAssumptions {
  return { nglProfileId: pdpNglProfileId(setup, deal), effectiveMonth: parseMonth(pdpEffectiveDate(setup, deal)), oilDiff: setup.oilDiff, gasDiff: setup.gasDiff, nglYield: setup.nglYield,
    oilOpexBbl: setup.oilOpexBbl, gasOpexMcf: setup.gasOpexMcf, nglOpex: setup.nglOpex, fixedLoe: setup.fixedLoe,
    upstreamGpFee: setup.upstreamGpFee ?? 0, gasTransportFee: setup.gasTransportFee ?? 0, applyEconomicLimit: setup.applyEconomicLimit };
}
/** The fee profile a well is on, or null for the package's Default (also when the profile is gone). */
export function pdpWellFeeProfile(w: PdpWellRow, setup: PdpSetup): PdpFeeProfile | null {
  return w.feeProfileId ? (setup.feeProfiles ?? []).find((p) => p.id === w.feeProfileId) ?? null : null;
}
/** A well's NGL choice as the engine takes it: an id the deal has, null for the deal Default, undefined for the package's (also when the profile is gone). */
export function pdpWellNglProfileId(w: PdpWellRow, deal: DealInputs): string | null | undefined {
  const id = w.nglProfileId ?? null;
  if (id === null) return undefined;
  if (id === PDP_NGL_DEAL_DEFAULT) return null;
  return (deal.nglProfiles ?? []).some((p) => p.id === id) ? id : undefined;
}
/** Wells whose saved NGL profile is not in this deal (they fall back to the package's). */
export function pdpWellsMissingNgl(setup: PdpSetup, deal: DealInputs): PdpWellRow[] {
  return setup.wells.filter((w) => w.nglProfileId && w.nglProfileId !== PDP_NGL_DEAL_DEFAULT && pdpWellNglProfileId(w, deal) === undefined);
}
export function pdpWellInputs(wells: readonly PdpWellRow[], setup?: PdpSetup, deal?: DealInputs): PdpWellInput[] {
  return wells.map((w) => {
    const fee = setup ? pdpWellFeeProfile(w, setup) : null;
    const ngl = deal ? pdpWellNglProfileId(w, deal) : undefined;
    const input: PdpWellInput = { id: w.id, name: w.name, wi: w.wi, nri: w.nri, firstMonth: parseMonth(w.start), oil: w.oil, gas: w.gas };
    if (fee) input.costs = { oilDiff: fee.oilDiff, gasDiff: fee.gasDiff, nglYield: fee.nglYield, oilOpexBbl: fee.oilOpexBbl, gasOpexMcf: fee.gasOpexMcf, nglOpex: fee.nglOpex, upstreamGpFee: fee.upstreamGpFee, gasTransportFee: fee.gasTransportFee, fixedLoe: fee.fixedLoe };
    if (ngl !== undefined) input.nglProfileId = ngl;
    return input;
  });
}

/** Uploaded wells into rows, with each well's WI and NRI from the file; ids unique against `existing`. */
export function wellsFromUpload(up: readonly PdpUploadWell[], existing: readonly PdpWellRow[] = [], feeIdOf?: (name: string | undefined) => string | null, nglIdOf?: (name: string | undefined) => string | null): PdpWellRow[] {
  const used = new Set(existing.map((w) => w.id));
  let n = existing.length;
  return up.map((u) => {
    let id: string;
    do { id = `pdp-${++n}`; } while (used.has(id));
    used.add(id);
    const feeProfileId = feeIdOf ? feeIdOf(u.feeProfile) : null;
    const nglProfileId = nglIdOf ? nglIdOf(u.nglProfile) : null;
    return { id, name: u.name, wi: u.wi, nri: u.nri, start: u.start, oil: u.oil, gas: u.gas, ...(feeProfileId ? { feeProfileId } : {}), ...(nglProfileId ? { nglProfileId } : {}) };
  });
}

/**
 * The fee profiles an upload names, matched to the package's by name (case and
 * spacing ignored). A name the package lacks becomes a new profile, a copy of
 * the package's Default costs to fill in. `idOf` gives the id for a name (null
 * for none or Default); `summary` counts the wells on each, in file order.
 */
export function uploadFeeProfiles(up: readonly PdpUploadWell[], setup: PdpSetup): {
  feeProfiles: PdpFeeProfile[]; idOf: (name: string | undefined) => string | null; summary: { name: string; wells: number; isNew: boolean }[];
} {
  const key = (x: string) => x.trim().replace(/\s+/g, " ").toLowerCase();
  const feeProfiles = [...(setup.feeProfiles ?? [])];
  const byKey = new Map(feeProfiles.map((p) => [key(p.name), p.id] as const));
  const taken = new Set([...feeProfiles.map((p) => p.id), ...setup.wells.map((w) => w.feeProfileId ?? "")]);
  const summary = new Map<string, { name: string; wells: number; isNew: boolean }>();
  let n = 0;
  for (const u of up) {
    if (!u.feeProfile) continue;
    const k = key(u.feeProfile);
    if (!byKey.has(k)) {
      let id: string;
      do { id = `fee-up-${++n}`; } while (taken.has(id));
      taken.add(id);
      feeProfiles.push({ id, name: u.feeProfile, oilDiff: setup.oilDiff, gasDiff: setup.gasDiff, nglYield: setup.nglYield, oilOpexBbl: setup.oilOpexBbl, gasOpexMcf: setup.gasOpexMcf,
        nglOpex: setup.nglOpex, upstreamGpFee: setup.upstreamGpFee ?? 0, gasTransportFee: setup.gasTransportFee ?? 0, fixedLoe: setup.fixedLoe });
      byKey.set(k, id);
      summary.set(k, { name: u.feeProfile, wells: 0, isNew: true });
    }
    const s = summary.get(k) ?? { name: feeProfiles.find((p) => p.id === byKey.get(k))!.name, wells: 0, isNew: false };
    s.wells++; summary.set(k, s);
  }
  return { feeProfiles, idOf: (name) => (name ? byKey.get(key(name)) ?? null : null), summary: [...summary.values()] };
}

export interface PdpCase { shift: PdpPriceShift; label: string; base: boolean }
export function pdpCases(setup: PdpSetup): PdpCase[] {
  const $ = (x: number, d: number) => `${x < 0 ? "-" : "+"}$${Math.abs(x).toFixed(d)}`;
  return PDP_CASE_STEPS.map((k) => ({ shift: { oil: k * setup.oilStep, gas: k * setup.gasStep }, base: k === 0,
    label: k === 0 ? "Base pricing" : `Oil ${$(k * setup.oilStep, 2)} / Gas ${$(k * setup.gasStep, 2)}` }));
}

export interface PdpValuation {
  base: PdpResult;
  rate: number; // decimal, the selected rate
  pvSelected: number;
  pv0: number;
  perWellPv: number[];
  /** First month's net BOE per day, for $/flowing BOE/d. */
  firstMonthBoePerDay: number;
  cases: PdpCase[];
  rates: number[]; // whole percent
  grid: number[][]; // [rate][case]
  irrAtOffer: number | null;
}

export function valuePdp(setup: PdpSetup, deal: DealInputs, deck: PriceDeck | null): PdpValuation {
  const a = pdpAssumptions(setup, deal);
  const wells = pdpWellInputs(setup.wells, setup, deal);
  const base = runPdp(wells, a, deal, deck);
  const rate = setup.selectedRate / 100;
  const cases = pdpCases(setup);
  const rates = [...new Set(setup.rates)].sort((x, y) => x - y);
  const first = base.rows[0];
  return {
    base, rate, cases, rates,
    pvSelected: pdpPv(base.rows, a.effectiveMonth, rate),
    pv0: base.totals.operatingCf,
    perWellPv: base.wells.map((w) => pdpPv(w.rows, a.effectiveMonth, rate)),
    firstMonthBoePerDay: first && first.month === a.effectiveMonth ? first.netBoe / daysInMonth(first.month) : 0,
    grid: pdpPvGrid(wells, a, deal, deck, rates.map((r) => r / 100), cases.map((c) => c.shift)),
    irrAtOffer: setup.offerPrice ? pdpIrrAtPrice(base, setup.offerPrice) : null,
  };
}

/** Calendar-year totals, with the cash flow discounted at `rate` to the effective month. */
export interface PdpYear { year: number; m: PdpMonth; discounted: number; cumulative: number }
export function pdpAnnual(result: PdpResult, rate: number): PdpYear[] {
  const out: PdpYear[] = [];
  let cum = 0;
  for (const r of result.rows) {
    const y = monthYear(r.month);
    let row = out[out.length - 1];
    if (!row || row.year !== y) { row = { year: y, m: { ...r, ...zero(r.month) }, discounted: 0, cumulative: 0 }; out.push(row); }
    for (const k of SUM_KEYS) row.m[k] += r[k];
    const d = pdpPv([r], result.effectiveMonth, rate);
    row.discounted += d; cum += d; row.cumulative = cum;
  }
  return out;
}
const SUM_KEYS = ["grossOil", "grossGas", "netOil", "netGas", "netNgl", "netBoe", "oilRevenue", "gasRevenue", "nglRevenue", "revenue", "loe", "taxes", "operatingCf"] as const;
const zero = (month: number): PdpMonth => ({ month, grossOil: 0, grossGas: 0, netOil: 0, netGas: 0, netNgl: 0, netBoe: 0, oilRevenue: 0, gasRevenue: 0, nglRevenue: 0, revenue: 0, loe: 0, taxes: 0, operatingCf: 0 });

// ---- CSV ----
const cell = (v: unknown) => { if (v === null || v === undefined) return ""; if (typeof v === "number") return Number.isFinite(v) ? String(v) : ""; const s = String(v); return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s; };
const csv = (rows: unknown[][]) => rows.map((r) => r.map(cell).join(",")).join("\n") + "\n";

export function pdpGridCsv(v: PdpValuation): string {
  return csv([["PV by discount rate and price case ($)"], ["Rate", ...v.cases.map((c) => c.label)], ...v.rates.map((r, i) => [`PV-${r}`, ...v.grid[i]])]);
}
const MONTH_COLS = ["Net oil (bbl)", "Net residue gas (Mcf)", "Net NGL (bbl)", "Net BOE", "Oil revenue", "Gas revenue", "NGL revenue", "Revenue", "LOE", "Taxes", "Operating cash flow"];
const monthVals = (r: PdpMonth) => [r.netOil, r.netGas, r.netNgl, r.netBoe, r.oilRevenue, r.gasRevenue, r.nglRevenue, r.revenue, r.loe, r.taxes, r.operatingCf];
export function pdpMonthlyCsv(v: PdpValuation): string {
  const rows: unknown[][] = [["Well", "WI", "NRI", "Month", "Gross oil (bbl)", "Gross raw gas (Mcf)", ...MONTH_COLS]];
  for (const w of v.base.wells) for (const r of w.rows) rows.push([w.name, w.wi, w.nri, monthToIso(r.month), r.grossOil, r.grossGas, ...monthVals(r)]);
  for (const r of v.base.rows) rows.push(["Total", "", "", monthToIso(r.month), r.grossOil, r.grossGas, ...monthVals(r)]);
  return csv(rows);
}
export function pdpAnnualCsv(years: PdpYear[], ratePct: number): string {
  return csv([["Year", ...MONTH_COLS, `Discounted at ${ratePct}%`, "Cumulative discounted"], ...years.map((y) => [y.year, ...monthVals(y.m), y.discounted, y.cumulative])]);
}
/** "Package" for a well on the package's NGL profile (also one whose saved profile is gone), else the profile it was valued on: the column reads back in as the upload's NGL Profile. */
export function pdpWellsCsv(v: PdpValuation, ratePct: number, setup: PdpSetup, deal: DealInputs): string {
  const feeName = (i: number) => (setup.wells[i] ? pdpWellFeeProfile(setup.wells[i], setup)?.name ?? "Default" : "Default");
  const nglName = (i: number, valuedOn: string) => (setup.wells[i] && pdpWellNglProfileId(setup.wells[i], deal) === undefined ? "Package" : valuedOn);
  return csv([["Well", "WI", "NRI", "Fee profile", "NGL profile", "First month", "Last month", "Shut-in month", "Net oil (bbl)", "Net residue gas (Mcf)", "Net NGL (bbl)", "Net BOE", "Operating cash flow", `PV-${ratePct}`],
    ...v.base.wells.map((w, i) => [w.name, w.wi, w.nri, feeName(i), nglName(i, w.ngl.profileName), w.rows[0] ? monthToIso(w.rows[0].month) : "", w.rows.length ? monthToIso(w.rows[w.rows.length - 1].month) : "", w.shutInMonth === null ? "" : monthToIso(w.shutInMonth),
      w.totals.netOil, w.totals.netGas, w.totals.netNgl, w.totals.netBoe, w.totals.operatingCf, v.perWellPv[i]])]);
}

/**
 * The NGL profiles an upload names, matched to the deal's by name (case and
 * spacing ignored); "Default" is the deal's Default components. A name the
 * deal lacks is not created (NGL profiles are the deal's, built on Pricing &
 * NGL): its wells stay on the package's NGL profile and `summary` marks it
 * missing. `idOf` gives a well's nglProfileId (null for the package's).
 */
export function uploadNglProfiles(up: readonly PdpUploadWell[], deal: DealInputs): {
  idOf: (name: string | undefined) => string | null; summary: { name: string; wells: number; found: boolean }[];
} {
  const key = (x: string) => x.trim().replace(/\s+/g, " ").toLowerCase();
  const byKey = new Map<string, string>((deal.nglProfiles ?? []).map((p) => [key(p.name), p.id] as const));
  if (!byKey.has("default")) byKey.set("default", PDP_NGL_DEAL_DEFAULT);
  // "Package" (as the wells export writes it) is the package's NGL profile, as a blank is; a deal profile of that name wins.
  const isPackage = (k: string) => k === "package" && !(deal.nglProfiles ?? []).some((p) => key(p.name) === "package");
  const summary = new Map<string, { name: string; wells: number; found: boolean }>();
  for (const u of up) {
    if (!u.nglProfile) continue;
    const k = key(u.nglProfile);
    if (isPackage(k)) continue;
    const s = summary.get(k) ?? { name: byKey.has(k) ? (deal.nglProfiles ?? []).find((p) => p.id === byKey.get(k))?.name ?? "Default" : u.nglProfile, wells: 0, found: byKey.has(k) };
    s.wells++; summary.set(k, s);
  }
  return { idOf: (name) => (name && !isPackage(key(name)) ? byKey.get(key(name)) ?? null : null), summary: [...summary.values()] };
}
