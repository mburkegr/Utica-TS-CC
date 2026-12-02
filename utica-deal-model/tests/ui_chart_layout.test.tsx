/**
 * Chart layout fixes. The cumulative FCF chart's title and its payback label sit
 * on separate rows above the plot, so they never overlap; the payback label
 * stays inside the chart when payback falls near either end. The scenario
 * matrix's TC-risk legend ends inside the chart instead of running off the
 * right edge.
 */
import "global-jsdom/register";
import React from "react";
import { render, cleanup } from "@testing-library/react";
import { CumulativeFcfChart, ProductionChart } from "../ui/charts/TimeCharts";
import { ScenarioMatrix } from "../ui/charts/ScenarioMatrix";
import type { ScenarioPoint } from "../engine/index";

let failures = 0;
const check = (n: string, ok: boolean, d = "") => { console.log(`  ${ok ? "PASS" : "FAIL"}  ${n}${d ? "  (" + d + ")" : ""}`); if (!ok) failures++; };
const num = (el: Element | null, a: string) => Number(el?.getAttribute(a));

console.log("\nChart layout");
// 120 months of cumulative FCF starting Jan 2027, turning positive around month 36.
const m0 = 2027 * 12;
const series = Array.from({ length: 120 }, (_, i) => ({ month: m0 + i, cumulativeFcfK: i < 18 ? -1900 : -1900 + (i - 18) * 40 }));
const day = (m: number) => Math.floor(Date.UTC(Math.floor(m / 12), m % 12, 1) / 86400000);

render(<CumulativeFcfChart series={series as any} paybackDay={day(m0 + 37)} paybackYears={3.1} spuds={[{ month: m0 + 17, grossWells: 3 }]} />);
const title = document.querySelector('[data-testid="fcf-title"]'), label = document.querySelector('[data-testid="payback-label"]');
const plotTop = Math.min(...[...document.querySelectorAll("svg.tchart line")].map((l) => Math.min(num(l, "y1"), num(l, "y2"))));
check("title and payback label are on different rows, at least one line apart", !!title && !!label && num(label, "y") - num(title, "y") >= 20, `title y ${num(title, "y")}, payback y ${num(label, "y")}`);
check("the payback label sits above the plot area, not inside it", num(label, "y") < plotTop, `label y ${num(label, "y")}, plot top ${plotTop}`);
cleanup();

render(<CumulativeFcfChart series={series as any} paybackDay={day(m0 + 1)} paybackYears={0.1} spuds={[]} />);
const early = document.querySelector('[data-testid="payback-label"]');
check("a payback near the left edge keeps its label inside the chart", num(early, "x") - 140 >= 64, `label centre x ${num(early, "x")}`);
cleanup();

// Production chart: NGL is labelled plainly, without "theoretical", in both views.
const prodSeries = Array.from({ length: 24 }, (_, i) => ({ month: m0 + i, oilMcfePerDay: 900, nglMcfePerDay: 400, residueGasMcfePerDay: 2000, totalMcfePerDay: 3300 }));
for (const view of ["stacked", "split"] as const) {
  render(<ProductionChart series={prodSeries as any} view={view} />);
  const txt = document.querySelector('svg[aria-label="Net production profile"]')?.textContent ?? "";
  check(`production chart (${view}) says NGL, not "theoretical"`, /NGL/.test(txt) && !/theoretical/i.test(txt), view === "stacked" ? txt.slice(0, 60) : "legend");
  cleanup();
}

// No user-facing text says "theoretical" (the owner's call): every string in ui/ and the engine's
// report labels, comments stripped. Field names such as theoreticalNglBblPerFt are code, not text.
{
  const fs = await import("node:fs"), path = await import("node:path");
  const root = path.join(path.dirname(new URL(import.meta.url).pathname), "..");
  const walk = (d: string): string[] => fs.readdirSync(d).flatMap((f) => { const q = path.join(d, f); return fs.statSync(q).isDirectory() ? walk(q) : /\.(ts|tsx)$/.test(f) ? [q] : []; });
  const files = [...walk(path.join(root, "ui")), path.join(root, "engine", "reporting.ts")];
  const hits = files.flatMap((f) => {
    const code = fs.readFileSync(f, "utf8").replace(/\/\*[\s\S]*?\*\//g, "").replace(/(^|[^:"'`])\/\/.*$/gm, "$1");
    return [...code.matchAll(/[Tt]heoretical(?![A-Za-z])/g)].map(() => path.relative(root, f));
  });
  check('no label, note or header says "theoretical"', hits.length === 0, hits.join(", ") || `${files.length} files scanned`);
}

// Scenario matrix: three pricing panels x D&C x TC risk x seven bids.
const points: ScenarioPoint[] = [];
for (const pricingCase of ["Downside", "Base", "Upside"] as const) for (const dcCase of ["Low", "Base", "High"] as const) for (const tcRisk of [0.8, 1.0, 1.2])
  for (let k = 0; k < 7; k++) points.push({ pricingCase, oilPrice: 70, gasPrice: 3.75, dcCase, dcValue: 700, tcRisk, bid: 7500 + 500 * k, irr: 0.1 + 0.05 * tcRisk, moic: 1.8 } as ScenarioPoint);
render(<ScenarioMatrix points={points} dcLabels={{ Low: "Low ($650/ft)", Base: "Base ($700/ft)", High: "High ($750/ft)" }} pricingLabels={{ Downside: "Downside", Base: "Base", Upside: "Upside" }} baseBid={9000} baseTcRisk={1} />);
const svg = document.querySelector("svg.scatter")!;
const width = Number(svg.getAttribute("viewBox")!.split(" ")[2]);
const texts = [...svg.querySelectorAll("text")];
const tc120 = texts.find((t) => /TC 120%/.test(t.textContent ?? ""))!;
const est = (t: Element) => num(t, "x") + (t.textContent ?? "").length * 7;   // ~7 px per character at 12 px
check("the TC 120% legend label ends inside the chart", !!tc120 && est(tc120) <= width, `ends near ${est(tc120)} of ${width}`);
const tcCircles = [...svg.querySelectorAll("circle")].filter((c) => c.getAttribute("fill") === "var(--muted)");
check("all three TC legend markers are inside the chart", tcCircles.length === 3 && tcCircles.every((c) => num(c, "cx") + num(c, "r") <= width), tcCircles.map((c) => num(c, "cx")).join(", "));
const dcLegend = texts.filter((t) => /\(\$\d+\/ft\)/.test(t.textContent ?? ""));
check("the TC legend starts to the right of the D&C legend (no overlap)", dcLegend.length === 3 && Math.max(...dcLegend.map(est)) < Math.min(...tcCircles.map((c) => num(c, "cx") - num(c, "r"))), `D&C ends ~${Math.max(...dcLegend.map(est))}, TC starts ${Math.min(...tcCircles.map((c) => num(c, "cx") - num(c, "r")))}`);

console.log(failures ? `\n${failures} chart layout check(s) FAILED` : "\nChart layout: all checks passed");
process.exit(failures ? 1 : 0);
