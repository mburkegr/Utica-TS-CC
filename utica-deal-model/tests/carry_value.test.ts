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
import { runDeal, computeBases, carryValueBasis, xnpv, carryValuePerAcre, carryForValue, carryValueRates } from "../engine/index";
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

if (failures) { console.error(`\n${failures} check(s) failed`); process.exit(1); }
console.log("  carry value: all checks passed");
