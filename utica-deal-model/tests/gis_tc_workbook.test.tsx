/**
 * The map's Type Curve Areas show base lateral and EURs from the owner's
 * type-curve workbook (the model's curve library), matched by TC number, never
 * the map file's own BASE_LL / OIL_EUR / GAS_EUR. TC 20's area uses the original
 * curve, not its V2. The shell hands the figures to the GIS library at start-up.
 */
import "global-jsdom/register";
import * as fs from "node:fs";
import React from "react";
import { render } from "@testing-library/react";
import { loadTypeCurveLibrary } from "../engine/index";
import { tcAreaCurveStats } from "../ui/adapters/tcAreaCurves";
import { setTcCurveStats, tcCurveStats, curveForTcNumber, popupSection, getLayer, tcAreaLabel } from "../gis/index";
import { AppShell } from "../ui/shell/AppShell";
import { curveEur } from "../ui/format/curveLabel";
import { deck } from "./adapters";

let failures = 0;
const check = (n: string, ok: boolean, d = "") => { console.log(`  ${ok ? "PASS" : "FAIL"}  ${n}${d ? "  (" + d + ")" : ""}`); if (!ok) failures++; };
console.log("\nType Curve Areas: figures from the workbook");

const lib = loadTypeCurveLibrary(JSON.parse(fs.readFileSync(new URL("../data/type_curve_library.json", import.meta.url), "utf8")));
const areas = JSON.parse(fs.readFileSync(new URL("../gis-data/layers/Utica_TC_Areas_09212026_EPSG4326.geojson", import.meta.url), "utf8")).features.map((f: any) => f.properties);
const def = getLayer("opt.tc_areas");
const row = (p: any, label: string) => popupSection(def, p).rows.find((r) => r.label === label)?.value;

// Before the shell hands anything in, the rows say n/a: they never fall back to the map file.
setTcCurveStats(new Map());
const a8 = areas.find((p: any) => p.TC_NUMBER === 8);
check("with no workbook figures the rows read n/a, not the map file's numbers", row(a8, "Base lateral (workbook)") === "n/a" && row(a8, "Gas EUR (workbook, raw)") === "n/a");
check("with no workbook figures a map label is the bare TC number", def.label?.derive?.(a8) === "8");
check("the map file's BASE_LL, OIL_EUR and GAS_EUR are not popup rows", !def.popup.fields.some((f) => ["BASE_LL", "OIL_EUR", "GAS_EUR"].includes(f.key)));

// The shell computes them from the library the model runs on.
render(<AppShell data={{ typeCurves: lib, priceDeck: deck }} restoreDraft={false} initialModule="deal" />);
check("the shell hands the figures to the map at start-up: every area has its curve", areas.every((p: any) => tcCurveStats(p.TC_NUMBER)), `${areas.filter((p: any) => tcCurveStats(p.TC_NUMBER)).length} of ${areas.length}`);
check("TC 20's area is the original curve, not V2", tcCurveStats(20)?.curveName === "20_core_lean_condensate_s" && curveForTcNumber(["20_core_lean_condensate_s_v2", "20_core_lean_condensate_s"], 20) === "20_core_lean_condensate_s");

const exp = (n: number) => { const name = curveForTcNumber([...lib.keys()], n)!; const c = lib.get(name)!; return { c, e: curveEur(c) }; };
const fmt0 = (v: number) => Math.round(v).toLocaleString("en-US");
const bad = areas.filter((p: any) => {
  const { c, e } = exp(p.TC_NUMBER);
  return row(p, "Base lateral (workbook)") !== `${fmt0(c.baseLateral)} ft` || !row(p, "Gas EUR (workbook, raw)")!.startsWith(`${fmt0(e.gasPerFt)} Mcf/ft`) || !row(p, "Oil EUR (workbook)")!.startsWith(`${e.oilPerFt.toFixed(1)} bbl/ft`);
}).map((p: any) => p.TC_NUMBER);
check("every area's base lateral and EURs are its workbook curve's", bad.length === 0, bad.join(", ") || "TC 1-30");
// Where the map file disagrees, the popup shows the workbook.
const a24 = areas.find((p: any) => p.TC_NUMBER === 24), a7 = areas.find((p: any) => p.TC_NUMBER === 7);
check("where the map file differs, the workbook wins (TC 8: 15,000 ft not 10; TC 7: 10,000 ft not 15; TC 24 oil 10.9 bbl/ft not 164)",
  row(a8, "Base lateral (workbook)") === "15,000 ft" && a8.BASE_LL === 10 && row(a7, "Base lateral (workbook)") === "10,000 ft" && a7.BASE_LL === 15 && row(a24, "Oil EUR (workbook)")!.startsWith("10.9 bbl/ft") && a24.OIL_EUR === 164,
  `${row(a8, "Base lateral (workbook)")} / ${row(a7, "Base lateral (workbook)")} / ${row(a24, "Oil EUR (workbook)")}`);
// ---- map labels ----
const lab = (p: any) => def.label!.derive!(p);
const badLabel = areas.filter((p: any) => {
  const { c, e } = exp(p.TC_NUMBER);
  const ll = c.baseLateral % 1000 === 0 ? `${c.baseLateral / 1000}k ft` : `${(c.baseLateral / 1000).toFixed(1)}k ft`;
  return lab(p) !== `${p.TC_NUMBER} · ${ll} · ${e.oilPerFt.toFixed(1)} bbl/ft · ${fmt0(e.gasPerFt)} Mcf/ft`;
}).map((p: any) => p.TC_NUMBER);
check("every area's map label is its TC number, workbook base lateral and EURs per foot", def.label?.derive === tcAreaLabel && badLabel.length === 0, badLabel.join(", ") || lab(areas.find((p: any) => p.TC_NUMBER === 20)));
check("labels use the workbook where the map file differs (TC 8: 15k ft; TC 24: 10.9 bbl/ft, not 164)", lab(a8).startsWith("8 · 15k ft") && lab(a24).includes("10.9 bbl/ft") && !lab(a24).includes("164"), `${lab(a8)} | ${lab(a24)}`);
check("the popup names the model curve for the area", row(areas.find((p: any) => p.TC_NUMBER === 20), "Model type curve") === "20_core_lean_condensate_s");

if (failures) { console.error(`\n${failures} check(s) failed`); process.exit(1); }
console.log("  Type Curve Areas from the workbook: all checks passed");
process.exit(0);
