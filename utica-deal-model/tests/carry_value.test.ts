/**
 * Carry value per net acre (engine/carryValue.ts), checked against full engine
 * runs rather than trusted:
 *  - WI given up: the carried party's cash flow at carry c is c x the deal's
 *    operating profit with no carry. A real run at 20% must lose exactly that.
 *  - Cost carry: the D&C we carry at c is c x the D&C at 100%; a real run at
 *    20% must carry exactly that.
 *  - Discounting matches Excel XNPV (days / 365 from the effective date), the
 *    convention of the owner's Pinon Sundown workbook.
 */
import { loadJson, toDealInputs, toSlotInputs, type Frame } from "./harness";
import { deck, lib } from "./adapters";
import { runDeal, runDealMetrics, computeBases, carryValueBasis, xnpv, carryValuePerAcre, carryForValue, carryValueRates, buildCarryEntrySpecs, runTwoWaySensitivity } from "../engine/index";
import { applySensitivityValue } from "../engine/sensitivities";
import type { SlotInput } from "../engine/index";

const data = { typeCurves: lib, priceDeck: deck };
let failures = 0;
const check = (n: string, ok: boolean, d = "") => { console.log(`  ${ok ? "PASS" : "FAIL"}  ${n}${d ? "  (" + d + ")" : ""}`); if (!ok) failures++; };
const near = (a: number, b: number, tol = 1e-7) => Math.abs(a - b) <= tol * Math.max(1, Math.abs(b));
const usd = (v: number) => "$" + Math.round(v).toLocaleString("en-US");
console.log("\nCarry value per net acre");

const L0 = loadJson("C11", "L00_inputs.json");
const deal = toDealInputs(L0.run_deal_inputs_after_app_preprocessing);
// No Dale back-in, so the carried share is the only thing a carry changes.
const slots: SlotInput[] = toSlotInputs(L0.model_slot_df_after_app_preprocessing as Frame).map((s) => ({ ...s, dalePromote: false, daleFirstWellCarry: false, carryEnabled: false, carryWiReversionPct: 0, carryType: "cost", sellerNetAcres: 0 }));
const c = { slots, inputs: deal };
const netAcres = slots.reduce((s, x) => s + x.netAcres, 0);

// ---- XNPV convention ----
const m0 = 2026 * 12 + 10;   // Nov 2026
check("XNPV: $1,000 one year after the effective date at 10% is $909.09 (365 days)", near(xnpv(0.1, [m0 + 12], [1000], m0), 1000 / 1.1), xnpv(0.1, [m0 + 12], [1000], m0).toFixed(2));
check("XNPV: a leap year counts 366 days, as Excel does", near(xnpv(0.1, [2027 * 12 + 10 + 12], [1000], 2027 * 12 + 10), 1000 / Math.pow(1.1, 366 / 365)));
check("undiscounted is the plain sum", xnpv(null, [m0, m0 + 1], [10, 20], m0) === 30);
check("rates run from the start in seven steps", carryValueRates(5, 2.5).join() === "0.05,0.075,0.1,0.125,0.15,0.175,0.2", carryValueRates(5, 2.5).join());

// ---- WI given up ----
const bW = computeBases(slots, deal, { carrySensType: "wi_given_up" });
const W = carryValueBasis(c, bW, data);
const at = (k: number, b: typeof bW) => { const x = applySensitivityValue(c, "carry", k, b); return runDeal(x.slots, x.inputs, data); };
const noCarry = runDeal(slots, deal, data), wi20 = at(0.2, bW);
const lost = noCarry.deal.rows.map((m, i) => m.slotOperatingProfit - wi20.deal.rows[i].slotOperatingProfit);
check("WI given up: the 100% stream is the no-carry deal's operating profit", W.type === "wi_given_up" && W.unit.every((u, i) => u === noCarry.deal.rows[i].slotOperatingProfit) && W.netAcres === netAcres);
check("a real 20% WI-given-up run loses exactly 20% of that, month by month", lost.every((x, i) => near(x, 0.2 * W.unit[i], 1e-9)), `${usd(lost.reduce((a, b) => a + b, 0))} lost`);
check("so PV(20%) from the shortcut equals the PV of what the real run loses", near(0.2 * carryValuePerAcre(W, 0.1) * netAcres, xnpv(0.1, W.months, lost, W.effectiveMonth)), usd(0.2 * carryValuePerAcre(W, 0.1)) + "/ac at PV10");

// ---- Cost carry ----
const bC = computeBases(slots, deal, { carrySensType: "cost", carrySensSellerMultiple: 1 });
const C = carryValueBasis(c, bC, data);
const cost20 = at(0.2, bC);
check("cost carry: the 100% stream is the seller-carry D&C we pay, positive", C.type === "cost" && C.unit.some((u) => u > 0) && C.unit.every((u) => u >= 0));
check("a real 20% cost-carry run carries exactly 20% of that D&C, month by month", cost20.deal.rows.every((m, i) => near(-m.slotSellerCarryCapex, 0.2 * C.unit[i], 1e-9)), usd(-cost20.deal.rows.reduce((s, m) => s + m.slotSellerCarryCapex, 0)) + " carried");
// Seller keeps 1.00x our acres, so at 100% the seller's D&C equals our own base D&C.
check("with the seller keeping as many acres as ours, 100% carried D&C equals our own D&C", near(C.unit.reduce((a, b) => a + b, 0), -noCarry.deal.rows.reduce((s, m) => s + m.slotBaseCapex, 0)));

// ---- ordering and the inverse ----
const r = carryValueRates(5, 2.5);
const vals = r.map((x) => carryValuePerAcre(W, x));
check("value falls as the discount rate rises; undiscounted is the highest", carryValuePerAcre(W, null) > vals[0] && vals.every((v, i) => i === 0 || v < vals[i - 1]), [carryValuePerAcre(W, null), ...vals].map(usd).join(" "));
const eq = carryForValue(W, 0.1, 5000)!;
check("the carry worth $5,000/acre at PV10 is worth exactly $5,000/acre at PV10", near(eq * carryValuePerAcre(W, 0.1), 5000), `${(eq * 100).toFixed(2)}%`);
check("a carry with no value has no equivalent", carryForValue({ ...W, unit: W.unit.map(() => 0) }, 0.1, 5000) === null);

// ---- each slot's own carry type (the app's default structure) ----
// Like the owner's deal: slot 1 a cost carry with seller acres entered, slot 2 WI given up, slot 3 carry off (typed WI
// given up, so carrying it by mistake would show).
const mixed: SlotInput[] = slots.map((s, i) => i === 0 ? { ...s, carryEnabled: true, carryType: "cost", carryWiReversionPct: 30, sellerNetAcres: 40 }
  : i === 1 ? { ...s, carryEnabled: true, carryType: "wi_given_up", carryWiReversionPct: 30 } : { ...s, carryType: "wi_given_up" });
const bO = computeBases(mixed, deal, { carrySensType: "own", carrySensSellerMultiple: 1 });
const ownSpec = buildCarryEntrySpecs(bO)[0];
const ownGrid = runTwoWaySensitivity({ slots: mixed, inputs: deal }, ownSpec, bO, data);
const k30 = ownSpec.yValues.findIndex((y) => Math.abs((y as number) - 0.3) < 1e-9), dMid = Math.floor(ownSpec.xValues.length / 2);
const runModel = runDealMetrics(mixed, { ...deal, useBidOverride: true, bidOverride: 1 }, data);
check("own type: the carry table at 30% gives Run Model's IRR for the same deal at $1/acre (slot 3, carry off, not carried)",
  k30 >= 0 && ownGrid.irr[k30][dMid] !== null && near(ownGrid.irr[k30][dMid]!, runModel.irr!, 1e-12), `${(ownGrid.irr[k30][dMid]! * 100).toFixed(2)}% vs ${(runModel.irr! * 100).toFixed(2)}%`);
const forced = { ...bW, carrySensSetup: { type: "wi_given_up" as const, sellerMultiple: 1 } };
const wiAll = runTwoWaySensitivity({ slots: mixed, inputs: deal }, buildCarryEntrySpecs(forced)[0], forced, data);
check("one structure for every slot gives a different IRR on that deal (why the tables disagreed)", Math.abs(wiAll.irr[k30][dMid]! - runModel.irr!) > 1e-3, `${(wiAll.irr[k30][dMid]! * 100).toFixed(2)}% with WI given up on every slot`);
const O = carryValueBasis({ slots: mixed, inputs: deal }, bO, data);
const ownAt20 = applySensitivityValue({ slots: mixed, inputs: deal }, "carry", 0.2, bO), ownRun20 = runDeal(ownAt20.slots, ownAt20.inputs, data);
const offRun = runDeal(mixed.map((s) => ({ ...s, carryEnabled: false, carryWiReversionPct: 0 })), deal, data);
// What a real 20% run costs us: the cost slot's carried D&C plus the operating profit the WI slot gives up.
const real20 = ownRun20.deal.rows.map((m, i) => -m.slotSellerCarryCapex + (offRun.deal.rows[i].slotOperatingProfit - m.slotOperatingProfit));
check("own type: the 100% stream, times 20%, is what a real 20% run costs us, month by month", O.type === "own" && ownRun20.deal.rows.length === O.months.length && real20.every((x, i) => near(x, 0.2 * O.unit[i], 1e-9)), usd(real20.reduce((a, b) => a + b, 0)) + " over the life");
const onlyCost = carryValueBasis({ slots: [mixed[0]], inputs: deal }, computeBases([mixed[0]], deal, { carrySensType: "cost", carrySensSellerMultiple: 1 }), data);
const onlyWi = carryValueBasis({ slots: [mixed[1]], inputs: deal }, computeBases([mixed[1]], deal, { carrySensType: "wi_given_up" }), data);
const sumOf = (b: typeof O) => b.unit.reduce((a, x) => a + x, 0);
check("and it is the cost slot's carried D&C plus the WI slot's operating profit; the carry-off slot adds nothing", near(sumOf(O), sumOf(onlyCost) + sumOf(onlyWi), 1e-9), `${usd(sumOf(onlyCost))} + ${usd(sumOf(onlyWi))}`);
const freshOwn = computeBases(slots, deal, { carrySensType: "own", carrySensSellerMultiple: 1 }), freshCost = computeBases(slots, deal, { carrySensType: "cost", carrySensSellerMultiple: 1 });
const gOwn = runTwoWaySensitivity({ slots, inputs: deal }, buildCarryEntrySpecs(freshOwn)[0], freshOwn, data), gCost = runTwoWaySensitivity({ slots, inputs: deal }, buildCarryEntrySpecs(freshCost)[0], freshCost, data);
check("with no slot carried (a new deal), own type carries every slot at its type: here all cost, the same table as Cost carry, not flat",
  gOwn.irr.every((r, i) => r.every((v, j) => v === gCost.irr[i][j])) && new Set(gOwn.irr.map((r) => r[dMid])).size === gOwn.irr.length, gOwn.irr.map((r) => ((r[dMid] ?? 0) * 100).toFixed(1)).join(" "));

if (failures) { console.error(`\n${failures} check(s) failed`); process.exit(1); }
console.log("  carry value: all checks passed");
