/**
 * Two sensitivity changes (2026-12-02):
 *  - NRI vs. $/Acre Bid: lease NRI from base -5% to +5% in 1% steps, each
 *    column adding the same change to every slot's own NRI.
 *  - Carry vs. D&C on its own: the table can set its own carry structure, so it
 *    works on a deal with no carry. Before this, a new slot (cost carry, no
 *    seller acres) gave the same IRR at every carry level.
 * The reference behaviour (no setup: each slot's own carry type) is what the
 * Python fixtures check and is unchanged; reconcile_sensitivities covers it.
 */
import { loadJson, toDealInputs, toSlotInputs, type Frame } from "./harness";
import { deck, lib } from "./adapters";
import { computeBases, buildStandardSpecs, buildCarryEntrySpecs, runTwoWaySensitivity, runDealMetrics } from "../engine/index";
import { applySensitivityValue } from "../engine/sensitivities";
import type { SlotInput } from "../engine/index";

const data = { typeCurves: lib, priceDeck: deck };
let failures = 0;
const check = (n: string, ok: boolean, d = "") => { console.log(`  ${ok ? "PASS" : "FAIL"}  ${n}${d ? "  (" + d + ")" : ""}`); if (!ok) failures++; };
const pct = (v: number | null) => (v === null ? "-" : (v * 100).toFixed(1) + "%");
console.log("\nNRI sensitivity and standalone carry sensitivity");

const L0 = loadJson("C11", "L00_inputs.json");
const deal = toDealInputs(L0.run_deal_inputs_after_app_preprocessing);
const slots0 = toSlotInputs(L0.model_slot_df_after_app_preprocessing as Frame);
// Give the slots different NRIs so "keeps the differences" is a real test.
const slots: SlotInput[] = slots0.map((s, i) => ({ ...s, netRevenueInterest: [0.80, 0.84, 0.78][i % 3] }));

// ---- NRI ----
const b = computeBases(slots, deal, {});
const spec = buildStandardSpecs(b, deal, {}).find((s) => s.key === "nri_main")!;
const w = slots.reduce((a, s) => a + s.netAcres * s.netRevenueInterest, 0) / slots.reduce((a, s) => a + s.netAcres, 0);
check("NRI vs. $/Acre Bid exists, formatted like the others (bid rows, NRI columns, base marked)",
  !!spec && spec.title === "NRI vs. $/Acre Bid Sensitivity" && spec.yVariable === "bid" && spec.yValues.join() === b.bidValues.join() && spec.xVariable === "nri" && spec.xFormat === "percent1" && spec.baseX === b.baseNri, spec?.title);
check("the axis runs base -5% to +5% in even 1% steps around the net-acre-weighted NRI (11 columns), base in the middle",
  Math.abs(b.baseNri - w) < 1e-12 && spec.xValues.length === 11 && spec.xValues.every((x, i) => Math.abs((x as number) - (w + 0.01 * (i - 5))) < 1e-9) && Math.abs((spec.xValues[5] as number) - b.baseNri) < 1e-9
  && spec.caption!.includes("5% below to 5% above") && spec.caption!.includes("1% steps"), spec.xValues.map((x) => pct(x as number)).join(" "));
const up = applySensitivityValue({ slots, inputs: deal }, "nri", b.baseNri + 0.05, b);
check("a column adds the same change to every slot's NRI (differences kept), inputs untouched",
  up.slots.every((s, i) => Math.abs(s.netRevenueInterest - (slots[i].netRevenueInterest + 0.05)) < 1e-12) && slots[0].netRevenueInterest === 0.80);
check("NRI is held to 100%", applySensitivityValue({ slots, inputs: deal }, "nri", b.baseNri + 0.5, b).slots.every((s) => s.netRevenueInterest === 1));
const grid = runTwoWaySensitivity({ slots, inputs: deal }, spec, b, data);
check("IRR rises with NRI in every row", grid.irr.every((row) => row.every((v, i) => i === 0 || (v !== null && row[i - 1] !== null && v > row[i - 1]!))), grid.irr[4].map(pct).join(" "));
const mid = Math.floor(spec.yValues.length / 2);
const atBase = runDealMetrics(slots, { ...deal, useBidOverride: true, bidOverride: spec.yValues[mid] as number }, data);
const baseCol = Math.floor(spec.xValues.length / 2);
check("the base column (the middle one) equals a run that changes only the bid", Math.abs((spec.xValues[baseCol] as number) - b.baseNri) < 1e-9 && grid.irr[mid][baseCol] === atBase.irr, `${pct(grid.irr[mid][baseCol])} vs ${pct(atBase.irr)}`);

// ---- carry on its own ----
// A deal like a new one in the app: cost-carry slots, no carry on, no seller acres.
const fresh: SlotInput[] = slots0.map((s) => ({ ...s, carryEnabled: false, carryWiReversionPct: 0, carryType: "cost", sellerNetAcres: 0 }));
const carryIrrs = (t: Parameters<typeof computeBases>[2], ss = fresh) => {
  const bb = computeBases(ss, deal, t); const sp = buildCarryEntrySpecs(bb)[0];
  const g = runTwoWaySensitivity({ slots: ss, inputs: deal }, sp, bb, data);
  return { sp, col: g.irr.map((r) => r[Math.floor(sp.xValues.length / 2)]) };
};
const old = carryIrrs({});
check("reproduced: with no setup, a new deal's carry table is flat (the bug the owner saw)", new Set(old.col.map(String)).size === 1, old.col.map(pct).join(" "));
const cost = carryIrrs({ carrySensType: "cost", carrySensSellerMultiple: 1 });
check("with the table's own cost-carry setup, IRR falls as the carry rises", cost.col.every((v, i) => i === 0 || (v !== null && cost.col[i - 1] !== null && v < cost.col[i - 1]!)), cost.col.map(pct).join(" "));
const wi = carryIrrs({ carrySensType: "wi_given_up" });
check("and with WI given up too", wi.col.every((v, i) => i === 0 || (v !== null && wi.col[i - 1] !== null && v < wi.col[i - 1]!)), wi.col.map(pct).join(" "));
check("the setup is part of the table's identity and its caption says what it did",
  cost.sp.carrySetup?.type === "cost" && cost.sp.carrySetup.sellerMultiple === 1 && /Cost carry on every included slot/.test(cost.sp.caption ?? "") && old.sp.carrySetup === undefined);

// A cost carry at c% with the seller keeping our acres = a deal with that carry set on every slot (bid $1).
const c = cost.sp.yValues[2] as number;
const bc = computeBases(fresh, deal, { carrySensType: "cost", carrySensSellerMultiple: 1 });
const applied = applySensitivityValue({ slots: fresh, inputs: deal }, "carry", c, bc);
const manual = fresh.map((s) => ({ ...s, carryEnabled: true, carryType: "cost" as const, carryWiReversionPct: c * 100, sellerNetAcres: s.netAcres }));
const viaTable = runDealMetrics(applied.slots, { ...applied.inputs, useBidOverride: true, bidOverride: 1 }, data);
const viaDeal = runDealMetrics(manual, { ...deal, useBidOverride: true, bidOverride: 1 }, data);
check("a table cell equals the same carry entered on the deal by hand", viaTable.irr === viaDeal.irr && viaTable.moic === viaDeal.moic, `${pct(viaTable.irr)} vs ${pct(viaDeal.irr)} at ${pct(c)}`);
const own = fresh.map((s, i) => ({ ...s, sellerNetAcres: i === 0 ? 40 : 0 }));
const ap2 = applySensitivityValue({ slots: own, inputs: deal }, "carry", c, bc);
check("seller acres entered on a slot are used as entered; the others take the multiple", ap2.slots[0].sellerNetAcres === 40 && ap2.slots.slice(1).every((s, i) => s.sellerNetAcres === own[i + 1].netAcres));

if (failures) { console.error(`\n${failures} check(s) failed`); process.exit(1); }
console.log("  NRI and carry sensitivities: all checks passed");
