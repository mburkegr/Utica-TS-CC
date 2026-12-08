/**
 * Acreage trade. Packages of the slots being analyzed (the other company's
 * acreage) are valued two ways by running each package through the engine as
 * its own deal, exactly as the standalone slot runs do:
 *  - at the bids on its slots (or the deal's bid override): the value is the
 *    run's acquisition cost, and the returns are that run's IRR, MOIC, PV-10;
 *  - at a target IRR: the flat $/net acre bid at which the package's IRR
 *    equals the target, found by bisection on the bid override.
 * Our acreage is entered here with a $/acre. Everything else is arithmetic on
 * those values: no economics are computed outside the engine.
 *
 * Acre basis. "net": acres are net acres. "nri": acres are normalized to a
 * reference NRI (80% by default), acres = net x NRI / refNri, so acreage at
 * the reference NRI counts the same either way and only differing NRIs move
 * the ratio. A $/acre is per acre on the chosen basis, and switching basis
 * keeps the $/acre entered for our acreage, so on the NRI basis a block above
 * the reference NRI is worth proportionally more. Their dollar values come
 * from the engine and do not depend on the basis; ours are acres x $/acre.
 *
 * Trade ratio = their acres per one of our acres at equal value
 *             = our $/acre / their $/acre (both on the same basis).
 *
 * Our acreage, two ways (they add together). Rows typed in with a $/acre,
 * used as entered under either valuation; and slots put in the fixed "Our
 * acreage" package, valued by the engine exactly as their packages are, at
 * bid and at the target IRR. Ratios at bid compare our at-bid $/acre with
 * theirs; ratios at the target IRR compare our target-IRR $/acre with theirs,
 * so modeled acreage is measured on the same hurdle on both sides.
 *
 * Cash boot. A signed cash amount on our side of the trade (positive: we pay
 * them; negative: they pay us). It adds to what we give in the balancing
 * figures; it does not change a ratio of prices, so the effective acre ratio
 * (their acres at parity per our acre traded) is reported separately.
 */
import type { DealInputs, SlotInput, EngineData, DealResult } from "../../engine/index";
import { runDeal, runDealMetrics, fullCycleSummary, xnpv } from "../../engine/index";
import type { TextTable } from "./carryValueTables";
import { fmtNumber, fmtPct, fmtMultiple } from "../format/format";
import type { AppState, ModelInputs, UiState, TradeSetup, TradeOurRow, TradePackageValue, TradeValuation, TradeBasis, TradeValueMode } from "../state/types";
import { prepareRun } from "./prepareRun";
import { inputSignature, hashString } from "../state/signature";

/** The fixed package holding our own modeled slots (a slot's tradePackageId, like any package id). */
export const OUR_PACKAGE_ID = "our";
export const OUR_PACKAGE_NAME = "Our acreage";
/** Display name of a package id, including our own package. */
export const packageName = (packages: readonly { id: string; name: string }[], id: string) => (id === OUR_PACKAGE_ID ? OUR_PACKAGE_NAME : packages.find((p) => p.id === id)?.name ?? id);

/** Discount rate of the PV shown in package returns. */
export const TRADE_PV_RATE = 0.10;
/** Bisection stops when the bid bracket is narrower than this ($/net acre). */
const BID_TOLERANCE = 1;
/** Highest bid the target-IRR search tries before giving up ($/net acre). */
const MAX_BID = 1_000_000;

// ---------------------------------------------------------------------------
// Acres on a basis
// ---------------------------------------------------------------------------
export function basisAcres(netAcres: number, nri: number, basis: TradeBasis, refNri: number): number {
  return basis === "net" ? netAcres : refNri > 0 ? (netAcres * nri) / refNri : 0;
}
export const basisLabel = (basis: TradeBasis, refNri: number) => (basis === "net" ? "net acres" : `NRI acres (at ${round2(refNri * 100)}% NRI)`);
const round2 = (x: number) => Math.round(x * 100) / 100;

// ---------------------------------------------------------------------------
// Valuation (engine runs)
// ---------------------------------------------------------------------------
/** Signature of everything a valuation depends on: engine inputs, include flags, package assignment, target. */
/** Move the package at `i` one place earlier (-1) or later (+1); out of range leaves the order as it is. */
export function movePackage<T>(packages: readonly T[], i: number, dir: -1 | 1): T[] {
  const j = i + dir, out = [...packages];
  if (i < 0 || i >= out.length || j < 0 || j >= out.length) return out;
  [out[i], out[j]] = [out[j], out[i]];
  return out;
}

export function tradeSignature(inputs: ModelInputs, ui: Pick<UiState, "includeSlot" | "trade">): string {
  const assign = inputs.slots.map((s) => [s.slotId, s.tradePackageId ?? null]);
  return inputSignature(inputs, ui.includeSlot) + ":" + hashString(JSON.stringify({ assign, pk: ui.trade.packages.map((p) => p.id).sort(), t: ui.trade.targetIrr }));
}

function pv10(r: DealResult): number {
  const rows = r.deal.allRows;
  return xnpv(TRADE_PV_RATE, rows.map((x) => x.month), rows.map((x) => x.slotTotalCashFlow), r.settings.effectiveDate);
}

/** IRR at a flat bid on every slot of the package; null when the run has no IRR. */
function irrAt(slots: SlotInput[], deal: DealInputs, data: EngineData, bid: number): number | null {
  return runDealMetrics(slots, { ...deal, useBidOverride: true, bidOverride: bid }, data).irr;
}
const meets = (irr: number | null, target: number) => irr !== null && irr >= target;

/**
 * The flat $/net acre at which the package's IRR equals `target`. IRR falls as
 * the bid rises, so this brackets and bisects. Returns the highest bid found
 * that still meets the target, or a reason when there is none.
 */
export function solveBidForIrr(slots: SlotInput[], deal: DealInputs, data: EngineData, target: number): { bid: number } | { note: string } {
  let lo = 1;
  if (!meets(irrAt(slots, deal, data, lo), target)) return { note: "Below the target IRR even at $1/acre." };
  let hi = 10_000;
  while (meets(irrAt(slots, deal, data, hi), target)) {
    lo = hi; hi *= 2;
    if (hi > MAX_BID) return { note: `Still above the target IRR at $${MAX_BID.toLocaleString("en-US")}/acre.` };
  }
  while (hi - lo > BID_TOLERANCE) {
    const mid = (lo + hi) / 2;
    if (meets(irrAt(slots, deal, data, mid), target)) lo = mid; else hi = mid;
  }
  return { bid: lo };
}

/** Values every package that has at least one included slot. */
export function valuePackages(inputs: ModelInputs, ui: Pick<UiState, "includeSlot" | "trade">, data: EngineData, now = new Date()): TradeValuation | { error: string } {
  const prep = prepareRun(inputs, ui);
  if (prep.errors.length) return { error: prep.errors.join(" ") };
  const target = ui.trade.targetIrr;
  const packages: TradePackageValue[] = [];
  for (const p of [...ui.trade.packages, { id: OUR_PACKAGE_ID }]) {
    const slots = prep.slots.filter((s) => s.tradePackageId === p.id);
    if (p.id === OUR_PACKAGE_ID && slots.length === 0) continue;
    const base = { id: p.id, slotIds: slots.map((s) => s.slotId), netAcres: sum(slots.map((s) => s.netAcres)), nriNetAcres: sum(slots.map((s) => s.netAcres * s.netRevenueInterest)) };
    if (slots.length === 0) { packages.push({ ...base, atBid: null, atTarget: null }); continue; }
    try {
      const r = runDeal(slots, prep.deal, data);
      const fc = fullCycleSummary(r);
      const atBid = { value: fc.acquisition, irr: r.irr, moic: r.moic, pv10: pv10(r) };
      const solved = solveBidForIrr(slots, prep.deal, data, target);
      let atTarget: TradePackageValue["atTarget"] = null, targetNote: string | undefined;
      if ("bid" in solved) {
        const rt = runDeal(slots, { ...prep.deal, useBidOverride: true, bidOverride: solved.bid }, data);
        atTarget = { bid: solved.bid, value: fullCycleSummary(rt).acquisition, irr: rt.irr, moic: rt.moic, pv10: pv10(rt) };
      } else targetNote = solved.note;
      packages.push({ ...base, atBid, atTarget, ...(targetNote ? { targetNote } : {}) });
    } catch (e) {
      packages.push({ ...base, atBid: null, atTarget: null, error: e instanceof Error ? e.message : String(e) });
    }
  }
  return { signature: tradeSignature(inputs, ui), targetIrr: target, packages, ranAt: now.toISOString() };
}

const sum = (xs: number[]) => xs.reduce((a, b) => a + b, 0);

// ---------------------------------------------------------------------------
// Trade arithmetic (pure)
// ---------------------------------------------------------------------------
/**
 * Our side. `pricePerAcre` blends everything offered; `tradedPricePerAcre` blends what is traded, which is what the
 * ratios and balancing use (the two agree when every row trades the same share).
 */
export interface OurSide { acres: number; value: number; pricePerAcre: number | null; tradedAcres: number; tradedValue: number; tradedPricePerAcre: number | null; remainingAcres: number; remainingValue: number }

const clampPct = (p: number | undefined, fallback: number) => Math.max(0, Math.min(1, Number.isFinite(p) ? (p as number) : fallback));
/** A typed row's share traded: its own, else the setup's default. */
export const rowPct = (r: TradeOurRow, setupPct: number) => clampPct(r.pctTraded, clampPct(setupPct, 1));
/** The modeled acreage's share traded: its own, else the setup's default. */
export const modeledPct = (setup: Pick<TradeSetup, "pctTraded" | "modeledPctTraded">) => clampPct(setup.modeledPctTraded, clampPct(setup.pctTraded, 1));
/** Traded acres as a share of all acres offered (acres on the basis). */
export const effectivePct = (s: OurSide) => (s.acres > 0 ? s.tradedAcres / s.acres : 0);

/** Our modeled slots (the "Our acreage" package) as valued: acres on the basis and the engine's values. */
export interface ModeledOurs { slotIds: number[]; netAcres: number; acres: number; nri: number | null; bidValue: number | null; targetValue: number | null; targetBid: number | null; note?: string }

export function modeledOurs(setup: TradeSetup, valuation: TradeValuation | null, slots: readonly SlotInput[]): ModeledOurs | null {
  const v = valuation?.packages.find((x) => x.id === OUR_PACKAGE_ID);
  if (!v || v.slotIds.length === 0) return null;
  const mine = slots.filter((s) => v.slotIds.includes(s.slotId));
  const acres = sum(mine.map((s) => basisAcres(s.netAcres, s.netRevenueInterest, setup.basis, setup.refNri)));
  return { slotIds: v.slotIds, netAcres: v.netAcres, acres, nri: v.netAcres > 0 ? v.nriNetAcres / v.netAcres : null,
    bidValue: v.atBid?.value ?? null, targetValue: v.atTarget?.value ?? null, targetBid: v.atTarget?.bid ?? null, note: v.error ?? v.targetNote };
}

/** Our side from the typed rows plus, when given, modeled acreage at one valuation (`value` null: not available, so no side). */
export function ourSide(rows: readonly TradeOurRow[], pctTraded: number, basis: TradeBasis, refNri: number, modeled?: { acres: number; value: number | null; pct?: number }): OurSide | null {
  let acres = 0, value = 0, tAcres = 0, tValue = 0;
  for (const r of rows) {
    const a = basisAcres(r.netAcres, r.nri, basis, refNri), p = rowPct(r, pctTraded);
    acres += a; value += a * r.pricePerAcre; tAcres += a * p; tValue += a * r.pricePerAcre * p;
  }
  if (modeled) {
    if (modeled.value === null) return null;
    const p = clampPct(modeled.pct, clampPct(pctTraded, 1));
    acres += modeled.acres; value += modeled.value; tAcres += modeled.acres * p; tValue += modeled.value * p;
  }
  const pricePerAcre = acres > 0 ? value / acres : null;
  return { acres, value, pricePerAcre, tradedAcres: tAcres, tradedValue: tValue, tradedPricePerAcre: tAcres > 0 ? tValue / tAcres : pricePerAcre, remainingAcres: acres - tAcres, remainingValue: value - tValue };
}

export interface TradeRow {
  id: string; name: string;
  /** Their acres on the basis. */
  acres: number;
  bidValue: number | null; bidPerAcre: number | null; bidRatio: number | null;
  targetValue: number | null; targetPerAcre: number | null; targetRatio: number | null;
  /**
   * Balancing, on the selected valuation, with the cash boot on our side:
   * cashToBalance = their value less our traded acreage (the boot that evens it, before any boot);
   * gap = what is still uneven after the boot; ourAcresToBalance = our acres that, with the boot, equal their value;
   * theirAcresAtParity = their acres worth our traded acreage plus the boot; effectiveRatio = that per our acre traded.
   */
  value: number | null; cashToBalance: number | null; gap: number | null; ourAcresToBalance: number | null; theirAcresAtParity: number | null; effectiveRatio: number | null;
}

const per = (v: number | null | undefined, a: number) => (v !== null && v !== undefined && a > 0 ? v / a : null);
const ratio = (ours: number | null, theirs: number | null) => (ours !== null && theirs !== null && theirs > 0 ? ours / theirs : null);

function tradeRow(id: string, name: string, acres: number, bidValue: number | null, targetValue: number | null, oursBid: OurSide | null, oursTarget: OurSide | null, mode: TradeValueMode, boot: number): TradeRow {
  const bidPerAcre = per(bidValue, acres), targetPerAcre = per(targetValue, acres);
  const value = mode === "bid" ? bidValue : targetValue, theirPer = mode === "bid" ? bidPerAcre : targetPerAcre;
  const ours = mode === "bid" ? oursBid : oursTarget;
  const parity = theirPer && ours ? (ours.tradedValue + boot) / theirPer : null;
  return {
    id, name, acres,
    bidValue, bidPerAcre, bidRatio: ratio(oursBid?.tradedPricePerAcre ?? null, bidPerAcre),
    targetValue, targetPerAcre, targetRatio: ratio(oursTarget?.tradedPricePerAcre ?? null, targetPerAcre),
    value, cashToBalance: value === null || !ours ? null : value - ours.tradedValue, gap: value === null || !ours ? null : value - ours.tradedValue - boot,
    ourAcresToBalance: value !== null && ours?.tradedPricePerAcre ? (value - boot) / ours.tradedPricePerAcre : null,
    theirAcresAtParity: parity, effectiveRatio: parity !== null && ours && ours.tradedAcres > 0 ? parity / ours.tradedAcres : null,
  };
}

/** One row per valued package, plus an "All packages" total when there is more than one. */
export interface TradeRows {
  /** Our side on the balancing valuation (falls back to the typed rows alone when modeled acreage has no value there). */
  ours: OurSide; oursBid: OurSide | null; oursTarget: OurSide | null; modeled: ModeledOurs | null;
  rows: TradeRow[]; total: TradeRow | null;
}
export function tradeRows(setup: TradeSetup, valuation: TradeValuation | null, slots: readonly SlotInput[]): TradeRows {
  const modeled = modeledOurs(setup, valuation, slots);
  const side = (value: number | null | undefined) => ourSide(setup.ours, setup.pctTraded, setup.basis, setup.refNri, modeled ? { acres: modeled.acres, value: value ?? null, pct: setup.modeledPctTraded } : undefined);
  const oursBid = side(modeled?.bidValue), oursTarget = side(modeled?.targetValue);
  const ours = (setup.valueMode === "bid" ? oursBid : oursTarget) ?? ourSide(setup.ours, setup.pctTraded, setup.basis, setup.refNri)!;
  const boot = Number.isFinite(setup.cashBoot) ? setup.cashBoot : 0;
  const rows: TradeRow[] = [];
  let tAcres = 0, tBid: number | null = 0, tTarget: number | null = 0, n = 0;
  for (const p of setup.packages) {
    const v = valuation?.packages.find((x) => x.id === p.id);
    if (!v || v.slotIds.length === 0) continue;
    // Acres on the basis from each slot's own NRI.
    const acres = setup.basis === "net" ? v.netAcres : slots.filter((s) => v.slotIds.includes(s.slotId)).reduce((a, s) => a + basisAcres(s.netAcres, s.netRevenueInterest, "nri", setup.refNri), 0);
    const bidValue = v.atBid?.value ?? null, targetValue = v.atTarget?.value ?? null;
    rows.push(tradeRow(p.id, p.name, acres, bidValue, targetValue, oursBid, oursTarget, setup.valueMode, boot));
    tAcres += acres; n++;
    tBid = tBid === null || bidValue === null ? null : tBid + bidValue;
    tTarget = tTarget === null || targetValue === null ? null : tTarget + targetValue;
  }
  return { ours, oursBid, oursTarget, modeled, rows, total: n > 1 ? tradeRow("all", "All packages", tAcres, tBid, tTarget, oursBid, oursTarget, setup.valueMode, boot) : null };
}

/** One line of the trade summary: net acres, NRI acres (net x NRI, not normalized), $/acre on the basis, value. */
export interface SummaryLine { name: string; net: number; nri: number; perAcre: number | null; value: number | null }
export interface TradeSummary {
  trading: { rows: SummaryLine[]; available: SummaryLine; pct: number; traded: SummaryLine; remaining: SummaryLine };
  receiving: { rows: SummaryLine[]; acquired: SummaryLine; cash: number; unspent: number };
  /** Their acres acquired (basis) per one of ours traded. */
  ratio: number | null;
}

/**
 * The workbook's trade summary. Trading: our acreage, what share is traded and
 * what remains. Receiving: our traded value plus any cash we pay (less any cash
 * they pay) buys their packages in the order listed, each at its own $/acre,
 * filling one before the next, so the last package bought may be partial and
 * later ones get nothing; anything left once every package is bought is
 * `unspent`. Values use the balancing valuation (bid or target IRR).
 */
export function tradeSummary(setup: TradeSetup, tr: TradeRows, valuation: TradeValuation, slots: readonly SlotInput[]): TradeSummary {
  const line = (name: string, net: number, nri: number, acres: number, value: number | null): SummaryLine => ({ name, net, nri, perAcre: value !== null && acres > 0 ? value / acres : null, value });
  const rows: SummaryLine[] = [];
  let net = 0, nri = 0, tNet = 0, tNri = 0;
  for (const r of setup.ours) {
    const p = rowPct(r, setup.pctTraded);
    rows.push(line(r.name, r.netAcres, r.netAcres * r.nri, basisAcres(r.netAcres, r.nri, setup.basis, setup.refNri), basisAcres(r.netAcres, r.nri, setup.basis, setup.refNri) * r.pricePerAcre));
    net += r.netAcres; nri += r.netAcres * r.nri; tNet += r.netAcres * p; tNri += r.netAcres * r.nri * p;
  }
  const m = tr.modeled;
  if (m) {
    const p = modeledPct(setup), mNri = m.netAcres * (m.nri ?? 0);
    rows.push(line(OUR_PACKAGE_NAME, m.netAcres, mNri, m.acres, setup.valueMode === "bid" ? m.bidValue : m.targetValue));
    net += m.netAcres; nri += mNri; tNet += m.netAcres * p; tNri += mNri * p;
  }
  const o = tr.ours;
  const trading = {
    rows,
    available: line("Total available", net, nri, o.acres, o.value),
    pct: effectivePct(o),
    traded: line("Total traded", tNet, tNri, o.tradedAcres, o.tradedValue),
    remaining: line("Remaining", net - tNet, nri - tNri, o.remainingAcres, o.remainingValue),
  };
  const cash = Number.isFinite(setup.cashBoot) ? setup.cashBoot : 0;
  let budget = o.tradedValue + cash;
  const got: SummaryLine[] = [];
  let aNet = 0, aNri = 0, aAcres = 0, aValue = 0;
  for (const p of setup.packages) {
    const v = valuation.packages.find((x) => x.id === p.id);
    if (!v || v.slotIds.length === 0) continue;
    const value = setup.valueMode === "bid" ? v.atBid?.value ?? null : v.atTarget?.value ?? null;
    const acres = setup.basis === "net" ? v.netAcres : slots.filter((sl) => v.slotIds.includes(sl.slotId)).reduce((a, sl) => a + basisAcres(sl.netAcres, sl.netRevenueInterest, "nri", setup.refNri), 0);
    if (value === null || !(value > 0)) { got.push({ name: p.name, net: 0, nri: 0, perAcre: null, value: null }); continue; }
    const take = Math.max(0, Math.min(value, budget)), f = take / value;
    got.push({ name: p.name, net: v.netAcres * f, nri: v.nriNetAcres * f, perAcre: acres > 0 ? value / acres : null, value: take });
    budget -= take; aNet += v.netAcres * f; aNri += v.nriNetAcres * f; aAcres += acres * f; aValue += take;
  }
  return {
    trading,
    receiving: { rows: got, acquired: { name: "Total acquired", net: aNet, nri: aNri, perAcre: aAcres > 0 ? aValue / aAcres : null, value: aValue }, cash, unspent: Math.max(0, budget) },
    ratio: o.tradedAcres > 0 ? aAcres / o.tradedAcres : null,
  };
}

/** Ratio vs. price: their $/acre down the side, ours across the top, seven of each, centred on the current values unless a start is set. */
export function ratioGrid(setup: TradeSetup, theirPer: number | null, ourPer: number | null): { their: number[]; our: number[]; cells: number[][] } {
  const axis = (start: number | null, step: number, centre: number | null) => {
    const st = Math.max(1, step || 1000);
    const first = start ?? Math.max(st, Math.round((centre ?? st * 4) / st) * st - 3 * st);
    return Array.from({ length: 7 }, (_, i) => first + i * st);
  };
  const their = axis(setup.gridTheirStart, setup.gridTheirStep, theirPer), our = axis(setup.gridOurStart, setup.gridOurStep, ourPer);
  return { their, our, cells: their.map((t) => our.map((o) => o / t)) };
}

/**
 * Full trade: the same price axes as the ratio grid, but each cell is how many
 * of their acres we receive for all the acreage we trade (no cash): our traded
 * acres times our $/acre over theirs, i.e. our traded value at that price over
 * their $/acre.
 */
export function fullTradeGrid(setup: TradeSetup, theirPer: number | null, ourPer: number | null, ourAcres: number): { their: number[]; our: number[]; cells: number[][] } {
  const g = ratioGrid(setup, theirPer, ourPer);
  return { ...g, cells: g.cells.map((row) => row.map((r) => r * ourAcres)) };
}

/** Two decimals, halves rounded away from zero as Excel's FIXED does (12,600 / 8,000 = 1.575 shows 1.58, where toFixed gives 1.57). */
export function ratio2(r: number): string {
  const c = Math.round(Number((Math.abs(r) * 100).toPrecision(12)));
  return `${r < 0 ? "-" : ""}${(c / 100).toFixed(2)}`;
}
export const fmtRatio = (r: number | null) => (r === null || !Number.isFinite(r) ? "n/a" : `${ratio2(r)} : 1.00`);

// ---------------------------------------------------------------------------
// Editing helpers
// ---------------------------------------------------------------------------
export function nextId(prefix: string, taken: readonly { id: string }[]): string {
  let n = taken.length + 1;
  while (taken.some((x) => x.id === `${prefix}-${n}`)) n++;
  return `${prefix}-${n}`;
}
/** "Package A", "Package B", ... then "Package 27" and on. */
export function nextPackageName(taken: readonly { name: string }[]): string {
  for (let i = 0; i < 26; i++) { const n = `Package ${String.fromCharCode(65 + i)}`; if (!taken.some((p) => p.name === n)) return n; }
  return `Package ${taken.length + 1}`;
}

// ---------------------------------------------------------------------------
// Email report tables (text, formatted as on the page)
// ---------------------------------------------------------------------------
/** "$1,234" or "-$1,234"; "n/a" when missing. */
export const signedMoney = (x: number | null) => (x === null || !Number.isFinite(x) ? "n/a" : Math.round(x) < 0 ? `-${fmtNumber(-x, 0, "$")}` : fmtNumber(Math.abs(x) < 0.5 ? 0 : x, 0, "$"));
/** ", with $X cash we pay" / ", with $X cash they pay", or nothing with no boot. */
export const bootPhrase = (boot: number) => (boot ? `, with ${fmtNumber(Math.abs(boot), 0, "$")} cash ${boot > 0 ? "we pay" : "they pay"}` : "");

export interface TradeGridReport { title: string; note: string; table: TextTable }
export interface TradeReportTables { note: string; summary: { note: string; trading: TextTable; receiving: TextTable }; ours: TextTable; ratios: TextTable; balance: TextTable; returns: TextTable; ratioGrid: TradeGridReport; fullTrade: TradeGridReport }

/** Their $/acre and ours at the current values, as the Ratio vs. price and Full trade tables centre on them. */
export function gridCurrent(setup: TradeSetup, tr: TradeRows): { theirPer: number | null; ourPer: number | null } {
  const head = tr.total ?? tr.rows[0];
  return { theirPer: head ? head[setup.valueMode === "bid" ? "bidPerAcre" : "targetPerAcre"] ?? null : null, ourPer: tr.ours?.tradedPricePerAcre ?? null };
}

/** The trade tables for the export, or null when packages were never valued or were valued from different inputs. */
export function buildTradeReport(state: AppState): TradeReportTables | null {
  const v = state.results.trade;
  if (!v || v.signature !== tradeSignature(state.inputs, state.ui)) return null;
  const t = state.ui.trade;
  const { ours, oursBid, oursTarget, modeled, rows, total } = tradeRows(t, v, state.inputs.slots);
  if (rows.length === 0) return null;
  const tgt = fmtPct(v.targetIrr, 0), unit = t.basis === "net" ? "net acre" : "NRI acre", all = [...rows, ...(total ? [total] : [])];
  const money = (x: number | null | undefined) => (x === null || x === undefined ? "n/a" : fmtNumber(x, 0, "$"));
  const name = (id: string) => packageName(t.packages, id);
  const cur = gridCurrent(t, { ours, oursBid, oursTarget, modeled, rows, total });
  const rg = ratioGrid(t, cur.theirPer, cur.ourPer);
  const gridTable = (g: { their: number[]; our: number[]; cells: number[][] }, cell: (c: number) => string): TextTable =>
    ({ head: [`Their $/${unit} \u2193  Our $/${unit} \u2192`, ...g.our.map((o) => money(o))], rows: g.their.map((th, i) => [money(th), ...g.cells[i].map(cell)]) });
  const sm = tradeSummary(t, { ours, oursBid, oursTarget, modeled, rows, total }, v, state.inputs.slots);
  const sl = (l: SummaryLine) => [l.name, fmtNumber(l.net, 1), fmtNumber(l.nri, 1), money(l.perAcre), money(l.value)];
  const sh = (first: string) => [first, "Net acres", "NRI acres", `$ / ${unit}`, "Total value"];
  const sr = sm.ratio === null ? "n/a" : ratio2(sm.ratio);
  return {
    summary: {
      note: `NRI acres are net acres x NRI. Fill order: ${sm.receiving.rows.map((r, i) => `${i + 1}. ${r.name}`).join(", ")}. Our traded value${t.cashBoot ? " with the cash" : ""} buys package 1 until it is used up, then the next, each at its own $/acre.`,
      trading: { head: sh("Trading: our acreage"), rows: [...sm.trading.rows.map(sl), sl(sm.trading.available), ["% of our acreage traded", "", "", "", fmtPct(sm.trading.pct, 0)], sl(sm.trading.traded),
        ["Trade ratio", `${sr} : 1.00`, "", `${sr} of their ${unit}s for 1.0 of ours`, ""], sl({ ...sm.trading.remaining, name: "Remaining acreage" })] },
      receiving: { head: sh(`Receiving: ${sm.receiving.rows.map((r) => r.name).join(" + ")}`), rows: [...sm.receiving.rows.map((r, i) => sl({ ...r, name: `${i + 1}. ${r.name}` })), sl(sm.receiving.acquired),
        ...(sm.receiving.cash ? [[sm.receiving.cash > 0 ? "Includes cash we pay" : "Less cash they pay", "", "", "", money(Math.abs(sm.receiving.cash))]] : []),
        ...(sm.receiving.unspent > 0.5 ? [["Not covered by their packages", "", "", "", money(sm.receiving.unspent)]] : [])] },
    },
    note: `Acres on the ${basisLabel(t.basis, t.refNri)} basis. Ratio = their acres per one of ours at equal value. Their acreage is valued at the bids on its slots and at the flat $/net acre that earns a ${tgt} IRR, each package run as its own deal. Balancing uses the ${t.valueMode === "bid" ? "at-bid" : `${tgt} IRR`} value; ${fmtPct(effectivePct(ours), 0)} of our acreage offered is traded${bootPhrase(t.cashBoot)}.`,
    ours: { head: ["Our acreage", "Net acres", "NRI", `$ / ${unit}`, "Value", "% to trade"],
      rows: [...t.ours.map((r) => [r.name, fmtNumber(r.netAcres, 2), fmtPct(r.nri, 2), money(r.pricePerAcre), money(basisAcres(r.netAcres, r.nri, t.basis, t.refNri) * r.pricePerAcre), fmtPct(rowPct(r, t.pctTraded), 0)]),
        ...(modeled ? [[`${OUR_PACKAGE_NAME} (modeled) at bid`, fmtNumber(modeled.netAcres, 2), fmtPct(modeled.nri, 2), money(per(modeled.bidValue, modeled.acres)), money(modeled.bidValue), fmtPct(modeledPct(t), 0)],
          [`${OUR_PACKAGE_NAME} (modeled) at ${tgt} IRR`, "", "", money(per(modeled.targetValue, modeled.acres)), money(modeled.targetValue), fmtPct(modeledPct(t), 0)]] : []),
        ...(modeled
          ? [["Total offered at bid", fmtNumber(t.ours.reduce((a, r) => a + r.netAcres, 0) + modeled.netAcres, 2), "", money(oursBid?.pricePerAcre ?? null), money(oursBid?.value ?? null), oursBid ? fmtPct(effectivePct(oursBid), 0) : "n/a"],
             [`Total offered at ${tgt} IRR`, "", "", money(oursTarget?.pricePerAcre ?? null), money(oursTarget?.value ?? null), oursTarget ? fmtPct(effectivePct(oursTarget), 0) : "n/a"]]
          : [["Total offered", fmtNumber(t.ours.reduce((a, r) => a + r.netAcres, 0), 2), "", money(ours.pricePerAcre), money(ours.value), fmtPct(effectivePct(ours), 0)]]),
        ["Traded", fmtNumber(ours.tradedAcres, 2), "", money(ours.tradedPricePerAcre), money(ours.tradedValue), ""],
        ...(t.cashBoot ? [[t.cashBoot > 0 ? "Cash we pay" : "Cash they pay", "", "", "", money(Math.abs(t.cashBoot)), ""]] : [])] },
    ratios: { head: ["Package", "Their acres", "Value at bid", `$ / ${unit}`, "Ratio at bid", `Value at ${tgt} IRR`, `$ / ${unit}`, `Ratio at ${tgt} IRR`],
      rows: all.map((r) => [r.name, fmtNumber(r.acres, 2), money(r.bidValue), money(r.bidPerAcre), fmtRatio(r.bidRatio), money(r.targetValue), money(r.targetPerAcre), fmtRatio(r.targetRatio)]) },
    balance: { head: ["Package", "Their value", "Our traded value", "Cash to balance", "Gap after cash", "Our acres to balance", "Their acres at parity", "Effective ratio"],
      rows: all.map((r) => [r.name, money(r.value), money(ours.tradedValue), signedMoney(r.cashToBalance), signedMoney(r.gap), fmtNumber(r.ourAcresToBalance, 2), fmtNumber(r.theirAcresAtParity, 2), fmtRatio(r.effectiveRatio)]) },
    returns: { head: ["Package", "IRR at bid", "MOIC at bid", `Bid at ${tgt} IRR`, `MOIC at ${tgt} IRR`],
      rows: v.packages.filter((p) => p.slotIds.length > 0).map((p) => [name(p.id), fmtPct(p.atBid?.irr, 1), fmtMultiple(p.atBid?.moic), p.atTarget ? money(p.atTarget.bid) : "not reached", fmtMultiple(p.atTarget?.moic)]) },
    ratioGrid: { title: `Ratio vs. price: their ${unit}s for 1 of our ${unit}s`, note: `Our $/${unit} across the top, theirs down the side. At current values: ${fmtRatio(cur.theirPer && cur.ourPer !== null ? cur.ourPer / cur.theirPer : null)} (ours ${money(cur.ourPer)}, theirs ${money(cur.theirPer)}).`,
      table: gridTable(rg, (c) => ratio2(c)) },
    fullTrade: { title: `Full trade: their ${unit}s for all ${fmtNumber(ours.tradedAcres, 2)} of our ${unit}s`, note: `No cash: we trade all the acreage we offer and take theirs until our value runs out. At current values, all ${fmtNumber(ours.tradedAcres, 2)} of our ${unit}s (worth ${money(ours.tradedValue)}) get ${cur.theirPer ? fmtNumber(ours.tradedValue / cur.theirPer, 2) : "n/a"} of theirs at ${money(cur.theirPer)} per ${unit}.`,
      table: gridTable(fullTradeGrid(t, cur.theirPer, cur.ourPer, ours.tradedAcres), (c) => fmtNumber(c, 2)) },
  };
}
