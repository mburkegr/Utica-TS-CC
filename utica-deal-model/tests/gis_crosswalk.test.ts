/**
 * The Frio lease-to-unit crosswalk workbook: the .xlsx writer (zip, cells,
 * dates, escaping) and the crosswalk built from the tracked Frio layers, which
 * must agree with the Frio Units layer's own split-based totals unit by unit.
 */
import "global-jsdom/register";
import * as fs from "node:fs"; import * as path from "node:path";
import { frioCrosswalk, crosswalkSheets, CROSSWALK_OUTSIDE, xlsxBytes, xlsxParts, zipStore, unzipStore, crc32, columnName, dateSerial, FRIO_EXP_YEARS, getLayer } from "../gis/index";

const root = path.join(path.dirname(new URL(import.meta.url).pathname), "..");
let failures = 0;
const check = (name: string, ok: boolean, detail = "") => { console.log(`  ${ok ? "PASS" : "FAIL"}  ${name}${detail ? "  (" + detail + ")" : ""}`); if (!ok) failures++; };
console.log("\nFrio lease-to-unit crosswalk");

// ---- the writer
const enc = new TextEncoder(), dec = new TextDecoder();
check("crc32 of '123456789' is the standard check value CBF43926", crc32(enc.encode("123456789")) === 0xcbf43926);
check("column names: A, Z, AA, ZZ, AAA", [0, 25, 26, 701, 702].map(columnName).join(",") === "A,Z,AA,ZZ,AAA");
check("date serials: 1900-03-01 is 61, 2030-06-05 is 47639 (checked in Python); not a date is null", dateSerial("1900-03-01") === 61 && dateSerial("2030-06-05") === 47639 && dateSerial("2030-06-05T00:00:00") === 47639 && dateSerial("NA") === null && dateSerial(null) === null);
const rt = unzipStore(zipStore({ "a.txt": "hello", "dir/b.xml": "<x>é</x>" }));
check("a stored zip reads back byte for byte, UTF-8 names and bodies, CRCs checked", Object.keys(rt).join(",") === "a.txt,dir/b.xml" && dec.decode(rt["a.txt"]) === "hello" && dec.decode(rt["dir/b.xml"]) === "<x>é</x>");
check("the same input zips to the same bytes (fixed timestamps)", Buffer.from(zipStore({ a: "1" })).equals(Buffer.from(zipStore({ a: "1" }))));
const tiny = xlsxParts([{ name: "S/1", columns: [{ header: "Name" }, { header: "Acres", format: "acres" }, { header: "Date", format: "date" }], rows: [["A & <B> \u0001", 1.5, "2030-06-05"], [null, undefined, "NA"]] }]);
const parser = new DOMParser();
const wellFormed = Object.entries(tiny).every(([, xml]) => !parser.parseFromString(xml, "application/xml").querySelector("parsererror"));
const sheet1 = tiny["xl/worksheets/sheet1.xml"];
check("every part is well-formed XML; text is escaped, control characters dropped, sheet name cleaned",
  wellFormed && sheet1.includes("A &amp; &lt;B&gt; </t>") && !sheet1.includes("\u0001") && tiny["xl/workbook.xml"].includes('name="S 1"'));
check("cells: number with the acres style, ISO date as a serial with the date style, a non-date left as text, blanks omitted, header bold and frozen with a filter",
  sheet1.includes('<c r="B2" s="2"><v>1.5</v></c>') && sheet1.includes('<c r="C2" s="4"><v>47639</v></c>') && /<c r="C3" t="inlineStr"><is><t xml:space="preserve">NA<\/t>/.test(sheet1)
  && !sheet1.includes('r="A3"') && !sheet1.includes('r="B3"') && sheet1.includes('<c r="A1" t="inlineStr" s="1">') && sheet1.includes('state="frozen"') && sheet1.includes('<autoFilter ref="A1:C3"/>'));

// ---- the crosswalk from the tracked layers
const props = (f: string) => JSON.parse(fs.readFileSync(path.join(root, "gis-data/layers", f), "utf8")).features.map((x: any) => x.properties as Record<string, unknown>);
const leases: Record<string, unknown>[] = props("Frio_Leases_EPSG4326.geojson"), units: Record<string, unknown>[] = props("Frio_Units_EPSG4326.geojson");
const cw = frioCrosswalk(leases, units);
const r2 = (v: number) => Math.round(v * 100) / 100;
check("1,797 tract-unit parts over 1,174 tracts, 740 lease-unit rows, 184 units plus outside", cw.parts.length === 1797 && new Set(cw.parts.map((p) => p.tract.FRIO_ID)).size === 1174 && cw.leases.length === 740 && cw.units.length === 184 && cw.outside.unit === CROSSWALK_OUTSIDE, `${cw.parts.length} ${cw.leases.length} ${cw.units.length}`);
check("expiration years are the registry's", cw.years.join() === FRIO_EXP_YEARS.join());
const unitBy = new Map<string, Record<string, unknown>>(units.map((u) => [u.UnitID as string, u]));
const off = cw.units.filter((r) => {
  const u = unitBy.get(r.unit)!;
  const near = (a: number, b: unknown, tol = 1e-3) => Math.abs(a - (b as number)) <= tol;
  return !near(r.netAcres, u.FRIO_NET_AC) || !near(r.held, u.HBP_NET_AC) || !near(r.notHeld, u.OPEN_NET_AC) || cw.years.some((y) => !near(r.byYear[y], u[`EXP_${y}`]))
    || r.tracts !== u.FRIO_TRACTS || r.leases !== u.FRIO_LEASES || r.earliestExpiration !== u.NEXT_EXP || !near(r.primaryTermExtPmt, u.PRM_EXT_PMT, 0.01) || r.pdpWells !== u.WELLS_PDP;
});
check("every unit row agrees with the Frio Units layer: net, held, not held by year, tracts, leases, earliest expiration, extension payments, PDP wells", off.length === 0, off.map((r) => r.unit).slice(0, 5).join(","));
const all = [...cw.units, cw.outside];
check("units hold 7,466.20 net acres and 54.55 are outside: 7,520.74, the lease total; NRI net acres 6,016.60", r2(cw.units.reduce((a, r) => a + r.netAcres, 0)) === 7466.2 && r2(cw.outside.netAcres) === 54.55 && r2(all.reduce((a, r) => a + r.netAcres, 0)) === 7520.74 && r2(all.reduce((a, r) => a + r.nriNetAcres, 0)) === 6016.6);
check("extension payments add back to the $19,254,370 scheduled on primary-term tracts", Math.round(all.reduce((a, r) => a + r.primaryTermExtPmt, 0)) === 19254370);
check("PDP units first (23), then the rest by name", cw.units.slice(0, 23).every((r) => (r.pdpWells ?? 0) > 0) && cw.units.slice(23).every((r) => r.pdpWells === 0) && cw.units.slice(23).every((r, i, a) => i === 0 || a[i - 1].unit.localeCompare(r.unit) <= 0));
const l41 = cw.leases.filter((r) => r.lease === 41);
check("lease 41: 39.71 net acres in O14572 (44.3%), 49.88 outside, all held", l41.map((r) => `${r.unit}:${r2(r.netAcres)}:${Math.round(r.shareOfLease * 1000) / 10}:${r.held}`).join("|") === `O14572:39.71:44.3:All|${CROSSWALK_OUTSIDE}:49.88:55.7:All`, JSON.stringify(l41.map((r) => [r.unit, r.netAcres])));
const leaseNet: Record<string, number> = {}; for (const r of cw.leases) leaseNet[String(r.lease)] = (leaseNet[String(r.lease)] ?? 0) + r.netAcres;
check("each lease's unit rows add back to its schedule net acres", cw.leases.every((r) => Math.abs(leaseNet[String(r.lease)] - r.leaseNetAcres) < 1e-6));
check("tract detail: schedule row is the source row + 1 (tract 1-1 is Excel row 2), shares of each tract add to 1", cw.parts[0].tract.FRIO_ID === "1-1" && crosswalkSheets(cw, "x")[3].rows[0][0] === 2
  && [...new Set(cw.parts.map((p) => p.tract.FRIO_ID))].every((id) => Math.abs(cw.parts.filter((p) => p.tract.FRIO_ID === id).reduce((a, p) => a + p.share, 0) - 1) < 1e-9));

// ---- the workbook
const sheets = crosswalkSheets(cw, "12/15/2026");
const files = unzipStore(xlsxBytes(sheets));
const wb = dec.decode(files["xl/workbook.xml"]);
check("workbook: Read Me, Unit Summary, Lease to Unit, Tract Detail, all well-formed", ["Read Me", "Unit Summary", "Lease to Unit", "Tract Detail"].every((n, i) => wb.includes(`<sheet name="${n}" sheetId="${i + 1}"`))
  && Object.values(files).every((b) => !parser.parseFromString(dec.decode(b), "application/xml").querySelector("parsererror")));
const us = dec.decode(files["xl/worksheets/sheet2.xml"]);
check("Unit Summary: 184 units, outside and a total row under the header; the Read Me prints the date", (us.match(/<row /g) ?? []).length === 187 && us.includes("Total (units + outside)") && dec.decode(files["xl/worksheets/sheet1.xml"]).includes("on 12/15/2026."));
const td = dec.decode(files["xl/worksheets/sheet4.xml"]);
check("Tract Detail: 1,797 rows under the header", (td.match(/<row /g) ?? []).length === 1798);
const def = getLayer("opt.frio_leases");
// ---- the tagged-units-only workbook
const picked = ["O14572", "O14209", "NOT_A_UNIT"];
const subSheets = crosswalkSheets(cw, "12/16/2026", { ids: picked, colors: { O14572: "green", O14209: "yellow" } });
const [subReadMe, subUnits, subLeases, subTracts] = subSheets;
const col = (s: typeof subUnits, h: string) => s.columns.findIndex((c) => c.header === h);
const cellNum = (v: unknown) => (typeof v === "number" ? v : 0);
const keptUnits = subUnits.rows.slice(0, -1).map((r) => r[0]);
check("subset: Unit Summary has just the two units that exist, in the full workbook's order, then their total; no outside row",
  keptUnits.join() === cw.units.filter((r) => r.unit === "O14572" || r.unit === "O14209").map((r) => r.unit).join() && keptUnits.length === 2
  && JSON.stringify(subUnits.rows[2][0]).includes("Total (tagged units)"), keptUnits.join());
check("subset: a Risk Color column after Unit on every unit tab, Green / Yellow", col(subUnits, "Risk Color") === 1 && col(subLeases, "Risk Color") === 3 && col(subTracts, "Risk Color") === 14
  && subUnits.rows.slice(0, 2).map((r) => `${r[0]}:${r[1]}`).sort().join() === "O14209:Yellow,O14572:Green");
const full2 = cw.units.filter((r) => picked.includes(r.unit));
const extCol = col(subUnits, "Primary-Term Ext. Payments ($)"), netCol = col(subUnits, "Frio Net Acres in Unit");
check("subset: the total row is the two units' sum, and matches the full workbook's rows for them",
  Math.abs(cellNum(subUnits.rows[2][extCol]) - full2.reduce((a, r) => a + r.primaryTermExtPmt, 0)) < 1e-6 && Math.abs(cellNum(subUnits.rows[2][netCol]) - full2.reduce((a, r) => a + r.netAcres, 0)) < 1e-9
  && full2.reduce((a, r) => a + r.primaryTermExtPmt, 0) > 0, String(subUnits.rows[2][extCol]));
const unitColL = col(subLeases, "Unit"), unitColT = col(subTracts, "Unit");
check("subset: Lease to Unit and Tract Detail keep exactly those units' rows (lease 41 keeps only O14572, not its outside part)",
  subLeases.rows.length === cw.leases.filter((r) => picked.includes(r.unit)).length && subLeases.rows.every((r) => picked.includes(String(r[unitColL])))
  && subTracts.rows.length === cw.parts.filter((p) => picked.includes(p.unit)).length && subTracts.rows.every((r) => picked.includes(String(r[unitColT])))
  && subLeases.rows.filter((r) => r[0] === 41).map((r) => r[unitColL]).join() === "O14572", `${subLeases.rows.length} ${subTracts.rows.length}`);
const tractExt = subTracts.rows.reduce((a, r) => a + cellNum(r[col(subTracts, "Primary-Term Ext. Payment in Unit ($)")]), 0);
check("subset: Tract Detail's in-unit extension payments add back to the total row", Math.abs(tractExt - cellNum(subUnits.rows[2][extCol])) < 1e-6, String(tractExt));
const readMeText = subReadMe.rows.map((r) => (typeof r[0] === "object" && r[0] ? (r[0] as any).value : r[0])).join("\n");
check("subset: the Read Me says tagged units only, how many, and still gives the whole position's acreage", /tagged units only/.test(readMeText) && /Only the 2 Frio units tagged/.test(readMeText) && /All Frio units hold 7,466\.20 net acres/.test(readMeText), readMeText.slice(0, 300));
check("without a subset the workbook has no Risk Color column", sheets.every((s) => s.columns.every((c) => c.header !== "Risk Color")));
check("the Frio Leases layer offers it, needing Frio Units, as Frio_Lease_to_Unit_Crosswalk.xlsx", def.workbookDownload?.filename === "Frio_Lease_to_Unit_Crosswalk.xlsx" && def.workbookDownload.needs.join() === "opt.frio_units"
  && def.workbookDownload.sheets({ "opt.frio_leases": leases, "opt.frio_units": units }, "d").length === 4);
check("and a tagged-units-only version of Frio Units, as Frio_Lease_to_Unit_Crosswalk_Tagged.xlsx, that the registry passes the subset to",
  def.workbookDownload?.subset?.of === "opt.frio_units" && def.workbookDownload.subset.filename === "Frio_Lease_to_Unit_Crosswalk_Tagged.xlsx"
  && def.workbookDownload.sheets({ "opt.frio_leases": leases, "opt.frio_units": units }, "d", { ids: ["O14572"] })[1].rows.length === 2);

if (failures) { console.log(`\n${failures} crosswalk check(s) FAILED`); process.exit(1); }
console.log("\nFrio crosswalk: all checks passed");
