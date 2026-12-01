/**
 * Cost carry (owner-approved addition, 2026-12-01), beside the original
 * "WI given up" carry. The owner's example: a 640-acre unit, the seller owns
 * 160 net acres and sells us 80. Our WI is 80 / 640 = 12.5%; the seller keeps
 * 12.5%. Carrying 100% of the seller means paying 25% of D&C; carrying 50%
 * means 18.75% (a 1.5x promote). Revenue, LOE and taxes stay at our 12.5% WI x
 * lease NRI. Dale is not involved (no Dale promote, no first-well carry).
 * The original method is unchanged: a slot with no carry type is "WI given up".
 */
import { loadJson, toDealInputs, toSlotInputs, type Frame } from "./harness";
import { deck, lib } from "./adapters";
import { runDeal, type SlotInput } from "../engine/index";
import { prepareRun } from "../ui/adapters/prepareRun";
import { initialState } from "../ui/state/defaults";

const data = { typeCurves: lib, priceDeck: deck };
let failures = 0;
const check = (n: string, ok: boolean, d = "") => { console.log(`  ${ok ? "PASS" : "FAIL"}  ${n}${d ? "  (" + d + ")" : ""}`); if (!ok) failures++; };
const near = (a: number, b: number, tol = 1e-9) => Math.abs(a - b) <= tol * Math.max(1, Math.abs(b));
console.log("\nCost carry");

const L0 = loadJson("C05", "L00_inputs.json");
const deal = { ...toDealInputs(L0.run_deal_inputs_after_app_preprocessing), useCarryOverride: false, carryOverridePct: 0 };
const base0 = toSlotInputs(L0.model_slot_df_after_app_preprocessing as Frame)[0];
const base: SlotInput = { ...base0, netAcres: 80, unitAcres: 640, useCalcUnitAcres: false, pctUnitized: 1, dalePromote: false, daleFirstWellCarry: false, carryEnabled: false, carryWiReversionPct: 0 };
const run = (over: Partial<SlotInput>) => {
  const r = runDeal([{ ...base, ...over }], deal, data);
  const sf = r.promote.slots[0], k = sf.constants;
  const sum = (f: (m: (typeof sf.rows)[number]) => number) => sf.rows.reduce((s, m) => s + f(m), 0);
  return { r, k, dc: sum((m) => m.slotCapex), seller: sum((m) => m.slotSellerCarryCapex), rev: sum((m) => m.slotTotalRevenue), loe: sum((m) => m.slotLoe), tax: sum((m) => m.slotTax), netOil: sum((m) => m.slotNetOilProduction), wi: sf.rows.filter((m) => m.hasWellData).map((m) => m.effectiveWorkingInterest) };
};

const none = run({});
const full = run({ carryEnabled: true, carryType: "cost", carryWiReversionPct: 100, sellerNetAcres: 80 });
const half = run({ carryEnabled: true, carryType: "cost", carryWiReversionPct: 50, sellerNetAcres: 80 });

check("our WI is 80 / 640 = 12.5%, the seller's 12.5%", near(none.r.slots[0].ownership.workingInterest, 0.125) && near(full.r.slots[0].ownership.workingInterest, 0.125) && near(full.k.sellerWorkingInterest, 0.125), `${full.r.slots[0].ownership.workingInterest} / ${full.k.sellerWorkingInterest}`);
check("100% carry: our D&C share is 25%", near(full.k.fundedDncNetWells / full.k.grossWells, 0.25), String(full.k.fundedDncNetWells / full.k.grossWells));
check("50% carry: our D&C share is 18.75% (1.5x promote)", near(half.k.fundedDncNetWells / half.k.grossWells, 0.1875), String(half.k.fundedDncNetWells / half.k.grossWells));
check("D&C dollars: 2.0x and 1.5x the uncarried D&C", none.dc < 0 && near(full.dc, 2 * none.dc) && near(half.dc, 1.5 * none.dc), `${none.dc.toFixed(0)} / ${full.dc.toFixed(0)} / ${half.dc.toFixed(0)}`);
check("the extra D&C is the seller carry line, and nothing else", near(full.seller, none.dc) && near(half.seller, 0.5 * none.dc) && near(none.seller, 0) && near(full.dc - full.seller, none.dc));
check("revenue, LOE, taxes and net oil are unchanged by a cost carry", [["rev"], ["loe"], ["tax"], ["netOil"]].every(([f]) => near((full as any)[f], (none as any)[f]) && near((half as any)[f], (none as any)[f])), `${none.rev.toFixed(0)} revenue`);
check("our WI stays 12.5% in every producing-life month; no WI is given up", full.wi.every((w) => near(w, 0.125)) && full.r.promote.slots[0].rows.every((m) => !m.carryReversionActive));
check("IRR falls as the carry rises", none.r.irr !== null && half.r.irr !== null && full.r.irr !== null && none.r.irr > half.r.irr && half.r.irr > full.r.irr, [none.r.irr, half.r.irr, full.r.irr].map((x) => ((x ?? NaN) * 100).toFixed(2) + "%").join(" > "));
check("the seller's WI follows % unitized like ours (80% unitized: 10%)", near(run({ carryEnabled: true, carryType: "cost", carryWiReversionPct: 100, sellerNetAcres: 80, pctUnitized: 0.8 }).k.sellerWorkingInterest, 0.1));

// ---- the original method is unchanged ----
const legacy = run({ carryEnabled: true, carryWiReversionPct: 20 });
const legacyExplicit = run({ carryEnabled: true, carryType: "wi_given_up", carryWiReversionPct: 20, sellerNetAcres: 80 });
check("no carry type means WI given up (saved drafts and the Python fixtures)", legacy.k.carryType === "wi_given_up" && legacy.r.irr === legacyExplicit.r.irr && near(legacy.dc, legacyExplicit.dc) && near(legacy.rev, legacyExplicit.rev));
check("WI given up: D&C at our full WI, WI down 20% from production month 1, no seller line", near(legacy.dc, none.dc) && near(legacy.seller, 0) && legacy.r.promote.slots[0].rows.some((m) => m.carryReversionActive && near(m.effectiveWorkingInterest, 0.1)));

// ---- the screen asks for the seller's acres ----
const st = initialState(deck);
const slot = { ...st.inputs.slots[0], carryEnabled: true, carryType: "cost" as const, carryWiReversionPct: 50, sellerNetAcres: 0 };
const errs = prepareRun({ ...st.inputs, slots: [slot] }, { ...st.ui, includeSlot: { [slot.slotId]: true } }).errors;
check("a cost carry with no seller net acres is stopped before the run", errs.some((e) => /cost carry needs the seller's retained net acres/.test(e)), errs.join(" | "));
const errs2 = prepareRun({ ...st.inputs, slots: [{ ...slot, sellerNetAcres: 80 }] }, { ...st.ui, includeSlot: { [slot.slotId]: true } }).errors;
check("with seller acres entered, that message goes away", !errs2.some((e) => /cost carry/.test(e)));

if (failures) { console.error(`\n${failures} cost-carry check(s) failed`); process.exit(1); }
console.log("  cost carry: all checks passed");
