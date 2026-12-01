/**
 * The monthly production and cash-flow CSV: one block per unit, then the deal
 * total, with the interests in force each month. C07 (three units, two in a
 * pooled Dale payout group, promote on) shows the back-in; C05 (two units, one
 * carried) shows the carry.
 */
import { loadJson, toDealInputs, toSlotInputs, type Frame } from "./harness";
import { deck, lib } from "./adapters";
import { runDeal, monthToIso } from "../engine/index";
import { monthlyDetailCsv } from "../ui/format/csv";

const data = { typeCurves: lib, priceDeck: deck };
let failures = 0;
const check = (n: string, ok: boolean, d = "") => { console.log(`  ${ok ? "PASS" : "FAIL"}  ${n}${d ? "  (" + d + ")" : ""}`); if (!ok) failures++; };
const near = (a: number, b: number, tol = 1e-6) => Math.abs(a - b) <= tol * Math.max(1, Math.abs(b));
console.log("\nMonthly production and cash-flow detail");

const runCase = (c: string) => {
  const L0 = loadJson(c, "L00_inputs.json");
  const deal = toDealInputs(L0.run_deal_inputs_after_app_preprocessing), slots = toSlotInputs(L0.model_slot_df_after_app_preprocessing as Frame);
  const r = runDeal(slots, deal, data);
  const lines = monthlyDetailCsv(r).trimEnd().split("\n").map((l) => l.split(","));
  const head = lines[0], body = lines.slice(1);
  const col = (name: string) => { const i = head.indexOf(name); if (i === -1) throw new Error(`missing column ${name}`); return i; };
  return { r, deal, slots, head, body, col };
};

// ---- C07: three units, pooled Dale group, promote on ----
const a = runCase("C07");
check("header: unit identity, interests each month, clear Dale payout names, no 'theoretical'",
  ["Unit", "Slot", "Month", "WI Before Dale (decimal)", "Our WI (decimal)", "Lease NRI 8/8ths (decimal)", "Our NRI = Our WI x Lease NRI (decimal)", "Carry Type", "Carry in Effect (WI given up)", "Our Average D&C Share incl. Carries (decimal)", "D&C Seller Carry Paid by Us ($)", "Dale Back-in Active", "Net NGL (bbl)", "Cumulative Net Cash Flow ($)", "Dale Payout: Cumulative Investment ($)", "Dale Payout: Multiple (Distributions / Investment)"].every((h) => a.head.includes(h))
    && !a.head.some((h) => /theoretical/i.test(h)), `${a.head.length} columns`);
check("every row, unit and deal total, has one value per column", a.body.every((row) => row.length === a.head.length));
const units = a.body.map((row) => row[a.col("Unit")]);
const order = [...new Set(units)];
check("one contiguous block per unit, then the deal total last", order.join("|") === [...a.r.slots.map((s) => s.prepared.daleUnitId), "Deal Total"].join("|") && order.every((u) => { const idx = units.map((x, i) => (x === u ? i : -1)).filter((i) => i >= 0); return idx[idx.length - 1] - idx[0] + 1 === idx.length; }), order.join(" | "));
const dealRows = a.body.filter((row) => row[a.col("Unit")] === "Deal Total");
check("the deal total has one row per month of the deal", dealRows.length === a.r.deal.rows.length && dealRows[0][a.col("Month")] === monthToIso(a.r.deal.rows[0].month));
// Unit rows add up to the deal row every month, for the cash flow and the volumes.
const sumMismatch = dealRows.filter((d) => {
  const us = a.body.filter((row) => row[a.col("Unit")] !== "Deal Total" && row[a.col("Month")] === d[a.col("Month")]);
  return ["Net Cash Flow ($)", "Total Revenue ($)", "Net Oil (bbl)", "D&C Total ($)"].some((c) => !near(us.reduce((s, row) => s + Number(row[a.col(c)]), 0), Number(d[a.col(c)])));
});
check("each month the unit rows add up to the deal row (cash flow, revenue, net oil, D&C)", sumMismatch.length === 0, `${sumMismatch.length} months off`);
const lastCum = Number(dealRows[dealRows.length - 1][a.col("Cumulative Net Cash Flow ($)")]);
check("the deal's cumulative net cash flow ends at the sum of its monthly cash flow", near(lastCum, a.r.deal.rows.reduce((s, m) => s + m.slotTotalCashFlow, 0)), lastCum.toFixed(0));
// The back-in: a Dale slot's WI steps down by the reversion % from its group's effective month, and NRI follows.
const dale = a.r.promote.slots.find((sf) => sf.constants.dalePromote && sf.rows.some((m) => m.promote.ownershipFactor < 1))!;
const daleId = String(dale.constants.daleUnitId);
const dRows = a.body.filter((row) => row[a.col("Unit")] === daleId);
const firstOn = dRows.findIndex((row) => row[a.col("Dale Back-in Active")] === "Yes");
const wi = (row: string[]) => Number(row[a.col("Our WI (decimal)")]), nri = (row: string[]) => Number(row[a.col("Our NRI = Our WI x Lease NRI (decimal)")]);
const rev = a.r.settings.promoteWiReversionPct;
check("a Dale unit shows the back-in switching on in one month and staying on", firstOn > 0 && dRows.slice(0, firstOn).every((row) => row[a.col("Dale Back-in Active")] === "No") && dRows.slice(firstOn).every((row) => row[a.col("Dale Back-in Active")] === "Yes"), `${daleId} back-in from ${dRows[firstOn]?.[a.col("Month")]}`);
check("our WI steps down by the reversion % that month", near(wi(dRows[firstOn]), wi(dRows[firstOn - 1]) * (1 - rev)), `${wi(dRows[firstOn - 1]).toFixed(5)} -> ${wi(dRows[firstOn]).toFixed(5)} at ${(rev * 100).toFixed(2)}%`);
check("our NRI is our WI x the lease NRI, before and after", [dRows[firstOn - 1], dRows[firstOn]].every((row) => near(nri(row), wi(row) * Number(row[a.col("Lease NRI 8/8ths (decimal)")]))));
check("before the back-in, a Dale unit's WI is its pre-Dale WI less Dale's initial interest",
  near(wi(dRows[firstOn - 1]), Number(dRows[0][a.col("WI Before Dale (decimal)")]) * (1 - a.r.settings.daleInitialInterestPct)), `${dRows[0][a.col("WI Before Dale (decimal)")]} x (1 - ${a.r.settings.daleInitialInterestPct})`);

// ---- C05: two units, one carried ----
const b = runCase("C05");
const carried = b.slots.find((s) => s.carryEnabled)!;
const cRows = b.body.filter((row) => row[b.col("Unit")] === carried.daleUnitId && row[b.col("Production Month (well age)")] !== "");
const spud = cRows.find((row) => row[b.col("Production Month (well age)")] === "0")!, prod1 = cRows.find((row) => row[b.col("Production Month (well age)")] === "1")!;
const pct = carried.carryWiReversionPct / 100;   // entered as a whole percent (20 = 20%)
check("a carried unit: the carry is not in effect in the spud month, in effect from production month 1",
  spud[b.col("Carry in Effect (WI given up)")] === "No" && prod1[b.col("Carry in Effect (WI given up)")] === "Yes", `${spud[b.col("Month")]} / ${prod1[b.col("Month")]}`);
check("its WI steps down by the carry % when production starts", near(Number(prod1[b.col("Our WI (decimal)")]), Number(spud[b.col("Our WI (decimal)")]) * (1 - pct)), `${spud[b.col("Our WI (decimal)")]} -> ${prod1[b.col("Our WI (decimal)")]} at ${pct}`);
check("the carried unit is labelled WI given up, with no seller carry D&C", cRows.every((row) => row[b.col("Carry Type")] === "WI given up" && Number(row[b.col("D&C Seller Carry Paid by Us ($)")]) === 0));
const uncarried = b.body.filter((row) => row[b.col("Unit")] === b.slots.find((s) => !s.carryEnabled)!.daleUnitId);
check("the uncarried unit never shows a carry in effect", uncarried.every((row) => row[b.col("Carry in Effect (WI given up)")] === "No"));

if (failures) { console.error(`\n${failures} monthly-detail check(s) failed`); process.exit(1); }
console.log("  monthly detail: all checks passed");
