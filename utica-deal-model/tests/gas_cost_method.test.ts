/**
 * Gas and NGL cost method (owner-approved 2026-12-14). "split_fees" follows the
 * owner's "Gas & NGL production and expense flow" chart: the gas diff is basis
 * to Henry Hub and hits price only; upstream G&P and gas LOE are charged on WI
 * wellhead (pre-shrink) gas, gas transportation on WI residue gas, NGL T&F on
 * WI recovered NGL barrels. "combined_diff", or no method at all, is the
 * original reconciled method; the reconciliation suite runs on it unchanged.
 *
 * The chart's own example is run through the whole deal model and must give
 * its figures to the cent: 10% WI, 20% royalty (8% NRI), 100,000 Mcf of gross
 * wellhead gas, 20% shrink, 3.0 GPM recovered, $3.50 HH less $0.40 basis,
 * $24.00/bbl NGL. Revenue $33,554.29, WI expenses ($22,385.71), operating
 * cash flow $11,168.57.
 */
import { runDeal, type DealInputs, type SlotInput, type TypeCurveLibrary } from "../engine/index";
import { prepareGlobalAssumptions, prepareSlotInputs } from "../engine/prepare";
import { calcNglFactors } from "../engine/ngl";
import { runSingleWell } from "../engine/well";
import { defaultDeal, defaultSlot } from "../ui/state/defaults";

let failures = 0;
const check = (n: string, ok: boolean, d = "") => { console.log(`  ${ok ? "PASS" : "FAIL"}  ${n}${d ? "  (" + d + ")" : ""}`); if (!ok) failures++; };
const cents = (a: number, b: number) => Math.abs(a - b) < 0.005;
console.log("\nGas and NGL cost method");

// One month of 100,000 Mcf gross wellhead gas, no oil.
const lib: TypeCurveLibrary = new Map([["pdf", { name: "pdf", rawName: "PDF example", baseLateral: 10000, months: [1], oil: [0], gas: [100000] }]]);
// Propane only, fully recovered: 3.0 GPM recovered; shrink 3.0 x (0.2 / 3) = 20%; NGL $/bbl = $70 WTI x (p x 42 / 70) = $24.
const one = { ethane: 0, propane: 1, isobutane: 0, butane: 0, pentanes: 0 };
const zero = { ethane: 0, propane: 0, isobutane: 0, butane: 0, pentanes: 0 };
const deal: DealInputs = { ...defaultDeal(null), effectiveDate: "2027-01-01", pricingMode: "flat", oilPrice: 70, gasPrice: 3.5, baseOilPrice: 70, baseGasPrice: 3.5,
  useSevTaxPct: true, oilSevTax: 0, gasSevTax: 0, adValTax: 0, ethaneRec: true,
  content: one, recoverEthane: one, rejectEthane: one, nglShrink: { ...zero, propane: 0.2 / 3 }, nglPrices: { ...zero, propane: 24 / 42 }, gasCostMethod: "split_fees" };
const slot: SlotInput = { ...defaultSlot(1, "2027-01-01"), tcName: "pdf", grossWells: 1, netAcres: 64, unitAcres: 640, pctUnitized: 1, drillingSpudMonth: "2027-01-01", flowbackDelay: 0,
  netRevenueInterest: 0.8, lateralLength: 10000, dcCosts: 0, tcRisk: 1, bidPerAcre: 1, oilDiff: 0, gasDiff: -0.4, nglYield: 3.0,
  oilOpexBbl: 0, fixedLoe: 0, gasOpexMcf: 0.05, upstreamGpFee: 1.40, gasTransportFee: 0.45, nglOpex: 6.00, carryEnabled: false, dalePromote: false };
const data = { typeCurves: lib, priceDeck: null };

const r = runDeal([slot], deal, data);
const m = r.deal.rows.find((x) => x.slotTotalRevenue !== 0)!;
check("the chart's WI residue gas and NRI volumes: 8,000 Mcf residue at 10% WI, 6,400 Mcf and 571.43 bbl NGL net", cents(m.slotNetGasProduction, 6400) && Math.abs(m.slotNetNglProduction - 571.4286) < 1e-3, `${m.slotNetGasProduction} Mcf, ${m.slotNetNglProduction.toFixed(4)} bbl`);
check("revenue $33,554.29 (gas $19,840.00 at $3.10, NGL $13,714.29 at $24.00)", cents(m.slotTotalRevenue, 33554.29) && cents(m.slotGasRevenue, 19840) && cents(m.slotNglRevenue, 13714.29), m.slotTotalRevenue.toFixed(2));
check("WI expenses ($22,385.71): G&P $14,000 + gas LOE $500 + transport $3,600 + NGL T&F $4,285.71", cents(m.slotLoe, -22385.71), m.slotLoe.toFixed(2));
check("pre-tax operating cash flow $11,168.57", cents(m.slotOperatingProfit, 11168.57), m.slotOperatingProfit.toFixed(2));

// Each fee on its own volume basis, at the 8/8ths well level.
const well = (patch: Partial<SlotInput>, d: DealInputs = deal) => {
  const p = prepareSlotInputs([{ ...slot, gasOpexMcf: 0, upstreamGpFee: 0, gasTransportFee: 0, nglOpex: 0, ...patch }], d)[0];
  const g = prepareGlobalAssumptions(d);
  return runSingleWell(p, lib, g, calcNglFactors(p, g), null).rows.find((x) => x.period === 1)!;
};
check("upstream G&P is on wellhead (pre-shrink) gas", cents(well({ upstreamGpFee: 1 }).variableLoe, -100000));
check("gas LOE is on wellhead gas", cents(well({ gasOpexMcf: 1 }).variableLoe, -100000));
check("gas transportation is on residue (post-shrink) gas", cents(well({ gasTransportFee: 1 }).variableLoe, -80000));
check("NGL T&F is on recovered NGL barrels", cents(well({ nglOpex: 42 }).variableLoe, -300000));
const rejectHalf = { ...deal, ethaneRec: false, rejectEthane: { ...one, propane: 0.5 } };
check("recovered, not theoretical: at 50% recovery the T&F barrels halve", cents(well({ nglOpex: 4.2 }, rejectHalf).variableLoe, -15000));
check("the gas diff hits price only, not cost", cents(well({ gasDiff: -1 }).variableLoe, 0) && cents(well({ gasDiff: -1 }).localGasPrice, 2.5));

// The original method is untouched: residue gas opex, theoretical NGL opex, fees ignored.
const orig = { ...deal, gasCostMethod: undefined };
check("with no method set, gas opex is on residue gas (the original method)", cents(well({ gasOpexMcf: 1 }, orig).variableLoe, -80000));
{ const v = well({ nglOpex: 4.2 }, { ...rejectHalf, gasCostMethod: undefined }).variableLoe; check("and NGL opex on theoretical NGL barrels, whatever the recovery", cents(v, -30000), String(v)); }
check("and the two fee fields are not used", cents(well({ upstreamGpFee: 5, gasTransportFee: 5 }, orig).variableLoe, 0));
check("'combined_diff' is the same as no method", well({ gasOpexMcf: 1, nglOpex: 3, upstreamGpFee: 5 }, { ...deal, gasCostMethod: "combined_diff" }).variableLoe === well({ gasOpexMcf: 1, nglOpex: 3, upstreamGpFee: 5 }, orig).variableLoe);

if (failures) { console.log(`\n${failures} check(s) failed.`); process.exit(1); }
console.log("\nGas and NGL cost method: all checks passed.");
