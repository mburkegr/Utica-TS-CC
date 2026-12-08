/**
 * Acreage trade tab. Checks, in order:
 *  - the trade arithmetic reproduces the owner's Towe trade workbook
 *    (Trade Table: 1.70 : 1.00, 477.10 acres acquired; the 5,000-11,000 ratio strip);
 *  - the NRI basis equals the net basis at the reference NRI and moves only with a different NRI;
 *  - the target-IRR bid really gives the target IRR (checked against the engine, both sides of it);
 *  - "at bid" values are the engine's own acquisition and returns for that package alone;
 *  - packages are labels: assigning one never marks the base run stale, but it does stale the valuation;
 *  - packages survive duplicate, remove, archive and load;
 *  - the tab works end to end on the page, and the export carries the tables only when current.
 */
import "global-jsdom/register";
import React from "react";
import { render, screen, fireEvent, waitFor } from "@testing-library/react";
import { App } from "../ui/App";
import { initialState, defaultTrade } from "../ui/state/defaults";
import { reducer } from "../ui/state/reducer";
import { inputSignature } from "../ui/state/signature";
import { makeArchivedDeal, tradeFromArchive } from "../ui/adapters/archive";
import { prepareRun } from "../ui/adapters/prepareRun";
import { ourSide, tradeRows, ratioGrid, fmtRatio, ratio2, solveBidForIrr, valuePackages, tradeSignature, buildTradeReport, basisAcres, signedMoney, OUR_PACKAGE_ID, packageName, rowPct, tradeSummary, movePackage } from "../ui/adapters/acreageTrade";
import { runDeal, runDealMetrics, fullCycleSummary, runStandaloneSlots } from "../engine/index";
import { fmtPct, fmtMultiple, fmtNumber } from "../ui/format/format";
import { buildEmailReport } from "../ui/export/emailReport";
import { tradeCsv } from "../ui/format/csv";
import type { TradeSetup, TradeValuation, AppState } from "../ui/state/types";
import { deck, lib } from "./adapters";
import { loadJson, toDealInputs, toSlotInputs, type Frame } from "./harness";

const data = { typeCurves: lib, priceDeck: deck };
let failures = 0;
const check = (n: string, ok: boolean, d = "") => { console.log(`  ${ok ? "PASS" : "FAIL"}  ${n}${d ? "  (" + d + ")" : ""}`); if (!ok) failures++; };
const near = (a: number | null | undefined, b: number, tol = 1e-6) => a !== null && a !== undefined && Math.abs(a - b) <= tol * Math.max(1, Math.abs(b));

async function main() {
  console.log("\nAcreage trade");

  // ---- the Towe trade workbook (Trade Table, rows 5-10) ----
  // GR trades 75% of 373.606 Towe acres at $12,600 and receives Rubel SW 198.7202 + Rubel SE 139.2807623 at the $7,400 bid;
  // the workbook solves Storm as the plug and reports 477.10 acres acquired at 1.70 : 1.00.
  const towe: TradeSetup = { ...defaultTrade(), ours: [{ id: "a", name: "OWS Rutledge", netAcres: 302.156, nri: 0.8, pricePerAcre: 12600 }, { id: "b", name: "HWW", netAcres: 71.45, nri: 0.8, pricePerAcre: 12600 }], pctTraded: 0.75 };
  const rubelAcres = 198.7202 + 139.2807623;
  const wbVal: TradeValuation = { signature: "x", targetIrr: 0.2, ranAt: "", packages: [{ id: "pkg-1", slotIds: [1], netAcres: rubelAcres, nriNetAcres: rubelAcres * 0.8, atBid: { value: rubelAcres * 7400, irr: null, moic: null, pv10: 0 }, atTarget: null }] };
  const wbSlots = [{ slotId: 1, netAcres: rubelAcres, netRevenueInterest: 0.8 }] as any;
  const wb = tradeRows(towe, wbVal, wbSlots);
  check("our traded acreage matches the workbook: 280.2045 acres, $3,530,576.70 on net acres", near(wb.ours.tradedAcres, 280.2045) && near(wb.ours.tradedValue, 280.2045 * 12600), `${wb.ours.tradedAcres}`);
  check("trade ratio at bid is the workbook's 1.70 : 1.00", fmtRatio(wb.rows[0].bidRatio) === "1.70 : 1.00", fmtRatio(wb.rows[0].bidRatio));
  check("their acres at parity equal the workbook's Total Acreage Acquired (477.10495945945934)", near(wb.rows[0].theirAcresAtParity, 477.10495945945934, 1e-9), String(wb.rows[0].theirAcresAtParity));
  check("so the Storm plug is the workbook's 139.1039971594594 acres", near(wb.rows[0].theirAcresAtParity! - rubelAcres, 139.1039971594594, 1e-9));
  check("the balancing gap is what the Rubel units fall short of our traded value", near(wb.rows[0].gap, rubelAcres * 7400 - 280.2045 * 12600));
  // ---- % to trade, row by row ----
  const perRow = tradeRows({ ...towe, pctTraded: 1, ours: towe.ours.map((r) => ({ ...r, pctTraded: 0.75 })) }, wbVal, wbSlots);
  check("75% on each row gives the workbook's single 75%: same traded acres, ratio and parity", near(perRow.ours.tradedAcres, 280.2045) && near(perRow.rows[0].theirAcresAtParity, 477.10495945945934, 1e-9) && fmtRatio(perRow.rows[0].bidRatio) === "1.70 : 1.00");
  const mix = ourSide([{ id: "a", name: "a", netAcres: 100, nri: 0.8, pricePerAcre: 12000, pctTraded: 1 }, { id: "b", name: "b", netAcres: 100, nri: 0.8, pricePerAcre: 8000, pctTraded: 0.5 }], 1, "net", 0.8)!;
  check("rows trade their own shares: 100 + 50 acres, $1.6M", near(mix.tradedAcres, 150) && near(mix.tradedValue, 1_600_000) && near(mix.remainingAcres, 50) && near(mix.remainingValue, 400_000));
  check("the traded acreage has its own blended $/acre ($10,667), apart from all offered ($10,000)", near(mix.tradedPricePerAcre, 1_600_000 / 150) && near(mix.pricePerAcre, 10_000));
  const mixRows = tradeRows({ ...defaultTrade(), ours: [{ id: "a", name: "a", netAcres: 100, nri: 0.8, pricePerAcre: 12000, pctTraded: 1 }, { id: "b", name: "b", netAcres: 100, nri: 0.8, pricePerAcre: 8000, pctTraded: 0.5 }] }, wbVal, wbSlots);
  check("ratios use the traded blend: $10,667 over their $7,400", near(mixRows.rows[0].bidRatio, (1_600_000 / 150) / 7400));
  check("a row with no % of its own takes the setup's single % (setups saved before per-row %)", near(rowPct({ id: "x", name: "x", netAcres: 1, nri: 0.8, pricePerAcre: 1 }, 0.6), 0.6) && near(rowPct({ id: "x", name: "x", netAcres: 1, nri: 0.8, pricePerAcre: 1, pctTraded: 0.2 }, 0.6), 0.2));

  // ---- cash boot ----
  const wbCash = rubelAcres * 7400 - 280.2045 * 12600;
  check("with no cash, cash to balance is the gap and the effective ratio is the price ratio", near(wb.rows[0].cashToBalance, wbCash) && near(wb.rows[0].gap, wbCash) && near(wb.rows[0].effectiveRatio, wb.rows[0].bidRatio!));
  check("on the workbook's numbers the Rubel units alone fall short, so they would pay us about $1,029,370", wbCash < 0 && Math.round(-wbCash) === 1029370, String(wbCash));
  const evened = tradeRows({ ...towe, cashBoot: wbCash }, wbVal, wbSlots).rows[0];
  check("a boot equal to cash to balance closes the gap and leaves the Rubel acres at parity", near(evened.gap, 0, 1e-9) && near(evened.theirAcresAtParity, rubelAcres, 1e-9) && near(evened.ourAcresToBalance, 280.2045, 1e-9) && near(evened.effectiveRatio, rubelAcres / 280.2045, 1e-9));
  check("the boot does not move the ratio of prices or cash to balance", near(evened.bidRatio, wb.rows[0].bidRatio!) && near(evened.cashToBalance, wbCash));
  const wePay = tradeRows({ ...towe, cashBoot: 740000 }, wbVal, wbSlots).rows[0];
  check("cash we pay buys $/acre-worth more of their acres ($740,000 at $7,400 is 100 acres)", near(wePay.theirAcresAtParity! - wb.rows[0].theirAcresAtParity!, 100, 1e-9) && near(wePay.gap, wbCash - 740000));
  check("a setup saved before the boot existed counts as no cash", near(tradeRows({ ...towe, cashBoot: undefined as any }, wbVal, wbSlots).rows[0].gap, wbCash));
  check("signed money shows a rounded zero as the app's dash, never -$0", signedMoney(-0.3) === "-" && signedMoney(-1029370.4) === "-$1,029,370" && signedMoney(null) === "n/a");

  const strip = ratioGrid({ ...towe, gridTheirStart: 5000, gridTheirStep: 1000, gridOurStart: 12600, gridOurStep: 1000 }, 7400, 12600);
  check("the ratio strip reproduces the workbook's 2.52 / 2.10 / 1.80 / 1.58 / 1.40 / 1.26 / 1.15", strip.cells.map((r) => ratio2(r[0])).join(" ") === "2.52 2.10 1.80 1.58 1.40 1.26 1.15", strip.cells.map((r) => ratio2(r[0])).join(" "));
  check("ratios round halves up as Excel does, where toFixed would not", (12600 / 8000).toFixed(2) === "1.57" && ratio2(12600 / 8000) === "1.58");
  const centred = ratioGrid(towe, 7400, 12600);
  check("the default ratio table is centred on the current values", centred.their[3] === 7000 && centred.our[3] === 13000, `${centred.their.join(",")} | ${centred.our.join(",")}`);

  // ---- acre basis ----
  const nriSame = tradeRows({ ...towe, basis: "nri" }, wbVal, wbSlots);
  check("at the reference 80% NRI the NRI basis gives the net basis's ratio and parity", near(nriSame.rows[0].bidRatio, wb.rows[0].bidRatio!) && near(nriSame.rows[0].theirAcresAtParity, wb.rows[0].theirAcresAtParity!));
  const hiNri = ourSide([{ id: "a", name: "x", netAcres: 100, nri: 0.85, pricePerAcre: 12000 }], 1, "nri", 0.8)!;
  check("on the NRI basis an 85% NRI block counts 85/80 of its net acres, at the $/acre entered", near(hiNri.acres, 106.25) && near(hiNri.value, 106.25 * 12000));
  check("on the net basis NRI does not move acres", basisAcres(100, 0.85, "net", 0.8) === 100);

  // ---- engine-backed valuation ----
  const L0 = loadJson("C11", "L00_inputs.json");
  const inputs = { deal: toDealInputs(L0.run_deal_inputs_after_app_preprocessing), slots: toSlotInputs(L0.model_slot_df_after_app_preprocessing as Frame) };
  const st0 = initialState(deck);
  const ui = { ...st0.ui, trade: { ...defaultTrade(), packages: [{ id: "pkg-1", name: "Package A" }, { id: "pkg-2", name: "Package B" }] } };
  const assigned = { ...inputs, slots: inputs.slots.map((s, i) => ({ ...s, tradePackageId: i < 2 ? "pkg-1" : "pkg-2" })) };
  check("assigning packages never changes the base run signature", inputSignature(assigned, ui.includeSlot) === inputSignature(inputs, ui.includeSlot));
  check("but it does change the trade valuation's signature", tradeSignature(assigned, ui) !== tradeSignature(inputs, ui));
  const prep = prepareRun(assigned, ui);
  const pkgA = prep.slots.filter((s) => s.tradePackageId === "pkg-1");
  const solved = solveBidForIrr(pkgA, prep.deal, data, 0.2);
  const bid = "bid" in solved ? solved.bid : NaN;
  const irrAt = (b: number) => runDealMetrics(pkgA, { ...prep.deal, useBidOverride: true, bidOverride: b }, data).irr ?? -1;
  check("the solved bid earns at least the target IRR, and $2/acre more falls below it", irrAt(bid) >= 0.2 && irrAt(bid + 2) < 0.2, `$${bid.toFixed(2)}: ${irrAt(bid).toFixed(5)} / ${irrAt(bid + 2).toFixed(5)}`);
  const unreachable = solveBidForIrr(pkgA, prep.deal, data, 50);
  check("an unreachable target says so instead of returning a bid", "note" in unreachable && /even at \$1/.test(unreachable.note));
  const v = valuePackages(assigned, ui, data) as TradeValuation;
  const direct = runDeal(pkgA, prep.deal, data);
  const a = v.packages.find((p) => p.id === "pkg-1")!;
  check("at bid: value, IRR and MOIC are the engine's own for that package alone", near(a.atBid!.value, fullCycleSummary(direct).acquisition) && a.atBid!.irr === direct.irr && a.atBid!.moic === direct.moic);
  check("at bid the value is net acres x bid", near(a.atBid!.value, pkgA.reduce((t, s) => t + s.netAcres * s.bidPerAcre, 0)));
  check("at target: value is the solved bid x net acres, and its IRR is the target", near(a.atTarget!.value, a.atTarget!.bid * a.netAcres) && Math.abs(a.atTarget!.irr! - 0.2) < 1e-3, `${a.atTarget!.irr}`);
  check("each package is valued on its own slots", a.slotIds.join(",") === "1,2" && v.packages.find((p) => p.id === "pkg-2")!.slotIds.join(",") === "3");
  const offUi = { ...ui, includeSlot: { 3: false } };
  const vOff = valuePackages(assigned, offUi, data) as TradeValuation;
  check("a slot not included in the model is left out of its package", vOff.packages.find((p) => p.id === "pkg-2")!.slotIds.length === 0 && vOff.packages.find((p) => p.id === "pkg-2")!.atBid === null);

  // ---- our acreage, modeled ----
  check("with no slot in Our acreage the valuation has no our-side package", !v.packages.some((p) => p.id === OUR_PACKAGE_ID));
  const mixed = { ...inputs, slots: inputs.slots.map((s, i) => ({ ...s, tradePackageId: i < 2 ? "pkg-1" : OUR_PACKAGE_ID })) };
  const vm = valuePackages(mixed, ui, data) as TradeValuation;
  const ourV = vm.packages.find((p) => p.id === OUR_PACKAGE_ID)!;
  const theirsTgt = vm.packages.find((p) => p.id === "pkg-1")!.atTarget;
  const ourSlotsRun = prepareRun(mixed, ui).slots.filter((s) => s.tradePackageId === OUR_PACKAGE_ID);
  check("slots in Our acreage are valued by the engine like a package: at bid and at the target IRR", ourV.slotIds.join(",") === "3" && near(ourV.atBid!.value, fullCycleSummary(runDeal(ourSlotsRun, prepareRun(mixed, ui).deal, data)).acquisition) && ourV.atTarget !== null && theirsTgt !== null && Math.abs(ourV.atTarget.irr! - 0.2) < 1e-3, `our target ${ourV.atTarget?.bid}`);
  const typedNone = { ...ui.trade, ours: [{ id: "our-1", name: "x", netAcres: 0, nri: 0.8, pricePerAcre: 12000 }] };
  const mr = tradeRows(typedNone, vm, mixed.slots);
  const theirsA = vm.packages.find((p) => p.id === "pkg-1")!;
  check("Our acreage is not one of their packages in the ratios", mr.rows.length === 1 && mr.rows[0].id === "pkg-1" && mr.total === null);
  check("modeled only: the at-bid ratio is our at-bid $/acre over theirs", near(mr.rows[0].bidRatio, (ourV.atBid!.value / ourV.netAcres) / (theirsA.atBid!.value / theirsA.netAcres)));
  check("and the target-IRR ratio is our target-IRR $/acre over theirs, the same hurdle on both sides", ourV.atTarget && theirsA.atTarget ? near(mr.rows[0].targetRatio, (ourV.atTarget.value / ourV.netAcres) / (theirsA.atTarget.value / theirsA.netAcres)) : mr.rows[0].targetRatio === null);
  const typedSome = { ...ui.trade, ours: [{ id: "our-1", name: "x", netAcres: 100, nri: 0.8, pricePerAcre: 12000 }] };
  const both = tradeRows(typedSome, vm, mixed.slots);
  const halfModeled = tradeRows({ ...typedNone, ours: [{ id: "our-1", name: "x", netAcres: 100, nri: 0.8, pricePerAcre: 12000, pctTraded: 1 }], modeledPctTraded: 0.5 }, vm, mixed.slots);
  check("modeled acreage has its own % to trade", near(halfModeled.oursBid!.tradedAcres, 100 + ourV.netAcres * 0.5) && near(halfModeled.oursBid!.tradedValue, 1_200_000 + ourV.atBid!.value * 0.5));
  check("typed and modeled acreage add together on our side", near(both.oursBid!.acres, 100 + ourV.netAcres) && near(both.oursBid!.value, 1_200_000 + ourV.atBid!.value));
  check("typed acreage keeps its $/acre under the target-IRR valuation", !ourV.atTarget || near(both.oursTarget!.value, 1_200_000 + ourV.atTarget.value));
  const noTarget: TradeValuation = { ...vm, packages: vm.packages.map((p) => (p.id === OUR_PACKAGE_ID ? { ...p, atTarget: null, targetNote: "Below the target IRR even at $1/acre." } : p)) };
  const nt = tradeRows({ ...typedSome, valueMode: "target" }, noTarget, mixed.slots);
  check("when our modeled acreage cannot reach the target, target-IRR ratios and balancing say n/a rather than use typed rows alone", nt.oursTarget === null && nt.rows[0].targetRatio === null && nt.rows[0].gap === null && nt.rows[0].bidRatio !== null);
  check("the export and package names call it Our acreage", packageName(ui.trade.packages, OUR_PACKAGE_ID) === "Our acreage");

  // ---- state ----
  let s: AppState = { ...st0, inputs: assigned, ui };
  s = reducer(s, { type: "DUPLICATE_SLOT", slotId: 1 });
  check("a duplicated slot stays in its package", s.inputs.slots[1].tradePackageId === "pkg-1" && s.inputs.slots.length === 4);
  s = reducer(s, { type: "REMOVE_TRADE_PACKAGE", id: "pkg-2" });
  check("removing a package takes its slots out of the trade", s.inputs.slots.every((x) => x.tradePackageId !== "pkg-2") && s.ui.trade.packages.length === 1);
  const arch = makeArchivedDeal("Trade test", assigned, { ...ui, trade: { ...ui.trade, pctTraded: 0.6 } });
  check("an archived deal keeps the trade setup and the slots' packages", arch.ui.trade?.pctTraded === 0.6 && arch.inputs.slots[2].tradePackageId === "pkg-2" && tradeFromArchive(arch).pctTraded === 0.6);
  check("a deal archived before the tab loads with the default trade setup", tradeFromArchive({ ...arch, ui: { includeSlot: {}, chartWindow: "10Y" } }).packages[0].name === "Package A");
  const loaded = reducer({ ...st0, ui: { ...ui, trade: { ...ui.trade, pctTraded: 0.3 } } }, { type: "LOAD_INPUTS", inputs });
  check("loading other inputs without a trade setup resets it rather than keeping the last deal's", loaded.ui.trade.pctTraded === 1 && loaded.results.trade === null);

  // ---- export ----
  const withVal: AppState = { ...st0, inputs: assigned, ui: { ...ui, trade: { ...ui.trade, ours: [{ id: "our-1", name: "Ours", netAcres: 100, nri: 0.8, pricePerAcre: 12000 }] } }, results: { ...st0.results, trade: v } };
  const rep = buildTradeReport(withVal);
  check("the export carries the trade tables when the valuation is current", rep !== null && rep.ratios.rows.length === 3 && rep.ratios.rows[2][0] === "All packages", String(rep?.ratios.rows.length));
  check("the export's package returns have no PV-10 either", rep !== null && !rep.returns.head.some((h) => /PV/.test(h)) && rep.returns.rows.every((r) => r.length === rep.returns.head.length));
  // Ratio vs. price and Full trade in the export: 100 of our acres at $12,000, on the same axes as the page.
  check("the export carries the ratio vs. price grid: 7 rows of their $/acre by 7 of ours", rep !== null && rep.ratioGrid.table.rows.length === 7 && rep.ratioGrid.table.head.length === 8 && rep.ratioGrid.title === "Ratio vs. price: their net acres for 1 of our net acres");
  const gTheir = Number(rep!.fullTrade.table.rows[2][0].replace(/[$,]/g, "")), gOur = Number(rep!.fullTrade.table.head[3].replace(/[$,]/g, ""));
  check("a ratio grid cell in the export is our $/acre over theirs", rep!.ratioGrid.table.rows[2][3] === ratio2(gOur / gTheir), `${rep!.ratioGrid.table.rows[2][3]} vs ${ratio2(gOur / gTheir)}`);
  check("a full trade cell in the export is our 100 traded acres times our $/acre over theirs", rep!.fullTrade.table.rows[2][3] === fmtNumber((100 * gOur) / gTheir, 2) && rep!.fullTrade.title === "Full trade: their net acres for all 100.00 of our net acres", `${rep!.fullTrade.table.rows[2][3]} | ${rep!.fullTrade.title}`);
  const repParity = rep!.balance.rows.find((r) => r[0] === "All packages")![6];
  check("the export's full trade headline matches the balancing table's acres at parity (no cash)", rep!.fullTrade.note.includes(` get ${repParity} of theirs`), `${rep!.fullTrade.note} | ${repParity}`);
  // The real export path: run the model on these inputs, then attach the same valuation.
  const ePrep = prepareRun(withVal.inputs, withVal.ui), eSig = inputSignature(withVal.inputs, withVal.ui.includeSlot);
  const ran = reducer(withVal, { type: "RUN_DONE", signature: eSig, base: runDeal(ePrep.slots, ePrep.deal, data), standalone: {}, fullCycle: {}, ranAt: "2026-12-08T12:00:00Z", runInputs: { deal: ePrep.deal, slots: ePrep.slots } });
  const html = await buildEmailReport({ ...ran, results: { ...ran.results, trade: v } }, async () => null, new Date(), data);
  check("the email renders both grids with their titles", html.includes("Ratio vs. price: their net acres for 1 of our net acres") && html.includes("Full trade: their net acres for all 100.00 of our net acres") && html.includes(rep!.fullTrade.table.rows[6][7]));
  const csv = tradeCsv(withVal.ui.trade, tradeRows(withVal.ui.trade, v, withVal.inputs.slots), v, withVal.inputs.slots);
  check("the export carries the trade summary, its traded value matching the ours table's Traded row", rep!.summary.trading.rows.find((r) => r[0] === "Total traded")![4] === rep!.ours.rows.find((r) => r[0] === "Traded")![4] && rep!.summary.receiving.rows.some((r) => r[0] === "Total acquired"));
  check("the email shows the trade summary", html.includes("Trade summary") && html.includes("Receiving: Package A + Package B"));
  check("the email numbers their packages in fill order and states it", html.includes(">1. Package A<") && html.includes(">2. Package B<") && html.includes("Fill order: 1. Package A, 2. Package B."));
  {
    const flipped: AppState = { ...withVal, ui: { ...withVal.ui, trade: { ...withVal.ui.trade, packages: movePackage(withVal.ui.trade.packages, 0, 1) } } };
    const repF = buildTradeReport(flipped);
    check("after moving A later the export's fill order follows (and the valuation still counts as current)", repF !== null && repF.summary.receiving.rows[0][0] === "1. Package B" && repF.summary.receiving.rows[1][0] === "2. Package A" && repF.summary.note.includes("Fill order: 1. Package B, 2. Package A."), repF?.summary.note ?? "null");
  }
  check("the CSV numbers their packages in fill order", /Trade summary: receiving \(in fill order\)/.test(csv) && /\n"?1\. Package A"?,/.test(csv), csv.split("\n").filter((l) => /Package A/.test(l)).join(" / "));
  check("the CSV carries the trade summary", /Trade summary: trading/.test(csv) && /Trade summary: receiving/.test(csv));
  check("the CSV carries both grids", /Ratio vs\. price: their acres for 1 of ours/.test(csv) && /Full trade, no cash: their acres for all 100 of ours/.test(csv), csv.split("\n").slice(-3).join(" / "));
  const moved = { ...withVal, inputs: { ...assigned, slots: assigned.slots.map((x, i) => (i === 0 ? { ...x, netAcres: x.netAcres + 5 } : x)) } };
  check("and leaves them out once the inputs change (the check above can fail)", buildTradeReport(moved) === null);

  // ---- trade summary: the owner's Towe / Rubel + Storm workbook, on the net basis ----
  // Ours at the workbook's values (its $12,600 is per NRI acre; here per net acre = value / net). 75% traded.
  // The sheet shows net acres rounded: 302.2 + 71.5 would total 373.7, the sheet says 373.6, so the inputs are 302.16 and 71.46.
  // Theirs at $8,400 per NRI acre at 80% NRI. Storm is 139.1 net; Larrick has acreage but the value runs out first.
  {
    const ws: TradeSetup = { ...defaultTrade(), basis: "net", valueMode: "bid", pctTraded: 0.75, cashBoot: 0,
      ours: [{ id: "o1", name: "OWS Rutledge (Towe)", netAcres: 302.16, nri: 241.7 / 302.16, pricePerAcre: 3045732 / 302.16 },
             { id: "o2", name: "Remaining Acreage (HWW)", netAcres: 71.46, nri: 57.2 / 71.46, pricePerAcre: 720216 / 71.46 }],
      packages: [{ id: "a", name: "Rubel SW (3 wells)" }, { id: "b", name: "Rubel SE (2 wells)" }, { id: "c", name: "Storm" }, { id: "d", name: "Larrick" }] } as TradeSetup;
    const pv = (id: string, net: number, value: number) => ({ id, slotIds: [1], netAcres: net, nriNetAcres: net * 0.8, atBid: { value, irr: 0.2, moic: 2, pv10: 0 }, atTarget: null });
    const wv: TradeValuation = { signature: "x", targetIrr: 0.2, ranAt: "now", packages: [pv("a", 198.7, 1335400), pv("b", 139.3, 935967), pv("c", 139.1, 139.1 * 0.8 * 8400), pv("d", 100, 100 * 0.8 * 8400)] };
    const sm = tradeSummary(ws, tradeRows(ws, wv, []), wv, []);
    const f1 = (x: number) => fmtNumber(x, 1), f0 = (x: number | null) => fmtNumber(x ?? NaN, 0, "$");
    const tw = sm.trading, rc = sm.receiving;
    check("summary trading: total available 373.6 net, 298.9 NRI acres, $3,765,948", f1(tw.available.net) === "373.6" && f1(tw.available.nri) === "298.9" && f0(tw.available.value) === "$3,765,948", `${f1(tw.available.net)} ${f1(tw.available.nri)} ${f0(tw.available.value)}`);
    check("summary trading: 75% traded = 280.2 net, 224.2 NRI acres, $2,824,461", fmtPct(tw.pct, 0) === "75%" && f1(tw.traded.net) === "280.2" && f1(tw.traded.nri) === "224.2" && f0(tw.traded.value) === "$2,824,461", `${f1(tw.traded.net)} ${f1(tw.traded.nri)} ${f0(tw.traded.value)}`);
    check("summary trading: remaining 93.4 net, 74.7 NRI acres, $941,487", f1(tw.remaining.net) === "93.4" && f1(tw.remaining.nri) === "74.7" && f0(tw.remaining.value) === "$941,487", `${f1(tw.remaining.net)} ${f1(tw.remaining.nri)} ${f0(tw.remaining.value)}`);
    check("summary receiving: Rubel SW and SE bought whole", f1(rc.rows[0].net) === "198.7" && f0(rc.rows[0].value) === "$1,335,400" && f1(rc.rows[1].net) === "139.3" && f1(rc.rows[1].nri) === "111.4" && f0(rc.rows[1].value) === "$935,967");
    check("summary receiving: Storm partly, 82.3 net, 65.8 NRI acres, the $553,09x left (the sheet's inputs are rounded to the dollar)", f1(rc.rows[2].net) === "82.3" && f1(rc.rows[2].nri) === "65.8" && ["$553,094", "$553,095"].includes(f0(rc.rows[2].value)), `${f1(rc.rows[2].net)} ${f1(rc.rows[2].nri)} ${f0(rc.rows[2].value)}`);
    check("summary receiving: Larrick gets nothing once the value runs out", rc.rows[3].net === 0 && rc.rows[3].value === 0);
    check("summary receiving: total acquired 420.3 net, 336.2 NRI acres, our traded $2,824,461, nothing unspent", f1(rc.acquired.net) === "420.3" && f1(rc.acquired.nri) === "336.2" && f0(rc.acquired.value) === "$2,824,461" && rc.unspent < 0.5, `${f1(rc.acquired.net)} ${f1(rc.acquired.nri)} ${f0(rc.acquired.value)}`);
    check("summary trade ratio 1.50 : 1.00", sm.ratio !== null && ratio2(sm.ratio) === "1.50", String(sm.ratio));
    // Fill order: Storm first means Storm is bought whole and Rubel SE becomes the partial one.
    const reord = { ...ws, packages: movePackage(movePackage(ws.packages, 2, -1), 1, -1) };
    const smR = tradeSummary(reord, tradeRows(reord, wv, []), wv, []);
    check("moving Storm to fill first buys Storm whole, then Rubel SW, and Rubel SE takes the rest", reord.packages.map((p) => p.name).join(",") === "Storm,Rubel SW (3 wells),Rubel SE (2 wells),Larrick" && f1(smR.receiving.rows[0].net) === "139.1" && f1(smR.receiving.rows[1].net) === "198.7" && f1(smR.receiving.rows[2].net) === "82.5" && smR.receiving.rows[3].net === 0, smR.receiving.rows.map((r) => `${r.name} ${f1(r.net)}`).join(" | "));
    check("same prices, so the fill order moves acres between packages but not the total acquired", f1(smR.receiving.acquired.net) === f1(sm.receiving.acquired.net) && Math.abs(smR.receiving.acquired.value! - sm.receiving.acquired.value!) < 1e-6);
    check("movePackage leaves the order alone past either end", movePackage(ws.packages, 0, -1).map((p) => p.id).join("") === "abcd" && movePackage(ws.packages, 3, 1).map((p) => p.id).join("") === "abcd");
    check("reordering packages keeps the valuation current; adding one does not", tradeSignature(assigned, { includeSlot: {}, trade: reord }) === tradeSignature(assigned, { includeSlot: {}, trade: ws }) && tradeSignature(assigned, { includeSlot: {}, trade: { ...ws, packages: [...ws.packages, { id: "e", name: "E" }] } }) !== tradeSignature(assigned, { includeSlot: {}, trade: ws }));
    // Counterfactuals: cash we pay buys more of Storm; enough value to buy everything leaves the rest unspent.
    const withCash = tradeSummary({ ...ws, cashBoot: 100000 }, tradeRows({ ...ws, cashBoot: 100000 }, wv, []), wv, []);
    check("cash we pay is spent on their acreage too", Math.abs(withCash.receiving.acquired.value! - 2924461) < 1 && withCash.receiving.rows[2].net > sm.receiving.rows[2].net);
    const all = tradeSummary({ ...ws, pctTraded: 1, ours: ws.ours.map((r) => ({ ...r, pricePerAcre: r.pricePerAcre * 2 })) }, tradeRows({ ...ws, pctTraded: 1, ours: ws.ours.map((r) => ({ ...r, pricePerAcre: r.pricePerAcre * 2 })) }, wv, []), wv, []);
    check("when our value exceeds all their packages, every package is bought whole and the rest shows as not covered", all.receiving.rows.every((r, i) => Math.abs(r.net - wv.packages[i].netAcres) < 1e-9) && all.receiving.unspent > 0);
  }

  // ---- on the page ----
  render(<App data={data} initial={{ ...st0, inputs }} restoreDraft={false} />);
  const tab = [...document.querySelectorAll(".rail nav .tab")].find((b) => b.textContent === "Acreage Trade") as HTMLElement;
  check("the Acreage Trade tab is in the rail", !!tab);
  tab.click();
  await waitFor(() => screen.getByTestId("acreage-trade"));
  check("Value packages is disabled until a slot is in a package", (screen.getByTestId("trade-value") as HTMLButtonElement).disabled);
  fireEvent.click(screen.getByTestId("trade-add-package"));
  await waitFor(() => { if (document.querySelectorAll(".trade-pkg").length !== 2) throw new Error("no second package"); });
  const sel = (id: number) => document.querySelector(`[data-trade-slot='${id}']`) as HTMLSelectElement;
  fireEvent.change(sel(1), { target: { value: "pkg-1" } });
  fireEvent.change(sel(2), { target: { value: "pkg-1" } });
  fireEvent.change(sel(3), { target: { value: "pkg-2" } });
  check("each slot's package is picked from a list of the packages", sel(3).value === "pkg-2" && [...sel(3).options].map((o) => o.textContent).join("|") === "Not in the trade|Package A|Package B|Our acreage");
  const acresBox = document.querySelector("[data-our='our-1'] td:nth-child(2) input") as HTMLInputElement;
  fireEvent.focus(acresBox); fireEvent.change(acresBox, { target: { value: "200" } }); fireEvent.blur(acresBox);
  await waitFor(() => { if (!/2,400,000/.test(screen.getByTestId("trade-ours-value").textContent ?? "")) throw new Error("value not updated"); });
  check("our acreage value is acres x $/acre as you type (200 x $12,000)", /\$2,400,000/.test(screen.getByTestId("trade-ours-value").textContent ?? ""), screen.getByTestId("trade-ours-value").textContent ?? "");
  const pctBox = document.querySelector("[data-our-pct='our-1'] input") as HTMLInputElement;
  check("each typed row has a % to trade, 100% by default", !!pctBox && pctBox.value === "100", pctBox?.value);
  fireEvent.focus(pctBox); fireEvent.change(pctBox, { target: { value: "50" } }); fireEvent.blur(pctBox);
  await waitFor(() => { if (!/\$1,200,000/.test(screen.getByTestId("trade-ours-traded").textContent ?? "")) throw new Error("pct not applied"); });
  check("trading 50% of the row trades half its value ($1,200,000) and the total shows 50%", screen.getByTestId("trade-ours-pct").textContent === "50%", screen.getByTestId("trade-ours-pct").textContent ?? "");
  fireEvent.focus(pctBox); fireEvent.change(pctBox, { target: { value: "100" } }); fireEvent.blur(pctBox);
  await waitFor(() => { if (!/\$2,400,000/.test(screen.getByTestId("trade-ours-traded").textContent ?? "")) throw new Error("pct not restored"); });
  fireEvent.click(screen.getByTestId("trade-value"));
  await waitFor(() => screen.getByTestId("trade-ratios"), { timeout: 20000 });
  const ratioCell = document.querySelector("[data-trade-row='pkg-1'] [data-ratio='bid']")?.textContent ?? "";
  const pageA = (valuePackages({ ...inputs, slots: inputs.slots.map((x) => ({ ...x, tradePackageId: x.slotId < 3 ? "pkg-1" : "pkg-2" })) }, { ...st0.ui, trade: { ...defaultTrade(), packages: [{ id: "pkg-1", name: "Package A" }, { id: "pkg-2", name: "Package B" }] } }, data) as TradeValuation).packages[0];
  check("the page's ratio at bid is our $12,000 over package A's $/net acre at bid", ratioCell === fmtRatio(12000 / (pageA.atBid!.value / pageA.netAcres)), ratioCell);
  check("Value packages with no model run first runs the model and stays on the trade tab", !!screen.queryByTestId("acreage-trade") && /from the current run/.test(screen.getByTestId("trade-slot-returns-note").textContent ?? ""));
  const irrCell = (id: number) => document.querySelector(`[data-slot-irr='${id}']`)?.textContent ?? "";
  const runSlots = runStandaloneSlots(prepareRun(inputs, st0.ui).slots, prepareRun(inputs, st0.ui).deal, data);
  check("the slot table shows each slot's individual full-cycle IRR and MOIC from the run", irrCell(1) === fmtPct(runSlots[1]!.irr, 1) && document.querySelector("[data-slot-moic='2']")?.textContent === fmtMultiple(runSlots[2]!.moic), `${irrCell(1)} vs ${fmtPct(runSlots[1]!.irr, 1)}`);
  check("the table has a row per package and an All packages total", !!document.querySelector("[data-trade-row='pkg-2']") && !!document.querySelector("[data-trade-row='all']"));
  check("package returns show IRR and MOIC, with no PV-10 columns", ![...document.querySelectorAll("[data-testid='trade-returns'] th")].some((h) => /PV/.test(h.textContent ?? "")) && [...document.querySelectorAll("[data-testid='trade-returns'] th")].filter((h) => h.textContent === "MOIC").length === 2);
  check("package returns show the solved bid for the target IRR", /^\$[\d,]+$/.test(document.querySelector("[data-solved-bid='pkg-1']")?.textContent ?? ""), document.querySelector("[data-solved-bid='pkg-1']")?.textContent ?? "");
  check("the ratio vs. price table is titled with what a cell means", screen.getByTestId("trade-grid-title").textContent === "Their net acres for 1 of our net acres", screen.getByTestId("trade-grid-title").textContent ?? "");
  check("the ratio vs. price table is drawn, with the current cell marked", document.querySelectorAll("[data-testid='trade-grid'] tbody tr").length === 7 && document.querySelectorAll("[data-testid='trade-grid'] .trade-current").length === 1);
  // Full trade: all 200 of our acres, no cash. Each cell = 200 x our $/acre over theirs; the headline is at current values.
  check("the trade summary is on the page, both sides, with the trade ratio", !!screen.queryByTestId("trade-sum-trading") && !!screen.queryByTestId("trade-sum-receiving") && / : 1\.00$/.test(screen.getByTestId("trade-sum-ratio").textContent ?? ""), screen.queryByTestId("trade-sum-ratio")?.textContent ?? "");
  const cellNum = (sel: string) => Number((document.querySelector(sel)?.textContent ?? "NaN").replace(/[$,]/g, "") || "0");
  const acqV = cellNum("[data-sum='acquired'] td:last-child"), tradedV = cellNum("[data-sum='traded'] td:last-child"), unspentV = document.querySelector("[data-sum='unspent']") ? cellNum("[data-sum='unspent'] td:last-child") : 0;
  check("on the page, total acquired plus anything their packages do not cover equals our traded value", Number.isFinite(acqV) && tradedV > 0 && Math.abs(acqV + unspentV - tradedV) <= 1, `${acqV} + ${unspentV} vs ${tradedV}`);
  {
    const before = [...document.querySelectorAll("[data-testid='trade-sum-receiving'] [data-sum-pkg] td:first-child")].map((c) => c.textContent).join(",");
    fireEvent.click(screen.getByTestId("trade-later-pkg-1"));
    await waitFor(() => { if (document.querySelector("[data-package]")?.getAttribute("data-package") !== "pkg-2") throw new Error("order"); });
    const after = [...document.querySelectorAll("[data-testid='trade-sum-receiving'] [data-sum-pkg] td:first-child")].map((c) => c.textContent).join(",");
    check("on the page, moving package A later puts B first in the fill order and the summary, without asking to re-value", before === "Package A,Package B" && after === "Package B,Package A" && screen.getByTestId("trade-order-pkg-2").textContent === "1" && !/Inputs changed/.test(document.body.textContent ?? ""), `${before} -> ${after}`);
    fireEvent.click(screen.getByTestId("trade-earlier-pkg-1"));
    await waitFor(() => { if (document.querySelector("[data-package]")?.getAttribute("data-package") !== "pkg-1") throw new Error("order back"); });
  }
  check("the full trade table is titled with our whole traded acreage", screen.getByTestId("trade-full-title").textContent === "Their net acres for all 200.00 of our net acres", screen.getByTestId("trade-full-title").textContent ?? "");
  const fullCells = [...document.querySelectorAll("[data-testid='trade-full-grid'] tbody tr")].map((r) => [...r.querySelectorAll("td")].map((c) => c.textContent ?? ""));
  const ratioCells = [...document.querySelectorAll("[data-testid='trade-grid'] tbody tr")].map((r) => [...r.querySelectorAll("td")].map((c) => c.textContent ?? ""));
  const theirTop = Number(fullCells[0][0].replace(/[$,]/g, "")), ourLeft = Number(document.querySelectorAll("[data-testid='trade-full-grid'] thead tr")[1].querySelectorAll("th")[1].textContent!.replace(/[$,]/g, ""));
  check("a full trade cell is our 200 acres times our $/acre over theirs", fullCells[0][1] === fmtNumber((200 * ourLeft) / theirTop, 2) && fullCells.length === 7 && fullCells[0].length === 8, `${fullCells[0][1]} vs ${fmtNumber((200 * ourLeft) / theirTop, 2)}`);
  check("full trade shares the ratio table's price axes", fullCells.every((r, i) => r[0] === ratioCells[i][0]));
  const fullNow = screen.getByTestId("trade-full-now").textContent ?? "";
  const parityAll = document.querySelector("[data-parity='all']")?.textContent ?? "";
  check("with no cash, the full trade at current values equals the balancing table's acres at parity for all packages", (document.querySelector("[data-cash='all']") !== null) && parityAll !== "" && fullNow.includes(` get ${parityAll} of their`) && /all 200\.00 of our net acres \(worth \$2,400,000\)/.test(fullNow), `${fullNow} | parity ${parityAll}`);
  check("the full trade table marks its current cell too", document.querySelectorAll("[data-testid='trade-full-grid'] .trade-current").length === 1);
  fireEvent.click(screen.getByTestId("trade-mode-target"));
  await waitFor(() => { if (!document.querySelector("[data-testid='trade-mode-target'][aria-pressed='true']")) throw new Error("mode"); });
  const parity = document.querySelector("[data-parity='pkg-1']")?.textContent ?? "";
  check("switching balancing to the target-IRR value uses that value", parity === ((200 * 12000) / (pageA.atTarget!.value / pageA.netAcres)).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 }), parity);
  // Cash boot on the page: balance it, then flip who pays.
  const allCash = document.querySelector("[data-cash='all']")?.textContent ?? "";
  fireEvent.click(screen.getByTestId("trade-boot-balance"));
  await waitFor(() => { if (document.querySelector("[data-gap='all']")?.textContent !== "-") throw new Error("gap not closed"); });
  check("Balance with cash closes the All packages gap", document.querySelector("[data-gap='all']")?.textContent === "-" && allCash !== "-", allCash);
  const bootIn = screen.getByTestId("trade-boot").querySelector("input") as HTMLInputElement;
  const whoPays = allCash.startsWith("-") ? "they" : "we";
  check("and sets the amount and who pays from the sign of cash to balance", document.querySelector(`[data-testid='trade-boot-${whoPays}'][aria-pressed='true']`) !== null && bootIn.value.replace(/[^\d]/g, "") === allCash.replace(/[^\d]/g, ""), `${whoPays} ${bootIn.value}`);
  check("the headline shows the effective ratio counting the cash", /counting the cash/.test(screen.getByTestId("trade-headline").textContent ?? "") && /cash (we|they) pay/.test(screen.getByTestId("trade-headline").textContent ?? ""));
  fireEvent.click(screen.getByTestId(`trade-boot-${whoPays === "we" ? "they" : "we"}`));
  await waitFor(() => { if (document.querySelector("[data-gap='all']")?.textContent === "-") throw new Error("not flipped"); });
  const dollars = (txt: string) => (txt.startsWith("-") ? -1 : 1) * Number(txt.replace(/[^\d]/g, ""));
  const flipped = dollars(document.querySelector("[data-gap='all']")?.textContent ?? "");
  check("flipping who pays leaves a gap of twice the cash to balance", Math.abs(flipped - 2 * dollars(allCash)) <= 1, `${flipped} vs ${2 * dollars(allCash)}`);
  fireEvent.click(screen.getByTestId("trade-boot-clear"));
  await waitFor(() => { if (document.querySelector("[data-gap='all']")?.textContent !== allCash) throw new Error("not cleared"); });
  check("Clear removes the cash", document.querySelector("[data-gap='all']")?.textContent === allCash && !/counting the cash/.test(screen.getByTestId("trade-headline").textContent ?? ""));
  check("assigning packages did not mark the model stale", !/Inputs changed since last run/.test(document.body.textContent ?? ""));
  fireEvent.change(sel(3), { target: { value: "" } });
  await waitFor(() => { if (!/Inputs changed since packages were valued/.test(document.body.textContent ?? "")) throw new Error("not stale"); });
  check("moving a slot out of a package marks the valuation stale", /Inputs changed since packages were valued/.test(document.body.textContent ?? ""));

  // Editing a bid on the trade table: the returns go stale until the model runs again.
  const irrBefore = irrCell(1);
  const bidBox = document.querySelector("[data-trade-bid='1'] input") as HTMLInputElement;
  check("each slot's bid is editable on the trade table", !!bidBox && Number(bidBox.value) === inputs.slots[0].bidPerAcre, bidBox?.value);
  fireEvent.focus(bidBox); fireEvent.change(bidBox, { target: { value: String(inputs.slots[0].bidPerAcre + 4000) } }); fireEvent.blur(bidBox);
  await waitFor(() => { if (!/from the last run/.test(screen.getByTestId("trade-slot-returns-note").textContent ?? "")) throw new Error("not stale"); });
  check("after a bid edit the slot returns are marked as from the last run", /from the last run/.test(screen.getByTestId("trade-slot-returns-note").textContent ?? "") && document.querySelector("[data-slot-irr='1']")?.classList.contains("ro") === true);
  check("the edited bid holds in the slot input after the edit", Number((document.querySelector("[data-trade-bid='1'] input") as HTMLInputElement).value) === inputs.slots[0].bidPerAcre + 4000);
  fireEvent.click(screen.getByTestId("trade-run-model"));
  await waitFor(() => { if (!/from the current run/.test(screen.getByTestId("trade-slot-returns-note").textContent ?? "")) throw new Error("not rerun"); }, { timeout: 20000 });
  const bumped = { ...inputs, slots: inputs.slots.map((x, i) => (i === 0 ? { ...x, bidPerAcre: x.bidPerAcre + 4000 } : x)) };
  const rerun = runStandaloneSlots(prepareRun(bumped, st0.ui).slots, prepareRun(bumped, st0.ui).deal, data);
  check("Recalculate slot returns re-runs in place: slot 1's IRR is the engine's at the new bid, and lower", irrCell(1) === fmtPct(rerun[1]!.irr, 1) && rerun[1]!.irr! < runSlots[1]!.irr! && irrCell(1) !== irrBefore && !!screen.queryByTestId("acreage-trade"), `${irrBefore} -> ${irrCell(1)}`);

  // Our acreage on the page: pick it for a slot, value, and see the modeled rows.
  check("each slot's package list offers Our acreage", [...sel(3).options].some((o) => o.value === OUR_PACKAGE_ID && o.textContent === "Our acreage"));
  fireEvent.change(sel(3), { target: { value: OUR_PACKAGE_ID } });
  await waitFor(() => { if (!document.querySelector("[data-our='modeled-pending']")) throw new Error("no pending row"); });
  check("before valuing, Our acreage offered says the modeled slots are waiting on Value packages", /Press Value packages/.test(document.querySelector("[data-our='modeled-pending']")?.textContent ?? ""));
  fireEvent.click(screen.getByTestId("trade-value"));
  await waitFor(() => { if (!document.querySelector("[data-our='modeled-bid']")) throw new Error("not valued"); }, { timeout: 30000 });
  const slot3Bid = inputs.slots[2].bidPerAcre;
  check("after valuing, the modeled row's at-bid $/acre is the slot's own bid", document.querySelector("[data-modeled-per='bid']")?.textContent === fmtNumber(slot3Bid, 0, "$"), document.querySelector("[data-modeled-per='bid']")?.textContent ?? "");
  check("and a target-IRR row and both totals are shown", !!document.querySelector("[data-our='modeled-target']") && !!screen.queryByTestId("trade-ours-value-target"));
  check("Our acreage shows in Package returns", /Our acreage/.test(document.querySelector("[data-testid='trade-returns']")?.textContent ?? ""));

  console.log(failures ? `\n${failures} check(s) FAILED` : "\nAcreage trade: all checks passed");
  process.exit(failures ? 1 : 0);
}
main().catch((e) => { console.error(e); process.exit(1); });
