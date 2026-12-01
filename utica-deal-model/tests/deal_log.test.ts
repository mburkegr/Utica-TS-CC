/**
 * The deal log CSV: a record of one model run, built from the C11 fixture run.
 * Header (deal name, download and run times), returns, strip and flat pricing,
 * the monthly strip prices against the deck, NGL profiles used, the slot inputs
 * as run in the reference model's columns, and the type-curve assumptions.
 */
import { loadJson, toDealInputs, toSlotInputs, type Frame } from "./harness";
import { deck, lib } from "./adapters";
import { runDeal, runStandaloneSlots, fullCycleSummary, calcSlotEur, monthToIso, parseMonth } from "../engine/index";
import { dealLogCsv } from "../ui/format/csv";
import { fmtTimestamp } from "../ui/format/format";
import { buildTcAssumptions } from "../ui/adapters/tcAssumptions";

const data = { typeCurves: lib, priceDeck: deck };
let failures = 0;
const check = (n: string, ok: boolean, d = "") => { console.log(`  ${ok ? "PASS" : "FAIL"}  ${n}${d ? "  (" + d + ")" : ""}`); if (!ok) failures++; };
console.log("\nDeal log");

const L0 = loadJson("C11", "L00_inputs.json");
const deal = toDealInputs(L0.run_deal_inputs_after_app_preprocessing);
const slots = toSlotInputs(L0.model_slot_df_after_app_preprocessing as Frame);
const r = runDeal(slots, deal, data);
const runs = runStandaloneSlots(slots, deal, data);
const fc = Object.fromEntries(Object.entries(runs).map(([id, run]) => [Number(id), run ? fullCycleSummary(run) : null]));
const tc = buildTcAssumptions(r, calcSlotEur(r), fc);
const downloadedAt = new Date("2026-12-01T22:30:00Z"), ranAt = "2026-12-01T22:12:00Z";
const build = (changed: boolean) => dealLogCsv({ dealName: "Demis Unit Update, South", downloadedAt, ranAt, runInputs: { deal, slots }, inputsChangedSinceRun: changed, result: r, deck, tcHeads: tc.heads, tcRows: tc.rows });
const csv = build(false);
const lines = csv.trimEnd().split("\n");
const section = (title: string) => { const i = lines.indexOf(title); const end = lines.indexOf("", i); return i === -1 ? [] : lines.slice(i + 1, end === -1 ? undefined : end); };
const kv = new Map(section("DEAL RUN OVERVIEW").slice(1).map((l) => { const [s, k, ...v] = l.split(","); return [`${s}|${k}`, v.join(",")]; }));

// ---- header ----
check("the deal name leads the file, quoted when it has a comma", lines[0] === "Deal Name" && lines[1] === '"Demis Unit Update, South"', lines.slice(0, 2).join(" / "));
check("the download time and the model run time follow", lines[2] === `Downloaded,${fmtTimestamp(downloadedAt)}` && lines[3] === `Model Run,${fmtTimestamp(new Date(ranAt))}`, `${lines[2]} | ${lines[3]}`);
check("the timestamp reads MM/DD/YYYY hh:mm AM/PM with a time zone", /^\d{2}\/\d{2}\/\d{4} \d{2}:\d{2} (AM|PM) \S+$/.test(fmtTimestamp(downloadedAt)), fmtTimestamp(downloadedAt));
check("an unchanged run says so; a changed one warns that the log is the last run's", lines[4] === "Inputs Changed Since Run,No" && build(true).split("\n")[4].startsWith("Inputs Changed Since Run,Yes"));

// ---- overview and pricing ----
check("IRR, MOIC and payback are the run's", Number(kv.get("Run Results|IRR")) === r.irr && Number(kv.get("Run Results|MOIC")) === r.moic && Number(kv.get("Run Results|Payback (years)")) === r.payback.paybackYears);
const eff = parseMonth(deal.effectiveDate), oilFlat = parseMonth(deal.oilFlatStartDate!), gasFlat = parseMonth(deal.gasFlatStartDate!);
check("effective date and overrides are logged", kv.get("Deal Inputs|Effective Date") === monthToIso(eff) && kv.get("Deal Inputs|Use D&C Override") === String(deal.useDcOverride) && kv.get("Deal Inputs|Bid Override ($/acre)") === String(deal.bidOverride));
check("oil strip months, their dates, and the flat price and month after them",
  Number(kv.get("Pricing|Oil Strip Months")) === oilFlat - eff && kv.get("Pricing|Oil Strip Pricing") === `${monthToIso(eff)} to ${monthToIso(oilFlat - 1)}`
    && Number(kv.get("Pricing|Oil Flat Price ($/bbl)")) === deal.oilPrice && kv.get("Pricing|Oil Flat From") === monthToIso(oilFlat),
  `${kv.get("Pricing|Oil Strip Months")} months, ${kv.get("Pricing|Oil Strip Pricing")}, flat ${kv.get("Pricing|Oil Flat Price ($/bbl)")} from ${kv.get("Pricing|Oil Flat From")}`);
check("gas strip and flat pricing are logged the same way", Number(kv.get("Pricing|Gas Strip Months")) === gasFlat - eff && kv.get("Pricing|Gas Flat From") === monthToIso(gasFlat));
check("the price deck's coverage is logged", kv.get("Pricing|Price Deck Covers") === `${monthToIso(deck.firstMonth)} to ${monthToIso(deck.lastMonth)}`);

// ---- monthly strip prices: the deck plus the shift, effective month to the last strip month ----
const strip = section("STRIP PRICING USED");
const stripRows = strip.slice(1).map((l) => l.split(","));
const shiftOil = deal.oilPrice - (deal.baseOilPrice ?? deal.oilPrice), shiftGas = deal.gasPrice - (deal.baseGasPrice ?? deal.gasPrice);
const deckAt = new Map(deck.rows.map((row) => [monthToIso(row.month), row]));
check("one strip row per month from the effective month to the last strip month", strip[0] === "Month,Oil ($/bbl),Oil Basis,Gas ($/Mcf),Gas Basis" && stripRows.length === Math.max(oilFlat, gasFlat) - eff && stripRows[0][0] === monthToIso(eff), `${stripRows.length} rows from ${stripRows[0]?.[0]}`);
const offDeck = stripRows.filter(([m, oil, ob, gas, gb]) => (ob === "Strip" && Math.abs(Number(oil) - (deckAt.get(m)!.oilPrice + shiftOil)) > 1e-9) || (gb === "Strip" && Math.abs(Number(gas) - (deckAt.get(m)!.gasPrice + shiftGas)) > 1e-9));
check("every strip price is the deck's price for that month plus the shift", offDeck.length === 0, offDeck.slice(0, 2).map((x) => x[0]).join(", "));

// ---- NGL profiles used ----
const ngl = section("NGL PROFILES USED");
const nglRows = ngl.slice(1).map((l) => l.split(","));
check("NGL rows: five components for the default profile, content and prices as input",
  nglRows.length === 5 && nglRows.every((row) => row[0] === "Default") && nglRows.every((row) => Number(row[3]) === (deal.content as any)[row[2]] && Number(row[8]) === (deal.nglPrices as any)[row[2]]),
  nglRows.map((row) => `${row[2]} ${row[3]}`).join("; "));
check("NGL rows record the recovery the ethane mode used", nglRows.every((row) => Number(row[6]) === (deal.ethaneRec ? (deal.recoverEthane as any)[row[2]] : (deal.rejectEthane as any)[row[2]])));

// ---- slot inputs as run, in the reference model's column names ----
const tcIn = section("TC INPUTS USED FOR MODEL RUN");
const head = tcIn[0].split(",");
check("TC inputs carry the example's columns in its order", ["dale_promote", "dale_unit_id", "dale_payout_group", "slot_id", "tc_name", "gross_wells", "net_acres", "unit_acres", "drilling_spud_month", "lateral_length", "dc_costs", "tc_risk", "bid_per_acre", "oil_diff", "gas_diff", "fixed_loe", "ngl_yield"].every((c, i, a) => head.indexOf(c) !== -1 && (i === 0 || head.indexOf(a[i - 1]) < head.indexOf(c))), tcIn[0].slice(0, 120));
const tcRowsOut = tcIn.slice(1).map((l) => l.split(","));
check("one TC input row per slot run, with its values", tcRowsOut.length === slots.length && tcRowsOut.every((row, i) => row[head.indexOf("tc_name")] === slots[i].tcName && Number(row[head.indexOf("lateral_length")]) === slots[i].lateralLength && Number(row[head.indexOf("bid_per_acre")]) === slots[i].bidPerAcre));

// ---- type-curve assumptions ----
const tca = section("TYPE CURVE ASSUMPTIONS");
check("the type-curve assumptions follow, one column per slot", tca[0] === `TC Assumptions,${r.slots.map((s) => s.prepared.daleUnitId).join(",")}` && tca.some((l) => l.startsWith("IRR,")) && tca.some((l) => l.startsWith('"Residue Gas EUR (Mcf/ft, post-shrink)",')), tca[0]);

if (failures) { console.error(`\n${failures} deal-log check(s) failed`); process.exit(1); }
console.log("  deal log: all checks passed");
