/**
 * The % Unitized vs. $/Acre Bid sensitivity. The axis runs 60% to 100% in 5%
 * steps (100% at the right; above 100% is not meaningful); each column sets
 * every slot's % unitized to that value. Adding it must leave the existing
 * sensitivity cases exactly as they were (the reconciliation suite checks
 * their values against the Python fixtures).
 */
import { loadJson, toDealInputs, toSlotInputs, type Frame } from "./harness";
import { deck, lib } from "./adapters";
import { computeBases, buildStandardSpecs, runTwoWaySensitivity, runDealMetrics } from "../engine/index";
import { applySensitivityValue } from "../engine/sensitivities";

const data = { typeCurves: lib, priceDeck: deck };
let failures = 0;
const check = (n: string, ok: boolean, d = "") => { console.log(`  ${ok ? "PASS" : "FAIL"}  ${n}${d ? "  (" + d + ")" : ""}`); if (!ok) failures++; };
console.log("\n% Unitized sensitivity");

const L0 = loadJson("C11", "L00_inputs.json");
const deal = toDealInputs(L0.run_deal_inputs_after_app_preprocessing);
const slots = toSlotInputs(L0.model_slot_df_after_app_preprocessing as Frame);
const b = computeBases(slots, deal, {});
const specs = buildStandardSpecs(b, deal, {});

check("the existing eight cases are unchanged and in order, then % Unitized, then NRI",
  specs.map((s) => s.key).join(",") === "dc_main,oil_main,ngl_main,gas_main,gas_dc,oil_gas,cross_main,spud_tc,unitized_main,nri_main", specs.map((s) => s.key).join(","));
const spec = specs.find((s) => s.key === "unitized_main")!;
check("the x axis is % unitized, 60% to 100% in 5% steps, 100% rightmost",
  spec.xValues.join(",") === "0.6,0.65,0.7,0.75,0.8,0.85,0.9,0.95,1" && spec.xVariable === "pct_unitized" && spec.xFormat === "percent" && spec.xTitle === "% Unitized", spec.xValues.join(","));
check("the y axis is $/acre bid, like the other cases", spec.yVariable === "bid" && spec.yValues.join() === b.bidValues.join() && spec.title === "% Unitized vs. $/Acre Bid Sensitivity", spec.title);
check("the base-case marker sits at the deal's net-acre-weighted % unitized", spec.baseX === 1 && b.basePctUnitized === 1);
const tcMain = buildStandardSpecs(computeBases(slots, deal, { useTcRiskAsMain: true }), deal, { useTcRiskAsMain: true }).find((s) => s.key === "unitized_main")!;
check("with TC risk as the main axis it follows the other cases onto TC risk", tcMain.yVariable === "tc_risk");

// ---- applying a value ----
const at80 = applySensitivityValue({ slots, inputs: deal }, "pct_unitized", 0.8, b);
check("a column sets every slot's % unitized to that value", at80.slots.every((s) => s.pctUnitized === 0.8));
check("the base inputs are not changed", slots.every((s) => s.pctUnitized === 1));
check("a value above 100% is held at 100%", applySensitivityValue({ slots, inputs: deal }, "pct_unitized", 1.3, b).slots.every((s) => s.pctUnitized === 1));

// ---- the grid ----
const grid = runTwoWaySensitivity({ slots, inputs: deal }, spec, b, data);
const rising = grid.irr.every((row) => row.every((v, i) => i === 0 || (v !== null && row[i - 1] !== null && v > row[i - 1]!)));
check("IRR rises left to right in every row: more of the unit, more working interest, same acquisition cost", rising, grid.irr[4].map((v) => (v! * 100).toFixed(1)).join(" "));
const mid = Math.floor(spec.yValues.length / 2);
const bidOnly = runDealMetrics(slots, { ...deal, useBidOverride: true, bidOverride: spec.yValues[mid] as number }, data);
check("the 100% column equals a run that changes only the bid (these slots are already 100% unitized)", grid.irr[mid][8] === bidOnly.irr && grid.moic[mid][8] === bidOnly.moic, `${grid.irr[mid][8]} vs ${bidOnly.irr}`);

if (failures) { console.error(`\n${failures} % unitized check(s) failed`); process.exit(1); }
console.log("  % unitized sensitivity: all checks passed");
