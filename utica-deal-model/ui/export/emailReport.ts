/**
 * "Download for export": one HTML document of the deal's headline numbers for
 * pasting into an email. Email clients drop <style> blocks, classes and inline
 * SVG, so tables carry every style inline (they paste as real, editable tables)
 * and the charts (sensitivity heatmaps, scenario matrix) are PNG images drawn
 * from the app's own chart components, in the light theme whatever the screen
 * uses. Nothing is recomputed: every value comes from the last run and the
 * sensitivities already generated for it.
 */
import React from "react";
import { createRoot } from "react-dom/client";
import type { DealResult, PeriodTable, FullCycleSummary, EngineData } from "../../engine/index";
import { buildCarryTables, type CarryTables, type TextTable } from "../adapters/carryValueTables";
import { buildTradeReport, type TradeReportTables } from "../adapters/acreageTrade";
import { calcSlotEur, dealSummary, monthToIso, SCENARIO_DC_STEP } from "../../engine/index";
import type { AppState } from "../state/types";
import { Heatmap } from "../charts/Heatmap";
import { ScenarioMatrix } from "../charts/ScenarioMatrix";
import { CumulativeFcfChart, ProductionChart } from "../charts/TimeCharts";
import { dealChartProps } from "../charts/DealCharts";
import { buildQuarterAnnualTable } from "../adapters/periodTables";
import { currentSensitivities } from "../adapters/sensitivityState";
import { buildTcAssumptions } from "../adapters/tcAssumptions";
import { slotNames } from "../format/slotName";
import { PERIOD_GROUPS, fmtPeriodValue, shortLabel } from "../components/PeriodTableView";
import type { TcAssumptionRow } from "../format/csv";
import { fmtNumber, fmtPct, fmtMultiple, fmtMonth, fmtThousands, fmtTimestamp } from "../format/format";

// ---------------------------------------------------------------------------
// The document (pure: no DOM, testable in Node)
// ---------------------------------------------------------------------------
export interface ReportImage { title: string; src: string | null; width: number }
export interface ReportSection { title: string; caption?: string; images: ReportImage[] }
export interface EmailReportModel {
  dealName: string; effectiveDate: string; ranAt: string | null; exportedAt: Date;
  summary: [string, string, string?][];
  tc: { heads: { id: number; unit: string }[]; rows: TcAssumptionRow[] };
  quarterly: PeriodTable;
  /** First annual column of the quarterly-and-annual table (a vertical rule is drawn before it). */
  quarterlySplitAt?: number;
  /** Cumulative FCF and production, as on the Sensitivities tab's Charts section. */
  charts: ReportImage[];
  sensitivities: ReportSection[];
  /** Carry value per net acre and, when generated, the bid each carry is worth (text tables). */
  carry?: CarryTables | null;
  /** Acreage trade tables, when packages were valued for the current inputs. */
  trade?: TradeReportTables | null;
  notGenerated: string[];
}

/** Literal colors: an email cannot read the page's CSS variables. Each is the light theme's value of a token in styles.css (ui_theme checks). */
const C = { ink: "#15171A", muted: "#57585A", line: "#E1E1E1", head: "#3A485C", headText: "#F1F1F1", accent: "#8AABCC", group: "#2E4D6A", zebra: "#F8F8F8" };
const FONT = "Arial, Helvetica, sans-serif";
const esc = (s: unknown) => String(s ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
const splitRule = `;border-left:2px solid ${C.accent}`;
const th = (s: string, left = false, split = false) => `<th style="background:${C.head};color:${C.headText};font:600 12px ${FONT};padding:6px 10px;text-align:${left ? "left" : "right"};border-bottom:2px solid ${C.accent};white-space:nowrap${split ? splitRule : ""}">${esc(s)}</th>`;
const td = (s: string, opts: { left?: boolean; bold?: boolean; italic?: boolean; bg?: string; color?: string; indent?: boolean; split?: boolean } = {}) =>
  `<td style="font:${opts.italic ? "italic " : ""}${opts.bold ? 600 : 400} 12px ${FONT};color:${opts.color ?? C.ink};padding:4px 10px${opts.indent ? " 4px 20px" : ""};text-align:${opts.left ? "left" : "right"};border-bottom:1px solid ${C.line};white-space:nowrap${opts.bg ? `;background:${opts.bg}` : ""}${opts.split ? splitRule : ""}">${esc(s)}</td>`;
const table = (inner: string) => `<table cellpadding="0" cellspacing="0" border="0" style="border-collapse:collapse;border:1px solid ${C.line};margin:0 0 18px 0">${inner}</table>`;
const h2 = (s: string) => `<h2 style="font:700 16px ${FONT};color:${C.ink};margin:22px 0 4px 0">${esc(s)}</h2>`;
const note = (s: string) => `<p style="font:400 12px ${FONT};color:${C.muted};margin:0 0 8px 0">${esc(s)}</p>`;

export function emailReportHtml(m: EmailReportModel): string {
  const parts: string[] = [];
  parts.push(`<h1 style="font:700 22px ${FONT};color:${C.ink};margin:0 0 2px 0">${esc(m.dealName || "Utica deal")}</h1>`);
  parts.push(note(`Effective ${fmtMonth(m.effectiveDate)} · model run ${m.ranAt ? fmtTimestamp(new Date(m.ranAt)) : "time not recorded"} · exported ${fmtTimestamp(m.exportedAt)}`));

  // Headline returns and deal stats: one header row, one value row.
  parts.push(h2("Summary"));
  parts.push(table(`<tr>${m.summary.map(([k]) => th(k)).join("")}</tr><tr>${m.summary.map(([, v, sub]) => `<td style="font:700 15px ${FONT};color:${C.ink};padding:6px 10px;text-align:right;border-bottom:1px solid ${C.line};white-space:nowrap">${esc(v)}${sub ? `<div style="font:400 11px ${FONT};color:${C.muted}">${esc(sub)}</div>` : ""}</td>`).join("")}</tr>`));

  parts.push(h2("Type curve assumptions"));
  parts.push(table(`<tr>${th("TC Assumptions", true)}${m.tc.heads.map((h) => th(h.unit)).join("")}</tr>` + m.tc.rows.map((r, i) =>
    r.group ? `<tr>${td(r.group, { left: true, bold: true, color: C.group })}${m.tc.heads.map(() => td("")).join("")}</tr>`
      : `<tr>${td(r.label!, { left: true, bg: i % 2 ? C.zebra : undefined })}${r.values!.map((v) => td(r.show!(v), { bg: i % 2 ? C.zebra : undefined })).join("")}</tr>`).join("")));

  parts.push(h2("Quarterly and annual output ($ in thousands)"));
  const q = m.quarterly, sp = (i: number) => i === m.quarterlySplitAt;
  parts.push(table(`<tr>${th("$ in thousands", true)}${q.columns.map((c, i) => th(c.label, false, sp(i))).join("")}</tr>` + PERIOD_GROUPS.map((g) =>
    `<tr>${td(g.title, { left: true, bold: true, color: C.group })}${q.columns.map((_, i) => td("", { split: sp(i) })).join("")}</tr>` + g.rows.map((metric) => {
      const bold = g.bold?.includes(metric), italic = g.italic?.includes(metric);
      return `<tr>${td(shortLabel(metric), { left: true, indent: true, bold, italic })}${q.values[metric].map((v, i) => td(fmtPeriodValue(metric, v), { bold, italic, split: sp(i) })).join("")}</tr>`;
    }).join("")).join("")));

  if (m.charts.length) {
    parts.push(h2("Cash flow and production"));
    for (const img of m.charts) parts.push(`<div style="margin:0 0 12px 0">${img.src
      ? `<img src="${img.src}" width="${img.width}" alt="${esc(img.title)}" style="display:block;border:1px solid ${C.line};width:${img.width}px;height:auto">`
      : note(`${img.title}: picture could not be drawn in this browser`)}</div>`);
  }

  if (m.sensitivities.length) {
    parts.push(h2("Sensitivities"));
    for (const s of m.sensitivities) {
      parts.push(`<h3 style="font:700 13px ${FONT};color:${C.ink};margin:14px 0 2px 0">${esc(s.title)}</h3>`);
      if (s.caption) parts.push(note(s.caption));
      // IRR and MOIC side by side in one row (two HEATMAP_WIDTH pictures fit the report's 1,100 px body).
      parts.push(`<table cellpadding="0" cellspacing="0" border="0" style="border-collapse:collapse;margin:0 0 10px 0"><tr>${s.images.map((img, i) =>
        `<td style="vertical-align:top;padding:0 ${i < s.images.length - 1 ? 12 : 0}px 10px 0"><div style="font:600 12px ${FONT};color:${C.muted};margin:0 0 4px 0">${esc(img.title)}</div>${img.src
          ? `<img src="${img.src}" width="${img.width}" alt="${esc(`${s.title} ${img.title}`)}" style="display:block;border:1px solid ${C.line};width:${img.width}px;height:auto">`
          : note("(picture could not be drawn in this browser)")}</td>`).join("")}</tr></table>`);
    }
  }
  if (m.carry) {
    // First column left-aligned (the row label), numbers right-aligned, zebra rows, as on the page.
    const textTable = (t: TextTable) => table(`<tr>${t.head.map((h, i) => th(h, i === 0)).join("")}</tr>` +
      t.rows.map((row, ri) => `<tr>${row.map((cell, ci) => td(cell, { left: ci === 0, bg: ri % 2 ? C.zebra : undefined })).join("")}</tr>`).join(""));
    parts.push(h2("Carry value per net acre"));
    parts.push(note(m.carry.note));
    parts.push(textTable(m.carry.value));
    parts.push(textTable(m.carry.match));
    if (m.carry.equivalent) {
      parts.push(`<h3 style="font:700 13px ${FONT};color:${C.ink};margin:14px 0 2px 0">Carry vs. $/acre: the bid each carry is worth</h3>`);
      parts.push(note("At base D&C, each carry level's IRR from the Carry table and the $/acre bid with the same IRR from the $/Acre table (straight-line between its levels)."));
      parts.push(textTable(m.carry.equivalent));
    }
  }
  if (m.trade) {
    const textTable = (t: TextTable) => table(`<tr>${t.head.map((h, i) => th(h, i === 0)).join("")}</tr>` +
      t.rows.map((row, ri) => `<tr>${row.map((cell, ci) => td(cell, { left: ci === 0, bg: ri % 2 ? C.zebra : undefined })).join("")}</tr>`).join(""));
    parts.push(h2("Acreage trade"));
    parts.push(note(m.trade.note));
    parts.push(`<h3 style="font:700 13px ${FONT};color:${C.ink};margin:14px 0 2px 0">Trade summary</h3>`);
    parts.push(note("NRI acres are net acres x NRI. Our traded value buys their packages in the order listed, each at its own $/acre, filling one before the next."));
    parts.push(textTable(m.trade.summary.trading));
    parts.push(textTable(m.trade.summary.receiving));
    parts.push(textTable(m.trade.ours));
    parts.push(textTable(m.trade.ratios));
    parts.push(textTable(m.trade.balance));
    parts.push(textTable(m.trade.returns));
    for (const g of [m.trade.ratioGrid, m.trade.fullTrade]) {
      parts.push(`<h3 style="font:700 13px ${FONT};color:${C.ink};margin:14px 0 2px 0">${esc(g.title)}</h3>`);
      parts.push(note(g.note));
      parts.push(textTable(g.table));
    }
  }
  if (m.notGenerated.length) parts.push(note(`Not included because they were not generated for this run: ${m.notGenerated.join("; ")}. Generate them on the Sensitivities tab, then export again.`));

  const body = `<div style="max-width:1100px;padding:16px;background:#FFFFFF;color:${C.ink};font-family:${FONT}">${parts.join("\n")}</div>`;
  return `<!doctype html>\n<html><head><meta charset="utf-8"><title>${esc(m.dealName || "Utica deal")} export</title></head><body style="margin:0;background:#FFFFFF">\n${body}\n</body></html>\n`;
}

// ---------------------------------------------------------------------------
// Assembling the model from app state
// ---------------------------------------------------------------------------
/** Display widths in the email (px): close to the charts' drawn size, so their labels stay readable. */
const HEATMAP_WIDTH = 540, SCENARIO_WIDTH = 900, CHART_WIDTH = 900;
/** Heatmap cells in the email are narrower than on the page (58 vs 76 px), so two fit side by side at 540 px with text near 10 px. */
const HEATMAP_CELL = 58;
/** PNG pixels per display pixel: sharp on high-density screens without a very large file. */
const PIXEL_RATIO = 1.5;

/** Draws one chart element to a PNG data URL, or null when this browser cannot. */
export type ChartRenderer = (el: React.ReactElement, displayWidth: number) => Promise<string | null>;

/** `data` (the curve library and price deck) lets the carry value tables be included; without it they are left out. */
export async function buildEmailReport(state: AppState, render: ChartRenderer = renderChartToPng, now = new Date(), data?: EngineData): Promise<string> {
  const r = state.results.base as DealResult;
  const s = dealSummary(r);
  const perSlot = state.results.fullCycle as Record<number, FullCycleSummary | null> | null;
  const summary: [string, string, string?][] = [
    ["IRR", fmtPct(r.irr, 1)], ["MOIC", fmtMultiple(r.moic)],
    ["Net acres", fmtNumber(s.totalNetAcres, 1)], ["Acquisition", fmtThousands(s.totalAcquisition, 0), `${fmtNumber(s.blendedBidPerAcre, 0, "$")} per acre`],
    ["Gross / net wells", `${fmtNumber(s.grossWells, 1)} / ${fmtNumber(s.netWells, 2)}`], ["D&C, full life", fmtThousands(s.totalDncCapex, 0)],
    ["Payback", r.payback.paybackYears === null ? "N/A" : `${r.payback.paybackYears.toFixed(1)} yrs`],
  ];
  const qa = buildQuarterAnnualTable(r);
  const cp = dealChartProps(r, state.ui);
  const charts: ReportImage[] = [
    { title: "Cumulative free cash flow", src: await render(React.createElement(CumulativeFcfChart, cp.cum), CHART_WIDTH), width: CHART_WIDTH },
    { title: "Net production", src: await render(React.createElement(ProductionChart, cp.prod), CHART_WIDTH), width: CHART_WIDTH },
  ];
  const sens = currentSensitivities(state);
  const sections: ReportSection[] = [];
  const notGenerated: string[] = [];
  for (const { spec, grid } of sens?.grids ?? []) {
    if (!grid) { notGenerated.push(spec.title); continue; }
    const reverseY = Boolean(spec.forcing);
    sections.push({ title: spec.title, caption: spec.caption, images: [
      { title: "IRR", src: await render(React.createElement(Heatmap, { grid, metric: "irr", title: "IRR", reverseY, cellWidth: HEATMAP_CELL }), HEATMAP_WIDTH), width: HEATMAP_WIDTH },
      { title: "MOIC", src: await render(React.createElement(Heatmap, { grid, metric: "moic", title: "MOIC", reverseY, cellWidth: HEATMAP_CELL }), HEATMAP_WIDTH), width: HEATMAP_WIDTH },
    ] });
  }
  if (sens?.scenario) {
    const sc = sens.scenario;
    sections.push({ title: `Scenario matrix: IRR vs $/acre bid`, caption: `Color = D&C at base ±$${SCENARIO_DC_STEP.toFixed(0)}/ft, size = TC risk 80/100/120%, pricing ±$5 oil / ±$0.25 gas.`, images: [
      { title: "IRR by bid", src: await render(React.createElement(ScenarioMatrix, { points: sc.points, dcLabels: sc.dcLabels, pricingLabels: sc.pricingLabels, baseBid: sens.bases.baseBid, baseTcRisk: sens.bases.baseTcRisk }), SCENARIO_WIDTH), width: SCENARIO_WIDTH },
    ] });
  } else if (sens) notGenerated.push("Scenario matrix");

  return emailReportHtml({
    dealName: state.ui.opportunityName, effectiveDate: monthToIso(r.settings.effectiveDate), ranAt: state.results.ranAt, exportedAt: now,
    summary, tc: buildTcAssumptions(r, calcSlotEur(r), perSlot, slotNames(state.inputs.slots)), quarterly: qa.table, quarterlySplitAt: qa.splitAt, charts, sensitivities: sections,
    carry: data ? buildCarryTables(state, data) : null, trade: buildTradeReport(state), notGenerated,
  });
}

// ---------------------------------------------------------------------------
// Charts to PNG (browser only)
// ---------------------------------------------------------------------------
const STYLE_PROPS = ["fill", "stroke", "stroke-width", "stroke-dasharray", "opacity", "fill-opacity", "stroke-opacity", "stop-color", "stop-opacity", "font-family", "font-size", "font-weight", "font-style", "text-anchor", "dominant-baseline", "letter-spacing"];
const COLOR_PROPS = new Set(["fill", "stroke", "stop-color"]);

/**
 * Renders a chart component off-screen, copies its computed styles onto the SVG
 * (so the picture no longer depends on the page's CSS variables), and draws it
 * to a canvas at PIXEL_RATIO times its display size. The light theme is applied only for the
 * synchronous moment the styles are read, so the screen never changes theme.
 */
export const renderChartToPng: ChartRenderer = async (el, displayWidth) => {
  if (typeof document === "undefined") return null;
  const canvasProbe = document.createElement("canvas").getContext?.("2d");
  if (!canvasProbe) return null;
  const host = document.createElement("div");
  host.setAttribute("aria-hidden", "true");
  host.style.cssText = `position:fixed;left:-20000px;top:0;width:${displayWidth}px;pointer-events:none`;
  document.body.appendChild(host);
  const root = createRoot(host);
  try {
    root.render(el);
    let svg: SVGSVGElement | null = null;
    for (let i = 0; i < 20 && !svg; i++) { await new Promise((res) => setTimeout(res, 0)); svg = host.querySelector("svg"); }
    if (!svg) return null;
    const html = document.documentElement, prevTheme = html.getAttribute("data-theme");
    html.setAttribute("data-theme", "light");
    let markup = "", vbW = 0, vbH = 0;
    try {
      const clone = svg.cloneNode(true) as SVGSVGElement;
      const live = [svg, ...svg.querySelectorAll("*")], copy = [clone, ...clone.querySelectorAll("*")];
      live.forEach((node, i) => {
        const cs = getComputedStyle(node), out = copy[i] as SVGElement;
        out.removeAttribute("class");
        const style: string[] = [];
        for (const p of STYLE_PROPS) {
          let v = cs.getPropertyValue(p);
          if (!v) continue;
          // A paint server reference (a gradient) stays a reference, by fragment, so it still resolves inside the image.
          const ref = /url\(\s*["']?[^"')]*?(#[^"')]+)["']?\s*\)/.exec(v);
          if (ref) v = `url(${ref[1]})`;
          else if (COLOR_PROPS.has(p) && v !== "none") { canvasProbe.fillStyle = "#000"; canvasProbe.fillStyle = v; v = String(canvasProbe.fillStyle); }
          style.push(`${p}:${v}`);
        }
        out.setAttribute("style", style.join(";"));
        for (const attr of ["fill", "stroke"]) { const a = out.getAttribute(attr); if (a && a.includes("var(")) out.removeAttribute(attr); }
      });
      const vb = svg.viewBox.baseVal; vbW = vb?.width || svg.clientWidth || displayWidth; vbH = vb?.height || svg.clientHeight || displayWidth * 0.6;
      clone.setAttribute("xmlns", "http://www.w3.org/2000/svg");
      clone.setAttribute("width", String(vbW)); clone.setAttribute("height", String(vbH));
      markup = new XMLSerializer().serializeToString(clone);
    } finally {
      if (prevTheme === null) html.removeAttribute("data-theme"); else html.setAttribute("data-theme", prevTheme);
    }
    const img = new Image();
    const loaded = new Promise<boolean>((res) => { img.onload = () => res(true); img.onerror = () => res(false); });
    img.src = "data:image/svg+xml;charset=utf-8," + encodeURIComponent(markup);
    if (!(await loaded)) return null;
    const scale = (displayWidth * PIXEL_RATIO) / vbW;
    const canvas = document.createElement("canvas");
    canvas.width = Math.round(vbW * scale); canvas.height = Math.round(vbH * scale);
    const ctx = canvas.getContext("2d")!;
    ctx.fillStyle = "#FFFFFF"; ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
    return canvas.toDataURL("image/png");
  } catch { return null; }
  finally { root.unmount(); host.remove(); }
};
