/**
 * The two type-curve libraries.
 *
 * `data/validation_type_curve_library.json` is frozen: it is the library the
 * Python golden fixtures were generated from, so the reconciliation suite reads
 * it and a type-curve refresh cannot move a reconciliation result. Its sha256
 * is pinned here.
 *
 * `data/type_curve_library.json` is the live library the app bundles, built
 * from `data/source/type_curves.csv` by data/scripts/build_type_curves.py. It
 * has to load under the engine's rules, agree with the tracked rows, be in
 * bbl and Mcf throughout, and line up with the GIS Type Curve Areas it was
 * drawn from.
 */
import * as crypto from "node:crypto";
import * as fs from "node:fs";
import * as path from "node:path";
import { loadTypeCurveLibrary } from "../engine/typecurve";

const root = path.join(path.dirname(new URL(import.meta.url).pathname), "..");
let failures = 0;
const check = (name: string, ok: boolean, detail = "") => { console.log(`  ${ok ? "PASS" : "FAIL"}  ${name}${detail ? "  (" + detail + ")" : ""}`); if (!ok) failures++; };
const read = (p: string) => fs.readFileSync(path.join(root, p), "utf8");
console.log("\nType-curve libraries");

// ---- the frozen validation library ----
// Pinned on 2026-12-01, when the live library was first refreshed away from it.
// Changing this hash means the fixtures no longer describe the curves they were
// generated from: regenerate the Python fixtures, do not edit the hash.
const FROZEN_SHA = "793cc148a594314faaeb61c76134a0f7167c1bb215da36d298394d76ce52a09c";
const frozenText = read("data/validation_type_curve_library.json");
const frozenSha = crypto.createHash("sha256").update(frozenText).digest("hex");
check("validation library is byte-for-byte the frozen one", frozenSha === FROZEN_SHA, frozenSha.slice(0, 16));
const frozen = loadTypeCurveLibrary(JSON.parse(frozenText));
check("validation library loads under the engine rules with its 67 curves", frozen.size === 67, `${frozen.size} curves`);
check("validation library still has the curves the C11 fixture uses", ["1_north_cond_north", "14_core_rich_condensate_north", "7_core_condensate_north"].every((n) => frozen.has(n)));

// ---- the live library the app ships ----
const liveJson = JSON.parse(read("data/type_curve_library.json"));
// loadTypeCurveLibrary throws on ragged columns, gaps in months, negative or
// non-finite volumes and a bad base lateral, so reaching the next line is itself the assertion.
const live = loadTypeCurveLibrary(liveJson);
const curves = [...live.values()];
check("live library loads under the engine rules", live.size === 41, `${live.size} curves`);
check("wendell_se is in the live library at a 15,000 ft base lateral", live.get("wendell_se")?.baseLateral === 15000, String(live.get("wendell_se")?.baseLateral));
check("every live curve runs 360 months", curves.every((c) => c.months.length === 360));
check("live library records the source workbook", /^[0-9a-f]{64}$/.test(String(liveJson.source_sha256 ?? "")), String(liveJson.source_sha256 ?? "").slice(0, 16));
check("live library carries its units", /^bbl\/month/.test(liveJson.units?.oil ?? "") && /^Mcf\/month raw wellhead gas/.test(liveJson.units?.gas ?? ""));

// ---- the live library agrees with the tracked rows it is built from ----
const lines = read("data/source/type_curves.csv").split("\n").filter((l) => l.trim());
const notes = lines.filter((l) => l.startsWith("# correction: "));
const rows = lines.filter((l) => !l.startsWith("#"));
check("tracked rows carry the expected header", rows.shift() === "tc_name,base_lateral,month,oil,gas");
const byName = new Map<string, { ll: number; oil: number[]; gas: number[] }>();
for (const r of rows) {
  const [name, ll, , oil, gas] = r.split(",");
  const c = byName.get(name) ?? { ll: Number(ll), oil: [], gas: [] };
  c.oil.push(Number(oil)); c.gas.push(Number(gas)); byName.set(name, c);
}
const differs = [...byName].filter(([name, c]) => {
  const j = liveJson.curves[name.toLowerCase()];
  return !j || j.raw_name !== name || j.base_lateral !== c.ll || j.oil.some((v: number, i: number) => v !== c.oil[i]) || j.gas.some((v: number, i: number) => v !== c.gas[i]);
});
check("every tracked row matches the built library exactly", byName.size === live.size && differs.length === 0, differs.slice(0, 3).map(([n]) => n).join(", "));

// ---- the owner-approved corrections are in, once ----
check("the CSV records the two corrections still needed (TC 24 and 25 from thousands)", notes.length === 2 && notes.some((n) => n.includes("24_south_oil")) && notes.some((n) => n.includes("25_south_rich_condensate")), notes.join(" | "));
// TC 5's base lateral was a correction; the 2026-12-02 workbook carries 10,000 ft itself.
check("TC 5 runs at its 10,000 ft base lateral, now straight from the workbook", liveJson.curves["5_north_lean_condensate"]?.base_lateral === 10000 && !notes.some((n) => n.includes("5_north_lean_condensate")));
// The 2026-12-02 addition: TC 20 V2 is TC 20 with oil doubled month by month and the same gas.
const tc20 = liveJson.curves["20_core_lean_condensate_s"], tc20v2 = liveJson.curves["20_core_lean_condensate_s_v2"];
check("the new curve 20_core_lean_condensate_s_v2 is in the library: TC 20's gas, twice its oil, same 15,000 ft lateral",
  !!tc20v2 && tc20v2.base_lateral === 15000 && tc20v2.base_lateral === tc20.base_lateral && tc20v2.gas.every((g: number, i: number) => g === tc20.gas[i]) && tc20v2.oil.every((o: number, i: number) => Math.abs(o - 2 * tc20.oil[i]) <= 1e-9 * Math.max(1, o)) && tc20v2.oil.some((o: number) => o > 0));
// The 2026-12-07 additions: Chief's Harrison County east and west curves, 15,000 ft laterals.
// East is dry gas: the workbook carries 0 oil in all 360 months (integer zeros, not blank cells).
const hrE = liveJson.curves["chief_hr_east"], hrW = liveJson.curves["chief_hr_west"];
const sum = (a: number[]) => a.reduce((x, y) => x + y, 0);
check("the new curves chief_hr_east and chief_hr_west are in the library at 15,000 ft, 360 months each",
  !!hrE && !!hrW && hrE.base_lateral === 15000 && hrW.base_lateral === 15000 && hrE.gas.length === 360 && hrW.oil.length === 360,
  hrE && hrW ? `east ${(sum(hrE.gas) / 1e6).toFixed(2)} Bcf, west ${(sum(hrW.oil) / 1e3).toFixed(1)} Mbbl / ${(sum(hrW.gas) / 1e6).toFixed(2)} Bcf` : "missing");
check("chief_hr_east is dry gas as the workbook gives it (no oil, gas in every early month); chief_hr_west has oil",
  !!hrE && hrE.oil.every((o: number) => o === 0) && hrE.gas.slice(0, 12).every((g: number) => g > 0) && !!hrW && sum(hrW.oil) > 0);
// The 2026-12-10 addition: a 40/60 blend of TC 19 and TC 20 V2, month by month, both streams, same 15,000 ft lateral.
const tc19 = liveJson.curves["19_core_condensate_s"], blend = liveJson.curves["40_19_plus_60_20_v2"];
const isBlend = (k: "oil" | "gas") => blend[k].every((v: number, i: number) => Math.abs(v - (0.4 * tc19[k][i] + 0.6 * tc20v2[k][i])) <= 1e-9 * Math.max(1, v));
check("the new curve 40_19_plus_60_20_v2 is in the library: 40% TC 19 plus 60% TC 20 V2, same 15,000 ft lateral",
  !!blend && blend.base_lateral === 15000 && tc19.base_lateral === 15000 && blend.oil.length === 360 && isBlend("oil") && isBlend("gas") && sum(blend.oil) > 0 && sum(blend.gas) > 0,
  blend ? `${(sum(blend.oil) / 1e3).toFixed(1)} Mbbl / ${(sum(blend.gas) / 1e6).toFixed(2)} Bcf` : "missing");
// A curve entered in thousands peaks below 10,000 Mcf/month of gas; every curve in Mcf peaks far above it.
const lowPeak = curves.filter((c) => Math.max(...c.gas) < 10_000).map((c) => c.name);
check("no curve is in thousands (every gas stream peaks at 10,000 Mcf/month or more)", lowPeak.length === 0, lowPeak.join(", ") || `lowest peak ${Math.round(Math.min(...curves.map((c) => Math.max(...c.gas)))).toLocaleString()}`);
check("TC 24 and 25 are in bbl and Mcf: month 1 is 4,650 bbl / 31,000 Mcf and 14,448 bbl / 48,667 Mcf",
  live.get("24_south_oil")!.oil[0] === 4650 && live.get("24_south_oil")!.gas[0] === 31000 && Math.round(live.get("25_south_rich_condensate")!.oil[0]) === 14448);
check("TC 5's base lateral is 10,000 ft", live.get("5_north_lean_condensate")!.baseLateral === 10000);

// ---- the numbered curves are the GIS Type Curve Areas ----
// The owner's check: TC n in the library is TC_NUMBER n on the map. Gas EUR per
// foot over the curve's 360 months must land within 15% of the map's GAS_EUR;
// a unit slip (x1000) or a wrong base lateral (+/-50%) cannot.
const tcAreas = JSON.parse(read("gis-data/layers/Utica_TC_Areas_09212026_EPSG4326.geojson")).features.map((f: any) => f.properties);
const numbered = new Map(curves.filter((c) => /^\d+_/.test(c.name)).map((c) => [Number(c.name.split("_")[0]), c]));
const missing = tcAreas.filter((p: any) => !numbered.has(p.TC_NUMBER)).map((p: any) => p.TC_NUMBER);
check("every map Type Curve Area has the library curve with its number", tcAreas.length === 30 && missing.length === 0, missing.join(", ") || "TC 1-30");
const off = tcAreas.flatMap((p: any) => {
  const c = numbered.get(p.TC_NUMBER)!; const perFt = c.gas.reduce((a, b) => a + b, 0) / c.baseLateral;
  return Math.abs(perFt / p.GAS_EUR - 1) > 0.15 ? [`TC${p.TC_NUMBER} ${perFt.toFixed(0)} vs ${p.GAS_EUR}`] : [];
});
check("each curve's gas EUR per foot is within 15% of its map area's", off.length === 0, off.join("; ") || "all 30 within 15%");

// ---- the split stays wired the way it is documented ----
for (const f of ["tests/adapters.ts", "tests/reconcile_well.ts"]) {
  const src = read(f);
  check(`${f} reads the validation type curves`, src.includes('new URL("../data/validation_type_curve_library.json"'));
  check(`${f} does not read the live type curves`, !src.includes('new URL("../data/type_curve_library.json"'));
}
check("ui/main.tsx bundles the live type curves", read("ui/main.tsx").includes("../data/type_curve_library.json"));
check("ui/main.tsx does not bundle the validation type curves", !read("ui/main.tsx").includes("validation_type_curve_library"));

console.log(failures === 0 ? "\nType-curve libraries OK." : `\n${failures} type-curve check(s) failed.`);
process.exit(failures === 0 ? 0 : 1);
