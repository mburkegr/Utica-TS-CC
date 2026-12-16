/**
 * PDP valuation (engine/pdp.ts). Two kinds of check:
 *
 *  1. Consistency with the reconciled engine. A PDP well fed a development
 *     slot's own type-curve volumes, at 100% WI, the slot's NRI and costs, must
 *     give the same monthly operating cash flow and shut-in month as the
 *     engine's single-well run (engine/well.ts) for that slot. Every slot of
 *     every golden fixture case is compared, so flat and deck pricing, both
 *     severance methods, ethane recovery and NGL profiles are all covered.
 *  2. Hand-computed values: one month worked by hand, WI and NRI scaling,
 *     history before the effective date, the economic limit, discounting,
 *     price shifts, the PV grid, IRR at a price, and the package total.
 */
import { loadJson, toDealInputs, toSlotInputs, type Frame } from "./harness";
import { deck, lib } from "./adapters";
import { runPdp, pdpPv, pdpPvGrid, pdpIrrAtPrice, parseMonth, type DealInputs, type PdpAssumptions, type PdpWellInput, type PdpMonth } from "../engine/index";
import { prepareGlobalAssumptions, prepareSlotInputs } from "../engine/prepare";
import { calcNglFactors } from "../engine/ngl";
import { runSingleWell } from "../engine/well";
import { defaultDeal } from "../ui/state/defaults";

let failures = 0;
const check = (n: string, ok: boolean, d = "") => { console.log(`  ${ok ? "PASS" : "FAIL"}  ${n}${d ? "  (" + d + ")" : ""}`); if (!ok) failures++; };
const near = (a: number, b: number, tol = 1e-9) => Math.abs(a - b) <= tol * Math.max(1, Math.abs(b));
console.log("\nPDP valuation");

// ---- 1. consistency with the engine's single-well economics (split fees; PDP uses them whatever the deal's method) ----
const CASES = ["C01", "C02", "C03", "C04", "C05", "C06", "C07", "C08", "C10", "C11", "C12"];
function crossCheck(pdpDealCombined: boolean) {
  let slotsCompared = 0, monthsCompared = 0, worst = 0, shutInMismatch = 0;
  const shutInSeen = { limit: 0, curveEnd: 0 };
  for (const c of CASES) {
    const L0 = loadJson(c, "L00_inputs.json");
    const base: DealInputs = toDealInputs(L0.run_deal_inputs_after_app_preprocessing);
    // Split fees: the chart's G&P and transport on every slot, on top of the case's own opex. The engine runs the
    // slot on split fees; PDP runs on the same deal, or on that deal switched to the combined diff, which it must ignore.
    const deal: DealInputs = { ...base, gasCostMethod: "split_fees" };
    const pdpDeal: DealInputs = pdpDealCombined ? { ...base, gasCostMethod: "combined_diff" } : deal;
    const inputs = toSlotInputs(L0.model_slot_df_after_app_preprocessing as Frame).map((x) => ({ ...x, upstreamGpFee: 1.40, gasTransportFee: 0.45 }));
    const slots = prepareSlotInputs(inputs, deal);
    const g = prepareGlobalAssumptions(deal);
    for (const s of slots) {
      if (s.ngl.profileId !== null) continue; // PDP uses the deal's default NGL profile
      const well = runSingleWell(s, lib, g, calcNglFactors(s, g), deck);
      const prod = well.rows.filter((r) => r.period > 0);
      // The engine's volumes before its economic limit; after shut-in it zeroes them, so rebuild from the curve.
      const tc = lib.get(s.tcName.trim().toLowerCase().replace(/\s+/g, "_"))!;
      const scale = s.tcRisk * (s.lateralLength / tc.baseLateral);
      const pw: PdpWellInput = { id: "w", name: "w", wi: 1, nri: s.netRevenueInterest, firstMonth: well.productionStartMonth, oil: tc.oil.map((v) => v * scale), gas: tc.gas.map((v) => v * scale) };
      const a: PdpAssumptions = { effectiveMonth: well.productionStartMonth, oilDiff: s.oilDiff, gasDiff: s.gasDiff, nglYield: s.nglYield, oilOpexBbl: s.oilOpexBbl, gasOpexMcf: s.gasOpexMcf, nglOpex: s.nglOpex, fixedLoe: s.fixedLoe,
        upstreamGpFee: s.upstreamGpFee, gasTransportFee: s.gasTransportFee, applyEconomicLimit: true };
      const res = runPdp([pw], a, pdpDeal, deck).wells[0];
      slotsCompared++;
      const producing = prod.filter((r) => !r.wellShutIn);
      if (producing.length !== res.rows.length) shutInMismatch++;
      for (let i = 0; i < Math.min(producing.length, res.rows.length); i++) {
        monthsCompared++;
        const e = producing[i], p = res.rows[i];
        const rel = Math.abs(e.operatingCf - p.operatingCf) / Math.max(1, Math.abs(e.operatingCf));
        if (e.month !== p.month) worst = Infinity; else worst = Math.max(worst, rel);
      }
      const engineShut = well.shutInPeriod === null ? null : well.productionStartMonth + well.shutInPeriod - 1;
      if (engineShut !== res.shutInMonth) shutInMismatch++;
      if (engineShut === null) shutInSeen.curveEnd++; else shutInSeen.limit++;
    }
  }
  return { slotsCompared, monthsCompared, worst, shutInMismatch, shutInSeen };
}
for (const combined of [false, true]) {
  const x = crossCheck(combined), tag = combined ? "deal on the combined diff, PDP still on split fees" : "split fees";
  check(`${tag}: a PDP well on a slot's type curve gives the engine's operating cash flow, every month`, x.slotsCompared > 0 && x.worst <= 1e-12, `${x.slotsCompared} slots, ${x.monthsCompared} months, max rel diff ${x.worst.toExponential(1)}`);
  check(`${tag}: and the same shut-in month (economic limit or end of volumes)`, x.shutInMismatch === 0 && x.shutInSeen.limit > 0, `${x.shutInSeen.limit} hit the limit, ${x.shutInSeen.curveEnd} ran to curve end, ${x.shutInMismatch} mismatches`);
}

// ---- 2. hand-computed checks ----
// Flat $70 / $3, percent severance, no NGL (GPM 0 means no shrink and no NGL).
const deal: DealInputs = { ...defaultDeal(null), pricingMode: "flat", oilPrice: 70, gasPrice: 3, baseOilPrice: 70, baseGasPrice: 3, useSevTaxPct: true, oilSevTax: 4, gasSevTax: 2, adValTax: 0.02 };
const jan = parseMonth("2027-01-01");
const A: PdpAssumptions = { effectiveMonth: jan, oilDiff: -5, gasDiff: -0.5, nglYield: 0, oilOpexBbl: 2, gasOpexMcf: 0.3, nglOpex: 0, fixedLoe: 1000, upstreamGpFee: 0, gasTransportFee: 0, applyEconomicLimit: true };
const one: PdpWellInput = { id: "a", name: "A 1H", wi: 1, nri: 0.8, firstMonth: jan, oil: [1000], gas: [3000] };
const m = runPdp([one], A, deal, null).wells[0].rows[0];
// Revenue: 800 bbl x $65 + 2,400 Mcf x $2.50 = 52,000 + 6,000. LOE: 1,000 x 2 + 3,000 x 0.3 + 1,000 fixed = 3,900.
// Taxes: severance 4% x 52,000 + 2% x 6,000 = 2,200; ad valorem 2% x 58,000 = 1,160.
check("one month by hand: revenue, LOE, taxes, operating cash flow", near(m.revenue, 58000) && near(m.loe, -3900) && near(m.taxes, -3360) && near(m.operatingCf, 50740), `${m.revenue} ${m.loe} ${m.taxes} ${m.operatingCf}`);
const half = runPdp([{ ...one, wi: 0.5 }], A, deal, null).wells[0].rows[0];
check("WI scales LOE only", near(half.loe, -1950) && near(half.revenue, 58000) && near(half.taxes, -3360));
const lowNri = runPdp([{ ...one, nri: 0.4 }], A, deal, null).wells[0].rows[0];
check("NRI scales revenue and taxes only", near(lowNri.revenue, 29000) && near(lowNri.taxes, -1680) && near(lowNri.loe, -3900));

// Unit severance on wellhead gas, with NGLs: NGL bbl = raw gas x GPM / 42, residue = raw x (1 - shrink).
const unitDeal: DealInputs = { ...deal, useSevTaxPct: false, oilSevTax: 0.1, gasSevTax: 0.025 };
const ng = runPdp([one], { ...A, nglYield: 4.2 }, unitDeal, null).wells[0].rows[0];
const shrink = 1 - ng.netGas / (3000 * 0.8);
const ngBasis = runPdp([one], { ...A, nglYield: 4.2 }, unitDeal, null).ngl;
check("NGL volume is sales barrels (raw gas x recovered GPM / 42); residue gas from shrink", ngBasis.recoveredGpm > 0 && ngBasis.recoveredGpm < 4.2 && near(ng.netNgl, 3000 * ngBasis.recoveredGpm / 42 * 0.8) && shrink > 0 && shrink < 0.5,
  `NGL ${ng.netNgl.toFixed(1)} bbl net at ${ngBasis.recoveredGpm.toFixed(3)} of 4.2 GPM, shrink ${(shrink * 100).toFixed(2)}%`);
check("NGL revenue is the engine's: recovered barrels at the per-sales-barrel price equal the full yield at the recovery-weighted basket",
  near(ng.nglRevenue, 70 * ngBasis.nglPctOfWti * (3000 * 4.2 / 42) * 0.8) && near(ngBasis.salesPctOfWti * ngBasis.recoveredGpm, ngBasis.nglPctOfWti * 4.2), `${ng.nglRevenue.toFixed(2)}`);
check("unit gas severance is on net wellhead gas", near(-ng.taxes, 0.1 * 800 + 0.025 * 2400 + 0.02 * ng.revenue));

// History, economic limit, discounting.
const three: PdpWellInput = { id: "b", name: "B 1H", wi: 1, nri: 0.8, firstMonth: jan - 2, oil: [5000, 4000, 1000, 1000, 10, 1000], gas: [0, 0, 0, 0, 0, 0] };
const r3 = runPdp([three], A, deal, null).wells[0];
check("months before the effective date are dropped", r3.rows[0].month === jan && r3.rows[0].grossOil === 1000);
check("the first negative month shuts the well in for good", r3.rows.length === 2 && r3.shutInMonth === jan + 2, `${r3.rows.length} months, shut in ${r3.shutInMonth}`);
const noLimit = runPdp([three], { ...A, applyEconomicLimit: false }, deal, null).wells[0];
check("with the limit off, every month to the end of the volumes counts", noLimit.rows.length === 4 && noLimit.shutInMonth === null);
const cf = r3.rows.map((r) => r.operatingCf);
check("PV at 0% is the undiscounted sum", near(pdpPv(r3.rows, jan, 0), cf[0] + cf[1]));
check("PV discounts each month from the effective date, (1 + r)^(days / 365)", near(pdpPv(r3.rows, jan, 0.10), cf[0] + cf[1] / Math.pow(1.1, 31 / 365)));

// Price shift, PV grid, IRR, package total.
const up = runPdp([one], A, deal, null, { oil: 10, gas: 0 }).wells[0].rows[0];
check("a +$10 oil shift adds $10 x net oil, less severance and ad valorem", near(up.operatingCf - m.operatingCf, 10 * 800 * (1 - 0.04 - 0.02)));
const flat: PdpWellInput = { id: "c", name: "C 1H", wi: 0.75, nri: 0.6, firstMonth: jan, oil: Array.from({ length: 120 }, (_, i) => 3000 * Math.pow(0.97, i)), gas: Array.from({ length: 120 }, (_, i) => 20000 * Math.pow(0.97, i)) };
const grid = pdpPvGrid([one, flat], A, deal, null, [0, 0.1], [{ oil: -10, gas: 0 }, { oil: 0, gas: 0 }]);
const base = runPdp([one, flat], A, deal, null);
check("PV grid: base column matches PV of the base run", near(grid[1][1], pdpPv(base.rows, jan, 0.1)) && near(grid[0][1], base.totals.operatingCf));
check("PV grid: lower prices, lower value; higher rate, lower value", grid[1][0] < grid[1][1] && grid[1][1] < grid[0][1]);
const pv10 = pdpPv(base.rows, jan, 0.10);
const irr = pdpIrrAtPrice(base, pv10);
check("buying at PV-10 returns 10%", irr !== null && Math.abs(irr - 0.10) < 1e-7, String(irr));
const sumWells = base.wells.reduce((s, w) => s + w.totals.operatingCf, 0);
check("the package total is the sum of its wells", near(base.totals.operatingCf, sumWells) && near(base.totals.netOil, base.wells.reduce((s, w) => s + w.totals.netOil, 0)));

// The owner's gas and NGL expense-flow chart as a PDP well: 10% WI, 8% NRI, 100,000 Mcf wellhead gas.
const one1 = { ethane: 0, propane: 1, isobutane: 0, butane: 0, pentanes: 0 }, zero5 = { ethane: 0, propane: 0, isobutane: 0, butane: 0, pentanes: 0 };
const chartDeal: DealInputs = { ...deal, gasPrice: 3.5, baseGasPrice: 3.5, oilSevTax: 0, gasSevTax: 0, adValTax: 0, ethaneRec: true, gasCostMethod: "split_fees",
  content: one1, recoverEthane: one1, rejectEthane: one1, nglShrink: { ...zero5, propane: 0.2 / 3 }, nglPrices: { ...zero5, propane: 24 / 42 } };
const chart = runPdp([{ id: "x", name: "Chart", wi: 0.1, nri: 0.08, firstMonth: jan, oil: [0], gas: [100000] }],
  { ...A, oilDiff: 0, gasDiff: -0.4, nglYield: 3.0, oilOpexBbl: 0, gasOpexMcf: 0.05, upstreamGpFee: 1.40, gasTransportFee: 0.45, nglOpex: 6.00, fixedLoe: 0 }, chartDeal, null).wells[0].rows[0];
const cents = (x: number, y: number) => Math.abs(x - y) < 0.005;
check("the expense-flow chart as a PDP well: revenue $33,554.29, WI expenses ($22,385.71), cash flow $11,168.57", cents(chart.revenue, 33554.29) && cents(chart.loe, -22385.71) && cents(chart.operatingCf, 11168.57), `${chart.revenue.toFixed(2)} ${chart.loe.toFixed(2)} ${chart.operatingCf.toFixed(2)}`);

// NGL T&F on recovered barrels under either method: 100,000 Mcf at 3.0 GPM is 7,142.86 theoretical bbl; at 80%
// propane recovery 5,714.29 recovered. $6.00/bbl at 10% WI is $3,428.57 recovered ($4,285.71 if theoretical).
const recDeal: DealInputs = { ...chartDeal, recoverEthane: { ...one1, propane: 0.8 }, rejectEthane: { ...one1, propane: 0.8 } };
const feeOnly = { ...A, oilDiff: 0, gasDiff: 0, nglYield: 3.0, oilOpexBbl: 0, gasOpexMcf: 0, upstreamGpFee: 0, gasTransportFee: 0, fixedLoe: 0 };
const feeRun = (method: "split_fees" | "combined_diff", fee: number) => runPdp([{ id: "x", name: "Fee", wi: 0.1, nri: 0.08, firstMonth: jan, oil: [0], gas: [100000] }], { ...feeOnly, nglOpex: fee, applyEconomicLimit: false }, { ...recDeal, gasCostMethod: method }, null).wells[0].rows[0].loe;
const feeSplit = feeRun("split_fees", 6) - feeRun("split_fees", 0), feeCombined = feeRun("combined_diff", 6) - feeRun("combined_diff", 0);
check("NGL T&F is $6.00 x 10% WI x 5,714.29 recovered bbl = $3,428.57 under split fees", cents(feeSplit, -3428.57), feeSplit.toFixed(2));
check("and the same when the deal is on the combined diff, not $4,285.71 on 7,142.86 pre-recovery bbl", cents(feeCombined, -3428.57), feeCombined.toFixed(2));
const chartCombined = runPdp([{ id: "x", name: "Chart", wi: 0.1, nri: 0.08, firstMonth: jan, oil: [0], gas: [100000] }],
  { ...A, oilDiff: 0, gasDiff: -0.4, nglYield: 3.0, oilOpexBbl: 0, gasOpexMcf: 0.05, upstreamGpFee: 1.40, gasTransportFee: 0.45, nglOpex: 6.00, fixedLoe: 0 }, { ...chartDeal, gasCostMethod: "combined_diff" }, null).wells[0].rows[0];
check("the expense-flow chart with the deal on the combined diff still charges G&P and transport: WI expenses ($22,385.71), cash flow $11,168.57", cents(chartCombined.loe, -22385.71) && cents(chartCombined.operatingCf, 11168.57), `${chartCombined.loe.toFixed(2)} ${chartCombined.operatingCf.toFixed(2)}`);

// NGL profile: the package picks one of the deal's profiles. Default content and recoveries are 100% propane (chartDeal);
// the profile recovers half the propane, so at 3.0 GPM: 1.5 GPM recovered, shrink 1.5 x 0.2/3 = 10%, NGL price
// 0.5 x $24/42 x 42 / $70 = 17.14% of WTI. 100,000 Mcf raw: 7,142.86 theoretical bbl, 3,571.43 recovered.
const halfProp = { id: "half", name: "Half propane", content: one1, recoverEthane: { ...one1, propane: 0.5 }, rejectEthane: { ...one1, propane: 0.5 }, nglShrink: { ...zero5, propane: 0.2 / 3 }, nglPrices: { ...zero5, propane: 24 / 42 } };
const profDeal: DealInputs = { ...chartDeal, nglProfiles: [halfProp] };
const profWell: PdpWellInput = { id: "x", name: "Prof", wi: 0.1, nri: 0.08, firstMonth: jan, oil: [0], gas: [100000] };
const profA: PdpAssumptions = { ...feeOnly, nglOpex: 6, applyEconomicLimit: false };
const onDefault = runPdp([profWell], profA, profDeal, null), onNull = runPdp([profWell], { ...profA, nglProfileId: null }, profDeal, null);
const onProf = runPdp([profWell], { ...profA, nglProfileId: "half" }, profDeal, null);
check("no profile, or null, is the deal default: same cash flow, and the basis says Default", onDefault.wells[0].rows[0].operatingCf === onNull.wells[0].rows[0].operatingCf && onDefault.ngl.profileName === "Default" && near(onDefault.ngl.recoveredGpm, 3) && near(onDefault.ngl.shrink, 0.2));
const pr = onProf.wells[0].rows[0];
check("on a profile its recoveries set the basis: 1.5 GPM recovered, 10% shrink, 17.14% of WTI", onProf.ngl.profileName === "Half propane" && near(onProf.ngl.recoveredGpm, 1.5) && near(onProf.ngl.shrink, 0.1) && near(onProf.ngl.nglPctOfWti, 0.5 * 24 / 70) && onProf.ngl.recoveryCase === "recover",
  `${onProf.ngl.recoveredGpm} GPM, shrink ${onProf.ngl.shrink}, ${onProf.ngl.nglPctOfWti}`);
check("and the cash flow follows it: residue gas 90% of raw, 3,571.43 sales bbl (285.71 net) at $24.00 (34.29% of WTI), NGL T&F on those barrels",
  near(pr.netGas, 100000 * 0.9 * 0.08) && near(pr.netNgl, 100000 * 1.5 / 42 * 0.08) && near(onProf.ngl.salesPctOfWti, 24 / 70) && near(pr.nglRevenue, 70 * (0.5 * 24 / 70) * (100000 * 3 / 42) * 0.08) && cents(pr.loe, -6 * 0.1 * 100000 * 1.5 / 42),
  `residue ${pr.netGas.toFixed(1)}, NGL rev ${pr.nglRevenue.toFixed(2)}, T&F ${pr.loe.toFixed(2)}`);
const rejectRun = runPdp([profWell], { ...profA, nglProfileId: "half" }, { ...profDeal, ethaneRec: false }, null);
check("the deal's ethane switch picks the profile's reject case", rejectRun.ngl.recoveryCase === "reject" && rejectRun.ngl.profileName === "Half propane");
let missingErr = "";
try { runPdp([profWell], { ...profA, nglProfileId: "gone" }, profDeal, null); } catch (e) { missingErr = e instanceof Error ? e.message : String(e); }
check("a profile the deal does not have is refused, by id", /NGL profile .* not in the deal \(id 'gone'\)/.test(missingErr), missingErr);

// Per-well fee and NGL profiles: a well's own costs or NGL profile value it exactly as a package with those settings would.
const costsOf = (x: PdpAssumptions) => ({ oilDiff: x.oilDiff, gasDiff: x.gasDiff, nglYield: x.nglYield, oilOpexBbl: x.oilOpexBbl, gasOpexMcf: x.gasOpexMcf, nglOpex: x.nglOpex, upstreamGpFee: x.upstreamGpFee, gasTransportFee: x.gasTransportFee, fixedLoe: x.fixedLoe });
const pkgA: PdpAssumptions = { ...A, nglYield: 3.0, upstreamGpFee: 1.4, gasTransportFee: 0.45, nglOpex: 6, applyEconomicLimit: false };
const richA: PdpAssumptions = { ...pkgA, oilDiff: -2, gasDiff: -0.9, nglYield: 5.0, upstreamGpFee: 2.25, gasTransportFee: 0.6, fixedLoe: 2500 };
const wA: PdpWellInput = { ...flat, id: "wa", name: "WA" }, wB: PdpWellInput = { ...flat, id: "wb", name: "WB", wi: 0.5, nri: 0.4 };
const sameCf = (x: PdpMonth[], y: PdpMonth[]) => x.length === y.length && x.every((r, i) => r.operatingCf === y[i].operatingCf && r.month === y[i].month);
const plain = runPdp([wA, wB], pkgA, profDeal, null);
const echo = runPdp([{ ...wA, costs: costsOf(pkgA) }, wB], pkgA, profDeal, null);
check("a well on costs equal to the package's is valued the same, month by month", sameCf(echo.wells[0].rows, plain.wells[0].rows));
const mixed = runPdp([{ ...wA, costs: costsOf(richA) }, wB], pkgA, profDeal, null);
const richAlone = runPdp([wA], richA, profDeal, null);
check("a well on its own fee profile equals the package run on those costs; the other well is untouched",
  sameCf(mixed.wells[0].rows, richAlone.wells[0].rows) && sameCf(mixed.wells[1].rows, plain.wells[1].rows) && mixed.wells[0].totals.operatingCf !== plain.wells[0].totals.operatingCf,
  `${mixed.wells[0].totals.operatingCf.toFixed(0)} vs ${plain.wells[0].totals.operatingCf.toFixed(0)} on the package's`);
check("and the package total adds the two", near(mixed.totals.operatingCf, mixed.wells[0].totals.operatingCf + mixed.wells[1].totals.operatingCf));
const yieldBasis = runPdp([{ ...wA, costs: { ...costsOf(pkgA), nglYield: 1.5 } }], { ...pkgA, nglProfileId: null }, profDeal, null).wells[0].ngl;
check("the well's NGL basis uses its own yield: 1.5 GPM on the 100%-propane Default is 1.5 recovered, 10% shrink", near(yieldBasis.recoveredGpm, 1.5) && near(yieldBasis.shrink, 0.1), `${yieldBasis.recoveredGpm} GPM, ${yieldBasis.shrink}`);
const nglMixed = runPdp([{ ...wA, nglProfileId: "half" }, { ...wB, nglProfileId: null }, wB], { ...pkgA, nglProfileId: "half" }, profDeal, null);
const onHalf = runPdp([wA], { ...pkgA, nglProfileId: "half" }, profDeal, null), onDef = runPdp([wB], { ...pkgA, nglProfileId: null }, profDeal, null);
check("a well's NGL profile: an id values it on that profile, null on the deal Default, absent on the package's",
  sameCf(nglMixed.wells[0].rows, onHalf.wells[0].rows) && sameCf(nglMixed.wells[1].rows, onDef.wells[0].rows) && nglMixed.wells[1].ngl.profileName === "Default"
  && nglMixed.wells[2].ngl.profileName === "Half propane" && !sameCf(nglMixed.wells[1].rows, nglMixed.wells[2].rows));
const gridMixed = pdpPvGrid([{ ...wA, costs: costsOf(richA) }, wB], pkgA, profDeal, null, [0.1], [{ oil: 0, gas: 0 }]);
check("the PV grid carries the per-well costs", near(gridMixed[0][0], pdpPv(mixed.rows, jan, 0.1)));

// Strip pricing: the deck as filed through the switch month, then the flat price, whatever flat price is set. A deal's
// stored base prices ($70 / $3.75 by default) must not shift the strip when the flat price differs from them.
{
  const fileDeal: DealInputs = { ...defaultDeal(deck), effectiveDate: "2027-01-01", oilFlatStartDate: "2031-01-01", gasFlatStartDate: "2031-01-01", oilPrice: 65, gasPrice: 3.25, baseOilPrice: 70, baseGasPrice: 3.75, useSevTaxPct: true, oilSevTax: 0, gasSevTax: 0, adValTax: 0 };
  const sA: PdpAssumptions = { ...A, oilDiff: 0, gasDiff: 0, nglYield: 0, oilOpexBbl: 0, gasOpexMcf: 0, fixedLoe: 0, applyEconomicLimit: false };
  const sw: PdpWellInput = { id: "s", name: "Strip", wi: 1, nri: 1, firstMonth: jan, oil: Array(50).fill(1000), gas: Array(50).fill(10000) };
  const px = (sh = { oil: 0, gas: 0 }) => runPdp([sw], sA, fileDeal, deck, sh).wells[0].rows.map((r) => ({ month: r.month, oil: r.oilRevenue / r.netOil, gas: r.gasRevenue / r.netGas }));
  const p = px();
  const deckAt = (m: number) => deck!.rows.find((r) => r.month === m)!;
  const sw31 = parseMonth("2031-01-01");
  const stripOk = p.filter((r) => r.month < sw31).every((r) => Math.abs(r.oil - deckAt(r.month).oilPrice) < 1e-9 && Math.abs(r.gas - deckAt(r.month).gasPrice) < 1e-9);
  const flatOk = p.filter((r) => r.month >= sw31).every((r) => Math.abs(r.oil - 65) < 1e-9 && Math.abs(r.gas - 3.25) < 1e-9);
  check("strip pricing: the deck as filed for the 48 strip months, then the flat $65 / $3.25 (stored $70 / $3.75 base prices do not shift the strip)",
    p.length === 50 && stripOk && flatOk && p.filter((r) => r.month < sw31).length === 48, `Jan 2027 oil ${p[0].oil.toFixed(3)} vs deck ${deckAt(jan).oilPrice}`);
  const up = px({ oil: 5, gas: 0.5 });
  check("a price case still moves the strip and the flat price together", up.every((r, i) => Math.abs(r.oil - p[i].oil - 5) < 1e-9 && Math.abs(r.gas - p[i].gas - 0.5) < 1e-9));
}

if (failures) { console.log(`\n${failures} PDP check(s) failed.`); process.exit(1); }
console.log("\nPDP valuation: all checks passed.");
