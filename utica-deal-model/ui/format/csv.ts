/** CSV serialization of engine outputs. Formatting only; values come from the engine unchanged. */
import type { PeriodTable, DealMonth, SensitivityGrid, ScenarioPoint, FullCycleSummary, DealResult, DealInputs, SlotInput, PriceDeck } from "../../engine/index";
import { PERIOD_METRIC_LABELS, PERIOD_METRICS, monthToIso, NGL_COMPONENTS } from "../../engine/index";
import { fmtTimestamp } from "./format";
import { axisLabel } from "../charts/Heatmap";
import type { UnitAnalysisRow } from "../../gis/index";
import { unitIdOnly, type SlotNames } from "./slotName";
import type { TradeSetup, TradeValuation } from "../state/types";
import { FRIO_STATUS_LABELS, type FrioRow } from "../adapters/frioUnits";
import { rowPct, modeledPct, effectivePct, gridCurrent, ratioGrid, fullTradeGrid, tradeSummary, type SummaryLine, type TradeRows } from "../adapters/acreageTrade";

const cell = (v: unknown): string => {
  if (v === null || v === undefined) return "";
  if (typeof v === "number") return Number.isFinite(v) ? String(v) : "";
  const s = String(v);
  return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
};
const rows = (r: unknown[][]) => r.map((x) => x.map(cell).join(",")).join("\n") + "\n";

export function safeFileStem(dealName: string | undefined | null): string {
  const s = (dealName ?? "").trim().replace(/[^A-Za-z0-9&+\- ]+/g, " ").trim().replace(/\s+/g, "_");
  return s || "Utica_Deal";
}

/** Exact canonical engine inputs, for reconciliation against the Python model. */
export function inputsJson(inputs: { deal: unknown; slots: unknown }, dealName: string, meta: Record<string, unknown> = {}): string {
  return JSON.stringify({ export: "utica-ui-inputs", schema: "utica-ui-v1", dealName, exportedAt: new Date().toISOString(), ...meta, inputs }, null, 2) + "\n";
}

export function periodTableCsv(t: PeriodTable): string {
  return rows([["Metric", ...t.columns.map((c) => c.label)], ...PERIOD_METRICS.map((m) => [PERIOD_METRIC_LABELS[m], ...t.values[m]])]);
}

/**
 * Monthly production and cash flow, full life: one block per unit (slot), then
 * the deal total, in one table with a Unit column so Excel can filter it. Each
 * unit row carries the interests in force that month, so a carry or a
 * Dale back-in shows as the month the WI and NRI step down. Costs are negative,
 * as in the engine. Values come from the run; the only arithmetic here is the
 * running cumulative cash flow, the deal's net-well total, and "Our NRI" =
 * our WI that month x the lease NRI, the engine's own definition of the
 * effective NRI behind every revenue line.
 */
export function monthlyDetailCsv(r: DealResult, names: SlotNames = unitIdOnly): string {
  const end = r.deal.economicCalendarEnd;
  const head = ["Unit", "Slot", "Type Curve", "Month", "Production Month (well age)",
    "Index Oil ($/bbl)", "Index Gas ($/Mcf)", "Realized Oil ($/bbl)", "Realized Residue Gas ($/Mcf)", "Realized NGL ($/bbl)",
    "Gross Wells", "WI Before Dale (decimal)", "Our WI (decimal)", "Lease NRI 8/8ths (decimal)", "Our NRI = Our WI x Lease NRI (decimal)", "Net Wells",
    "Carry Type", "Carry in Effect (WI given up)", "Our Average D&C Share incl. Carries (decimal)", "Dale Back-in Active",
    "Gross Oil (bbl)", "Gross Residue Gas (Mcf)", "Gross NGL (bbl)", "Net Oil (bbl)", "Net Residue Gas (Mcf)", "Net NGL (bbl)", "Net BOE",
    "Oil Revenue ($)", "Gas Revenue ($)", "NGL Revenue ($)", "Total Revenue ($)", "LOE ($)", "Severance and Ad Valorem Taxes ($)", "Operating Cash Flow ($)",
    "D&C Our Share ($)", "D&C Dale Carry Paid by Us ($)", "D&C Seller Carry Paid by Us ($)", "D&C Total ($)", "Acquisition ($)", "Net Cash Flow ($)", "Cumulative Net Cash Flow ($)",
    "Dale Payout: Operating Cash Flow Counted ($)", "Dale Payout: Cumulative Investment ($)", "Dale Payout: Cumulative Distributions ($)",
    "Dale Payout: Multiple (Distributions / Investment)", "Dale Payout: Hurdle Reached", "Dale Payout: Groups with Back-in Active"];
  const out: unknown[][] = [head];
  const yn = (b: boolean | null | undefined) => (b ? "Yes" : "No");
  r.promote.slots.forEach((sf, i) => {
    const p = r.slots[i].prepared, k = sf.constants;
    const carryLabel = !k.carryEnabled ? "None" : k.carryType === "cost" ? "Cost carry" : "WI given up";
    const dncShare = k.grossWells > 0 ? k.fundedDncNetWells / k.grossWells : "";
    let cum = 0;
    for (const m of sf.rows) {
      if (m.month > end) break;
      cum += m.slotTotalCashFlow;
      const sch = m.promote.schedule, live = m.hasWellData;
      out.push([names(p.slotId, p.daleUnitId), p.slotId, p.tcName, monthToIso(m.month), live ? m.period : "",
        m.indexOilPrice, m.indexGasPrice, live ? m.localOilPrice : "", live ? m.localGasPrice : "", live ? m.localNglPrice : "",
        k.grossWells, k.preDaleWorkingInterest, m.effectiveWorkingInterest, k.leaseNri, m.effectiveWorkingInterest * k.leaseNri, m.effectiveNetWells,
        carryLabel, yn(m.carryReversionActive), dncShare, yn(m.promote.ownershipFactor < 1),
        m.slotGrossOilProduction, m.slotGrossGasProduction, m.slotGrossNglProduction, m.slotNetOilProduction, m.slotNetGasProduction, m.slotNetNglProduction, m.slotNetBoe,
        m.slotOilRevenue, m.slotGasRevenue, m.slotNglRevenue, m.slotTotalRevenue, m.slotLoe, m.slotTax, m.slotOperatingProfit,
        m.slotBaseCapex, m.slotDaleCarryCapex, m.slotSellerCarryCapex, m.slotCapex, m.slotAssetPurchase, m.slotTotalCashFlow, cum,
        k.dalePromote ? m.slotPromoteOcf : "", sch?.cumulativeInvestment ?? "", sch?.cumulativeDistributions ?? "", sch?.runningMultiple ?? "", sch ? yn(sch.hurdleReached) : "", sch ? (sch.active ? 1 : 0) : ""]);
    }
  });
  const grossWells = r.slots.reduce((s, x) => s + x.prepared.grossWells, 0);
  let cum = 0;
  r.deal.rows.forEach((m, j) => {
    cum += m.slotTotalCashFlow;
    const netWells = r.promote.slots.reduce((s, sf) => s + (sf.rows[j]?.effectiveNetWells ?? 0), 0);
    const pr = m.promote;
    out.push(["Deal Total", "", "", monthToIso(m.month), "", m.indexOilPrice, m.indexGasPrice, "", "", "",
      grossWells, "", "", "", "", netWells, "", "", "", "",
      m.slotGrossOilProduction, m.slotGrossGasProduction, m.slotGrossNglProduction, m.slotNetOilProduction, m.slotNetGasProduction, m.slotNetNglProduction, m.slotNetBoe,
      m.slotOilRevenue, m.slotGasRevenue, m.slotNglRevenue, m.slotTotalRevenue, m.slotLoe, m.slotTax, m.slotOperatingProfit,
      m.slotBaseCapex, m.slotDaleCarryCapex, m.slotSellerCarryCapex, m.slotCapex, m.slotAssetPurchase, m.slotTotalCashFlow, cum,
      pr ? m.slotPromoteOcf : "", pr?.cumulativeInvestment ?? "", pr?.cumulativeDistributions ?? "", pr?.runningMultiple ?? "", pr ? yn(pr.hurdleReached) : "", pr?.activeGroupCount ?? ""]);
  });
  return rows(out);
}

export function sensitivityGridCsv(g: SensitivityGrid): string {
  const { spec } = g;
  const xs = spec.xValues.map((x) => axisLabel(x as number, spec.xFormat));
  const block = (metric: "IRR" | "MOIC", data: (number | null)[][]) => [[`${metric}: ${spec.title}`], [`${spec.yTitle} \\ ${spec.xTitle}`, ...xs], ...spec.yValues.map((y, i) => [axisLabel(y as number, spec.yFormat), ...data[i]])];
  return rows([...block("IRR", g.irr), [""], ...block("MOIC", g.moic)]);
}

export function scenarioCsv(points: ScenarioPoint[]): string {
  return rows([["Pricing Case", "Oil ($/bbl)", "Gas ($/Mcf)", "D&C Case", "D&C ($/ft)", "TC Risk", "$/Acre Bid", "IRR", "MOIC"], ...points.map((p) => [p.pricingCase, p.oilPrice, p.gasPrice, p.dcLabel, p.dcValue, p.tcRisk, p.bid, p.irr, p.moic])]);
}

export interface FullCycleRow { label: string; unit: string; summary: FullCycleSummary | null }

/** Full-cycle returns table. Costs carry a negative sign so each row reads as a cash-flow walk to net cash flow. */
export function fullCycleCsv(table: FullCycleRow[]): string {
  return rows([["Slot", "Unit", "Gross Wells", "Net Wells", "Net Acres", "Revenue", "LOE and Taxes", "Operating Cash Flow", "D&C", "Acquisition", "Net Cash Flow", "Full-Cycle IRR", "Full-Cycle MOIC", "Payback (yrs)"],
    ...table.map(({ label, unit, summary: f }) => f
      ? [label, unit, f.grossWells, f.netWells, f.netAcres, f.revenue, -f.operatingCosts, f.operatingCashFlow, -f.dncCapex, -f.acquisition, f.netCashFlow, f.irr, f.moic, f.paybackYears]
      : [label, unit])]);
}

/** Selected GIS units. Missing values are empty cells, never zero. */
export function unitAnalysisCsv(units: readonly UnitAnalysisRow[]): string {
  return rows([["Unit ID", "Unit", "Operator", "Hearing Date", "Hearing Year", "Wells", "Avg Lateral (ft)", "D&C ($/ft)", "Unit Acres"],
    ...units.map((u) => [u.id, u.name, u.operator, u.hearingDate, u.hearingYear, u.wells, u.avgLateralFt, u.dcPerFt, u.acres])]);
}

/** Frio units in the model: the slot's current inputs beside the TenOaks figures it was made from. Raw values. */
export function frioUnitsCsv(units: readonly FrioRow[]): string {
  return rows([["Slot", "Unit ID", "Unit Type", "Operator", "County", "Status", "Gross Acres", "Net Acres (PPLS)", "WI", "Lease NRI",
    "TenOaks Wells", "PDP", "DUC", "Permitted", "Not Yet Permitted", "Upside", "Wells To Drill", "Wells Modeled", "Lateral (ft)", "Type Curve", "Frio Lease Net Acres"],
    ...units.map((r) => { const w = r.info.wellsByCategory; return [r.slot.slotId, r.info.id, r.info.unitType, r.info.operator, r.info.county, FRIO_STATUS_LABELS[r.status],
      r.slot.unitAcres, r.slot.netAcres, r.wi, r.slot.netRevenueInterest, r.info.wells, w.pdp, w.duc, w.perm, w.preperm, w.loc, r.info.wellsToDrill, r.slot.grossWells,
      r.slot.lateralLength, r.slot.tcName, r.info.frioNetAcres]; })]);
}

/** One row of the type-curve assumptions table: a group heading, or a label with one raw value per slot and its display formatter. */
export interface TcAssumptionRow { group?: string; label?: string; title?: string; values?: (string | number | null)[]; show?: (v: string | number | null) => string }

/** Type-curve assumptions, transposed as on screen: one column per slot. Raw values, not display strings. */
export function tcAssumptionsCsv(heads: { id: number; unit: string }[], table: TcAssumptionRow[]): string {
  return rows([["TC Assumptions", ...heads.map((h) => h.unit)], ["Slot", ...heads.map((h) => h.id)],
    ...table.map((r) => (r.group ? [r.group] : [r.label, ...(r.values ?? [])]))]);
}


export interface DealLogInput {
  dealName: string;
  downloadedAt: Date;
  /** When the model ran (ISO) and the inputs it ran with; null for a result restored without them. */
  ranAt: string | null;
  runInputs: { deal: DealInputs; slots: SlotInput[] } | null;
  inputsChangedSinceRun: boolean;
  result: DealResult;
  deck: PriceDeck | null;
  tcHeads: { id: number; unit: string }[];
  tcRows: TcAssumptionRow[];
}

/**
 * The deal log: a record of one model run. Header (deal, download time, run
 * time), the run overview (returns and every deal input), the strip and flat
 * pricing, the NGL profiles the slots used, the monthly strip prices, the slot
 * inputs as run, and the type-curve assumptions. Values are the run's; nothing
 * is recomputed here.
 */
export function dealLogCsv(x: DealLogInput): string {
  const r = x.result, g = r.globals, d = x.runInputs?.deal ?? null;
  const iso = (m: number) => monthToIso(m);
  const ts = (s: string | null) => (s ? fmtTimestamp(new Date(s)) : "");
  const eff = r.settings.effectiveDate;
  const out: unknown[][] = [];
  out.push(["Deal Name"], [x.dealName || "(unnamed)"]);
  out.push(["Downloaded", fmtTimestamp(x.downloadedAt)], ["Model Run", ts(x.ranAt)], ["Inputs Changed Since Run", x.inputsChangedSinceRun ? "Yes - this log shows the inputs of the last run (not the current screen)" : "No"], [""]);

  out.push(["DEAL RUN OVERVIEW"], ["Section", "Input", "Value"]);
  const kv = (section: string, input: string, value: unknown) => out.push([section, input, value]);
  kv("Run Results", "IRR", r.irr); kv("Run Results", "MOIC", r.moic); kv("Run Results", "Payback (years)", r.payback.paybackYears);
  kv("Deal Inputs", "Effective Date", iso(eff));
  kv("Deal Inputs", "Slots Run", r.slots.length);
  if (d) {
    kv("Deal Inputs", "Use D&C Override", d.useDcOverride); kv("Deal Inputs", "D&C Override ($/ft)", d.dcOverride);
    kv("Deal Inputs", "Use Bid Override", d.useBidOverride); kv("Deal Inputs", "Bid Override ($/acre)", d.bidOverride);
    kv("Deal Inputs", "Use Carry Override", d.useCarryOverride); kv("Deal Inputs", "Carry Override (%)", d.carryOverridePct);
  }
  // Pricing: strip from the effective month to the month before each flat start, then flat.
  kv("Pricing", "Pricing Mode", g.pricingMode === "file" ? "Strip (price deck) then flat" : "Flat for the whole life");
  if (x.deck) kv("Pricing", "Price Deck Covers", `${iso(x.deck.firstMonth)} to ${iso(x.deck.lastMonth)}`);
  for (const [name, flatStart, flatPrice, base, unit] of [["Oil", g.oilFlatStartDate, g.oilPrice, g.baseOilPrice, "$/bbl"], ["Gas", g.gasFlatStartDate, g.gasPrice, g.baseGasPrice, "$/Mcf"]] as const) {
    if (g.pricingMode === "file") {
      const months = Math.max(0, flatStart - eff);
      kv("Pricing", `${name} Strip Months`, months);
      kv("Pricing", `${name} Strip Pricing`, months > 0 ? `${iso(eff)} to ${iso(flatStart - 1)}` : "none");
      kv("Pricing", `${name} Strip Shift (${unit})`, flatPrice - base);
      kv("Pricing", `${name} Flat Price (${unit})`, flatPrice);
      kv("Pricing", `${name} Flat From`, iso(flatStart));
      kv("Pricing", `${name} Base Price (${unit})`, base);
    } else kv("Pricing", `${name} Flat Price (${unit})`, flatPrice);
  }
  kv("Taxes", "Severance Mode", g.useSevTaxPct ? "Percent of revenue" : "Per unit");
  kv("Taxes", g.useSevTaxPct ? "Oil Severance (decimal)" : "Oil Severance ($/bbl)", g.oilSevTax);
  kv("Taxes", g.useSevTaxPct ? "Gas Severance (decimal)" : "Gas Severance ($/Mcf)", g.gasSevTax);
  kv("Taxes", "Ad Valorem (decimal of revenue)", g.adValTax);
  kv("Gas and NGL costs", "Method", g.gasCostMethod === "split_fees" ? "Split fees: G&P and gas LOE per WI wellhead Mcf, transport per WI residue Mcf, NGL T&F per WI recovered bbl; gas diff is basis to HH" : "Combined diff: gas diff includes GP&T; gas opex per residue Mcf; NGL opex per pre-recovery bbl");
  kv("NGL", "Ethane Mode", g.ethaneRec ? "Recover ethane" : "Reject ethane");
  kv("Dale and Promote", "Dale Initial Interest (decimal)", r.settings.daleInitialInterestPct);
  kv("Dale and Promote", "Promote Enabled", r.settings.promoteEnabled);
  kv("Dale and Promote", "Promote WI Reversion (decimal)", r.settings.promoteWiReversionPct);
  kv("Dale and Promote", "Promote Multiple", r.settings.promoteMultiple);
  out.push([""]);

  // NGL profiles actually used by the run's slots, with the recoveries that applied.
  out.push(["NGL PROFILES USED"], ["Profile", "Used By Slots", "Component", "Content", "Recover Case Recovery", "Reject Case Recovery", "Recovery Used", "Shrink Factor", "Price ($/gal)"]);
  const byProfile = new Map<string, typeof r.slots>();
  for (const s of r.slots) { const k = s.prepared.ngl.profileName; byProfile.set(k, [...(byProfile.get(k) ?? []), s]); }
  for (const [name, slots] of byProfile) {
    const n = slots[0].prepared.ngl, used = slots[0].ngl.recoveries;
    for (const c of NGL_COMPONENTS) out.push([name, slots.map((s) => s.prepared.slotId).join(" "), c, n.content[c], n.recoverEthane[c], n.rejectEthane[c], used[c], n.nglShrink[c], n.nglPrices[c]]);
  }
  out.push([""]);

  // Monthly strip prices the run used (deck plus any shift), effective month to the last strip month.
  out.push(["STRIP PRICING USED"]);
  const lastStrip = g.pricingMode === "file" ? Math.max(g.oilFlatStartDate, g.gasFlatStartDate) - 1 : eff - 1;
  if (lastStrip < eff) out.push(["No strip months: flat pricing from the effective date"]);
  else {
    out.push(["Month", "Oil ($/bbl)", "Oil Basis", "Gas ($/Mcf)", "Gas Basis"]);
    for (const m of r.deal.allRows) if (m.month >= eff && m.month <= lastStrip)
      out.push([iso(m.month), m.indexOilPrice, m.month < g.oilFlatStartDate ? "Strip" : "Flat", m.indexGasPrice, m.month < g.gasFlatStartDate ? "Strip" : "Flat"]);
  }
  out.push([""]);

  // Slot inputs as run, one row per slot, in the reference model's column names.
  out.push(["TC INPUTS USED FOR MODEL RUN"]);
  const cols: [string, (s: SlotInput) => unknown][] = [
    ["dale_promote", (s) => s.dalePromote], ["dale_unit_id", (s) => s.daleUnitId], ["dale_payout_group", (s) => s.dalePayoutGroup], ["dale_first_well_carry", (s) => s.daleFirstWellCarry],
    ["carry_enabled", (s) => s.carryEnabled], ["carry_wi_reversion_pct", (s) => s.carryWiReversionPct], ["carry_type", (s) => (s.carryType === "cost" ? "cost" : "wi_given_up")], ["seller_net_acres", (s) => s.sellerNetAcres ?? 0], ["slot_id", (s) => s.slotId], ["slot_name", (s) => s.slotName?.trim() || s.daleUnitId], ["tc_name", (s) => s.tcName],
    ["gross_wells", (s) => s.grossWells], ["net_acres", (s) => s.netAcres], ["unit_acres", (s) => s.unitAcres], ["use_calc_unit_acres", (s) => s.useCalcUnitAcres],
    ["pct_unitized", (s) => s.pctUnitized], ["drilling_spud_month", (s) => s.drillingSpudMonth], ["flowback_delay", (s) => s.flowbackDelay], ["net_revenue_interest", (s) => s.netRevenueInterest],
    ["lateral_length", (s) => s.lateralLength], ["dc_costs", (s) => s.dcCosts], ["tc_risk", (s) => s.tcRisk], ["bid_per_acre", (s) => s.bidPerAcre],
    ["oil_diff", (s) => s.oilDiff], ["gas_diff", (s) => s.gasDiff], ["oil_opex_bbl", (s) => s.oilOpexBbl], ["gas_opex_mcf", (s) => s.gasOpexMcf],
    ["ngl_opex", (s) => s.nglOpex], ["upstream_gp_fee", (s) => s.upstreamGpFee ?? 0], ["gas_transport_fee", (s) => s.gasTransportFee ?? 0], ["fixed_loe", (s) => s.fixedLoe], ["ngl_yield", (s) => s.nglYield],
    ["ngl_profile", (s) => r.slots.find((x) => x.prepared.slotId === s.slotId)?.prepared.ngl.profileName ?? ""],
  ];
  if (x.runInputs) { out.push(cols.map((c) => c[0])); for (const s of x.runInputs.slots) out.push(cols.map((c) => c[1](s))); }
  else out.push(["Not recorded for this run; run the model again to include the slot inputs"]);
  out.push([""]);

  out.push(["TYPE CURVE ASSUMPTIONS"], ["TC Assumptions", ...x.tcHeads.map((h) => h.unit)], ["Slot", ...x.tcHeads.map((h) => h.id)],
    ...x.tcRows.map((row) => (row.group ? [row.group] : [row.label, ...(row.values ?? [])])));
  return rows(out);
}

/**
 * Acreage trade: our acreage, then one row per package (and the total) with
 * both valuations, the ratios and the balancing figures on the trade's basis.
 */
export function tradeCsv(setup: TradeSetup, tr: TradeRows, valuation: TradeValuation, slots: readonly SlotInput[]): string {
  const { ours, oursBid, oursTarget, modeled, rows: rowsIn, total } = tr;
  const basis = setup.basis === "net" ? "net acres" : `NRI acres normalized to ${setup.refNri * 100}% NRI`;
  const target = `${Math.round(valuation.targetIrr * 1000) / 10}% IRR`;
  const out: unknown[][] = [
    ["Acreage trade", `basis: ${basis}`, `target: ${target}`, `valued ${valuation.ranAt}`],
    [],
    ["Our acreage", "Net acres", "NRI", "Acres on basis", "$ per acre", "Value", "% to trade"],
    ...setup.ours.map((r) => { const a = setup.basis === "net" ? r.netAcres : (r.netAcres * r.nri) / setup.refNri; return [r.name, r.netAcres, r.nri, a, r.pricePerAcre, a * r.pricePerAcre, rowPct(r, setup.pctTraded)]; }),
    ...(modeled ? [["Our acreage (modeled) at bid", modeled.netAcres, modeled.nri, modeled.acres, modeled.acres > 0 && modeled.bidValue !== null ? modeled.bidValue / modeled.acres : "", modeled.bidValue ?? "", modeledPct(setup)],
      [`Our acreage (modeled) at ${target}`, "", "", modeled.acres, modeled.acres > 0 && modeled.targetValue !== null ? modeled.targetValue / modeled.acres : "", modeled.targetValue ?? "", modeledPct(setup)],
      ["Total offered at bid", "", "", oursBid?.acres ?? "", oursBid?.pricePerAcre ?? "", oursBid?.value ?? ""],
      [`Total offered at ${target}`, "", "", oursTarget?.acres ?? "", oursTarget?.pricePerAcre ?? "", oursTarget?.value ?? ""]]
      : [["Total offered", "", "", ours.acres, ours.pricePerAcre, ours.value]]),
    ["Traded", "", "", ours.tradedAcres, ours.tradedPricePerAcre, ours.tradedValue, effectivePct(ours)],
    ["Cash boot (+ we pay, - they pay)", "", "", "", "", setup.cashBoot ?? 0],
    [],
    ["Package", "Their acres", "Value at bid", "$ per acre at bid", "Ratio at bid", `Value at ${target}`, `$ per acre at ${target}`, `Ratio at ${target}`,
      `Balancing on (${setup.valueMode === "bid" ? "bid" : target})`, "Cash to balance", "Gap after cash", "Our acres to balance", "Their acres at parity", "Effective ratio"],
    ...[...rowsIn, ...(total ? [total] : [])].map((r) => [r.name, r.acres, r.bidValue, r.bidPerAcre, r.bidRatio, r.targetValue, r.targetPerAcre, r.targetRatio, r.value, r.cashToBalance, r.gap, r.ourAcresToBalance, r.theirAcresAtParity, r.effectiveRatio]),
  ];
  const sm = tradeSummary(setup, tr, valuation, slots);
  const sl = (l: SummaryLine) => [l.name, Math.round(l.net * 100) / 100, Math.round(l.nri * 100) / 100, l.perAcre ?? "", l.value ?? ""];
  out.push([], ["Trade summary: trading", "Net acres", "NRI acres", "$ per acre", "Total value"], ...sm.trading.rows.map(sl), sl(sm.trading.available), ["% traded", "", "", "", sm.trading.pct], sl(sm.trading.traded),
    ["Trade ratio (their acres per one of ours)", sm.ratio ?? ""], sl(sm.trading.remaining),
    [], ["Trade summary: receiving (in fill order)", "Net acres", "NRI acres", "$ per acre", "Total value"], ...sm.receiving.rows.map((r, i) => sl({ ...r, name: `${i + 1}. ${r.name}` })), sl(sm.receiving.acquired),
    ...(sm.receiving.cash ? [["Cash (+ we pay, - they pay)", "", "", "", sm.receiving.cash]] : []), ...(sm.receiving.unspent > 0.5 ? [["Not covered by their packages", "", "", "", sm.receiving.unspent]] : []));
  const cur = gridCurrent(setup, tr);
  const grid = (title: string, g: { their: number[]; our: number[]; cells: number[][] }) =>
    [[], [title], ["Their $ per acre (down) / our $ per acre (across)", ...g.our], ...g.their.map((th, i) => [th, ...g.cells[i].map((c) => Math.round(c * 100) / 100)])];
  out.push(...grid("Ratio vs. price: their acres for 1 of ours", ratioGrid(setup, cur.theirPer, cur.ourPer)),
    ...grid(`Full trade, no cash: their acres for all ${Math.round((ours?.tradedAcres ?? 0) * 100) / 100} of ours`, fullTradeGrid(setup, cur.theirPer, cur.ourPer, ours?.tradedAcres ?? 0)));
  return rows(out);
}
