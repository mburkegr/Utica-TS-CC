/**
 * Reference GeoJSON assets: each tracked file loads, is EPSG:4326 lon/lat inside
 * the project region, has the expected feature counts and geometry class, carries
 * every attribute the registry's popups and labels read, and matches its manifest digest.
 */
import * as fs from "node:fs"; import * as path from "node:path"; import { createHash } from "node:crypto";
import { LAYER_REGISTRY, validateCollection, indexCollection, bboxWithin, bboxOfGeometry, OHIO_REGION_BBOX, unionBbox, hitTest, labelAnchor, pointInGeometry, placeLabels, operatorOf, OPERATOR_NOT_FILED, phaseOf, PHASE_ORDER, FRIO_EXP_YEARS, filterValue, frioUnitSplit, type Bbox, type FeatureCollection } from "../gis/index";
import manifest from "../gis-data/manifest.json";

const root = path.join(path.dirname(new URL(import.meta.url).pathname), "..");
let failures = 0;
const check = (name: string, ok: boolean, detail = "") => { console.log(`  ${ok ? "PASS" : "FAIL"}  ${name}${detail ? "  (" + detail + ")" : ""}`); if (!ok) failures++; };
console.log("\nGIS reference data");

const EXPECTED: Record<string, { count: number; geometry: string[] }> = {
  "ref.counties": { count: 10, geometry: ["Polygon"] },
  "ref.townships": { count: 168, geometry: ["Polygon", "MultiPolygon"] },
  "ref.phase_windows": { count: 19, geometry: ["Polygon"] },
  "opt.tc_areas": { count: 30, geometry: ["Polygon"] },
  "opt.drilling_units": { count: 1014, geometry: ["Polygon", "MultiPolygon"] },
  "opt.odnr_units": { count: 829, geometry: ["Polygon", "MultiPolygon"] },
  "opt.unit_dc": { count: 363, geometry: ["Polygon"] },
  "opt.geo_overlay": { count: 22, geometry: ["Polygon"] },
  "opt.frio_units": { count: 184, geometry: ["Polygon", "MultiPolygon"] },
  "opt.frio_leases": { count: 1174, geometry: ["Polygon", "MultiPolygon"] },
  "opt.frio_wells": { count: 572, geometry: ["LineString", "MultiLineString"] },
  "opt.acreage_position": { count: 942, geometry: ["Polygon", "MultiPolygon"] },
};

let union: Bbox | null = null;
const loaded: { def: (typeof LAYER_REGISTRY)[number]; data: ReturnType<typeof indexCollection> }[] = [];
for (const def of LAYER_REGISTRY) {
  if (def.source.kind !== "asset") continue;
  const entry = (manifest as any).layers[def.source.manifestKey];
  const file = path.join(root, entry.file);
  check(`${def.id}: tracked file exists`, fs.existsSync(file), entry.file);
  const buf = fs.readFileSync(file);
  check(`${def.id}: manifest sha256 matches file`, createHash("sha256").update(buf).digest("hex") === entry.sha256);
  const fc = JSON.parse(buf.toString("utf8")) as FeatureCollection;
  const issues = validateCollection(fc, def.geometry);
  check(`${def.id}: valid EPSG:4326 ${def.geometry} collection, no null geometry`, issues.length === 0, issues.slice(0, 3).map((i) => `#${i.feature} ${i.message}`).join("; "));
  const exp = EXPECTED[def.id];
  check(`${def.id}: feature count ${exp.count}`, fc.features.length === exp.count, String(fc.features.length));
  const types = [...new Set(fc.features.map((f) => f.geometry?.type))];
  check(`${def.id}: geometry types ${exp.geometry.join("/")}`, types.every((t) => exp.geometry.includes(t as string)), types.join(","));
  const data = indexCollection(def, fc);
  check(`${def.id}: feature ids unique (${def.idField})`, data.byId.size === fc.features.length, `${data.byId.size} ids`);
  check(`${def.id}: bbox inside project region`, bboxWithin(data.bbox, OHIO_REGION_BBOX), data.bbox.map((v) => v.toFixed(3)).join(","));
  const props = new Set(fc.features.flatMap((f) => Object.keys(f.properties ?? {})));
  const needed = [def.idField, def.nameField, ...def.popup.fields.map((f) => f.key), ...(def.label ? [def.label.field] : [])];
  const missing = needed.filter((k) => !props.has(k));
  check(`${def.id}: popup/label attributes present`, missing.length === 0, missing.join(",") || needed.join(","));
  const empty = fc.features.filter((f) => def.popup.fields.some((pf) => !pf.derive && !pf.optional && (f.properties?.[pf.key] === undefined || f.properties?.[pf.key] === null)));
  check(`${def.id}: no feature is missing a popup value`, empty.length === 0, `${empty.length} features`);
  const filterKeys = [...(def.filters ?? []).map((f) => f.field), ...(def.totals ?? []).map((t) => t.key)].filter((k) => !props.has(k));
  check(`${def.id}: every filter and total reads a field the data has`, filterKeys.length === 0, filterKeys.join(","));
  if (def.style.kind === "categorical" && def.filters?.length) {
    const st = def.style; const unstyled = [...new Set(fc.features.map((f) => String(f.properties?.[st.field] ?? "")))].filter((v) => v && !st.classes[v]);
    check(`${def.id}: every filed value of ${st.field} has a legend class`, unstyled.length === 0, unstyled.join("|"));
  }
  if (def.label) { const anchors = fc.features.map((f) => labelAnchor(f.geometry)); check(`${def.id}: label anchor inside its polygon for every feature`, anchors.every((a, i) => a && pointInGeometry(a, fc.features[i].geometry)), `${anchors.filter((a, i) => !(a && pointInGeometry(a, fc.features[i].geometry))).length} outside`); }
  union = union ? unionBbox(union, data.bbox) : data.bbox;
  loaded.push({ def, data });
}
check("registered: counties, townships, phase windows, type curve areas, drilling units, ODNR units, unit D&C, Geo, Frio units, leases and wells, acreage position", Object.keys(EXPECTED).every((id) => LAYER_REGISTRY.some((l) => l.id === id)));
check("map default extent (union bbox) encompasses every reference layer", union !== null && loaded.every((l) => bboxWithin(l.data.bbox, union!)), union?.map((v) => v.toFixed(3)).join(","));

// Phase windows draw as one unfilled outline now, but every Area must still
// resolve to a known phase, since the popup title and PHASE_ORDER rely on it.
const phase = loaded.find((l) => l.def.id === "ref.phase_windows")!;
const phaseKeys = phase.data.collection.features.map((f) => phaseOf(f.properties!.Area));
check("every phase window resolves to a known phase", phaseKeys.every((k) => (PHASE_ORDER as readonly string[]).includes(k)), [...new Set(phaseKeys)].join("|"));
check("every phase window still names itself for the popup title", phase.data.collection.features.every((f) => String(f.properties!.Area ?? "").length > 0));

// ODNR units: every order status classifies into a legend class, and the ACRES attribute (carried over
// from the source Shape_STAr, in NAD83 Ohio South square feet) agrees with the reprojected EPSG:4326
// geometry. The area check is what would catch a bad reprojection: a wrong CRS still validates as lon/lat.
const odnr = loaded.find((l) => l.def.id === "opt.odnr_units")!;
const unitSpec = odnr.def.style as Extract<typeof odnr.def.style, { kind: "categorical" }>;
const statuses = [...new Set(odnr.data.collection.features.map((f) => String(f.properties!.STATUS)))];
check("every unit status maps to a legend class", statuses.every((s) => unitSpec.classes[s]), statuses.join("|"));
check("the tracked file stores raw ODNR status codes, not expanded names", statuses.every((s) => /^[A-Z]{3}$/.test(s)), statuses.join("|"));

// Operator canonicalization is a display-time map: the filed values stay in the tracked file.
const rawOperators = [...new Set(odnr.data.collection.features.map((f) => String(f.properties!.OPERATOR)))];
const canonical = [...new Set(rawOperators.map(operatorOf))];
check("the tracked file keeps every operator name as filed", ["Gulfport Energy Transferred to Gulfport Appalachia", "Gulfport Appalachia", "Gulfport Energy", "INR Onio", "INR Ohio", "EOG Ohio", "EOG Resources", "Eclipse", "OG Resources", "Rice Drilling D", "Tiburon", "Tiburon Oil and Gas Ohio", "Tiburon Oil & Gas Ohio", "Grenadier", "Grenadier Energy", "Grenadier Energy III", ""].every((v) => rawOperators.includes(v)), `${rawOperators.length} filed values`);
check("canonicalization merges the Gulfport, INR, EOG, Grenadier and Tiburon Oil variants and nothing else", rawOperators.length === 24 && canonical.length === 15, `${rawOperators.length} filed → ${canonical.length} canonical`);
check("no filed operator is dropped or blanked by canonicalization", canonical.every((c) => c.length > 0) && rawOperators.every((r) => canonical.includes(operatorOf(r))));
const unitsPer = (name: string) => odnr.data.collection.features.filter((f) => operatorOf(f.properties!.OPERATOR) === name).length;
check("EOG gathers every EOG filing in the data", unitsPer("EOG") === 239, `${unitsPer("EOG")} units`);
check("the one unit filed with no operator shows as not filed", unitsPer(OPERATOR_NOT_FILED) === 1 && odnr.data.collection.features.some((f) => f.properties!.UNIT_NAME === "Alabaster NE STC NB" && operatorOf(f.properties!.OPERATOR) === OPERATOR_NOT_FILED));
// The 2026-12-01 extract dropped ODNR's edit date: only units unchanged since the previous extract keep one.
const undated = odnr.data.collection.features.filter((f) => !f.properties!.EDIT_DATE);
check("units new or changed in the 2026-12-01 extract carry no edit date, every other unit keeps one", undated.length === 93 && odnr.data.collection.features.filter((f) => f.properties!.EDIT_DATE).every((f) => /^\d{4}-\d{2}-\d{2}$/.test(String(f.properties!.EDIT_DATE))), `${undated.length} undated`);
check("Grenadier gathers its three spellings", unitsPer("Grenadier Energy") === 10 && unitsPer("Grenadier Energy III") === 0 && unitsPer("Grenadier") === 0, `${unitsPer("Grenadier Energy")} units`);
check("Tiburon Oil and Gas Ohio gathers the & spelling, and plain Tiburon stays its own operator", unitsPer("Tiburon Oil and Gas Ohio") === 5 && unitsPer("Tiburon Oil & Gas Ohio") === 0 && unitsPer("Tiburon") === 1, `${unitsPer("Tiburon Oil and Gas Ohio")}/${unitsPer("Tiburon")}`);
check("EQT holds the Rice Drilling D units", unitsPer("EQT") === 4, `${unitsPer("EQT")} units`);
const M_PER_DEG_LAT = 110574, M_PER_DEG_LON_AT = (lat: number) => 111320 * Math.cos((lat * Math.PI) / 180);
const ringM2 = (ring: number[][], lat0: number) => {
  const kx = M_PER_DEG_LON_AT(lat0);
  let a = 0;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) a += ring[j][0] * kx * (ring[i][1] * M_PER_DEG_LAT) - ring[i][0] * kx * (ring[j][1] * M_PER_DEG_LAT);
  return Math.abs(a / 2);
};
const worstArea = odnr.data.collection.features.reduce((worst, f) => {
  const g = f.geometry!; const polys = g.type === "Polygon" ? [g.coordinates] : (g as any).coordinates;
  // Each polygon scales at its own latitude; one latitude for the whole layer costs ~2% across the play.
  const fb = bboxOfGeometry(g)!, lat0 = (fb[1] + fb[3]) / 2;
  const m2 = polys.reduce((s: number, rings: number[][][]) => s + ringM2(rings[0], lat0) - rings.slice(1).reduce((h: number, r: number[][]) => h + ringM2(r, lat0), 0), 0);
  const acres = m2 / 4046.8564224, rel = Math.abs(acres - (f.properties!.ACRES as number)) / (f.properties!.ACRES as number);
  return rel > worst.rel ? { rel, name: String(f.properties!.UNIT_NAME) } : worst;
}, { rel: 0, name: "" });
check("unit geometry area agrees with the ACRES attribute (reprojection sanity)", worstArea.rel < 0.02, `worst ${(worstArea.rel * 100).toFixed(2)}% on ${worstArea.name}`);

// Unit D&C: every feature is a real unit polygon carrying a usable cost, and the
// join is geometric identity, not a re-guess — the polygon must be the one the
// units layer already has under that id.
const dcLayer = loaded.find((l) => l.def.id === "opt.unit_dc")!;
const unitsById = odnr.data.byId;
const dcFeatures = dcLayer.data.collection.features;
check("every D&C unit is a unit that exists in the ODNR layer", dcFeatures.every((f) => unitsById.has(String(f.properties!.UNIT_ID))), String(dcFeatures.filter((f) => !unitsById.has(String(f.properties!.UNIT_ID))).length) + " missing");
check("the D&C layer is a strict subset of the units layer", dcFeatures.length < odnr.data.collection.features.length, `${dcFeatures.length} of ${odnr.data.collection.features.length}`);
check("each D&C polygon is identical to that unit's polygon, not a re-derived one", dcFeatures.every((f) => JSON.stringify(f.geometry) === JSON.stringify(unitsById.get(String(f.properties!.UNIT_ID))!.geometry)));
check("the carried name, operator and acreage agree with the units layer", dcFeatures.every((f) => { const u = unitsById.get(String(f.properties!.UNIT_ID))!.properties!; return f.properties!.UNIT_NAME === u.UNIT_NAME && f.properties!.OPERATOR === u.OPERATOR && f.properties!.ACRES === u.ACRES; }));
const dcVals = dcFeatures.map((f) => f.properties!.DC_PER_FT as number);
check("every unit carries a positive D&C in a plausible dollars-per-foot range", dcVals.every((v) => typeof v === "number" && v > 100 && v < 5000), `min ${Math.min(...dcVals)} max ${Math.max(...dcVals)}`);
// Heatmap: no unit may fall through to the fallback style.
const dcSpec = dcLayer.def.style as Extract<typeof dcLayer.def.style, { kind: "categorical" }>;
const bands = dcFeatures.map((f) => dcSpec.classify!(f.properties!.DC_PER_FT, f));
check("every unit classifies into a cost band", bands.every((b) => dcSpec.classes[b]), [...new Set(bands)].join("|"));
check("the bands actually spread across the ramp rather than bunching in one", new Set(bands).size >= 4, [...new Set(bands)].sort().join("|"));
check("every unit carries an ISO hearing date", dcFeatures.every((f) => /^\d{4}-\d{2}-\d{2}$/.test(String(f.properties!.HEARING_DATE))));
// Hearing dates sit in the horizontal-Utica era, so a mistyped year cannot slip through: two Miklovic rows
// were filed as 2004-07-17 (a Saturday) for the 2024-07-17 hearing. Checked on every CSV row, matched or not,
// with a year of headroom because the workbook carries scheduled hearings.
const dcCsvDates = fs.readFileSync(path.join(root, "gis-data/source/unit_dc.csv"), "utf8").trim().split("\n").slice(1).map((l) => l.split(",")[0]);
const maxYear = new Date().getFullYear() + 1;
const outOfEra = dcCsvDates.filter((d) => Number(d.slice(0, 4)) < 2011 || Number(d.slice(0, 4)) > maxYear);
check("every D&C hearing date in the CSV falls between 2011 and next year", dcCsvDates.length === 402 && outOfEra.length === 0, `${dcCsvDates.length} rows; out of range: ${outOfEra.join(", ") || "none"}`);
check("every unit carries a positive well count and lateral length", dcFeatures.every((f) => (f.properties!.WELLS as number) > 0 && (f.properties!.AVG_LATERAL_FT as number) > 0));
check("a unit appears once, so a superseded hearing cannot double it", new Set(dcFeatures.map((f) => f.properties!.UNIT_ID)).size === dcFeatures.length);
const known = dcFeatures.find((f) => f.properties!.UNIT_NAME === "Akers HN FRA East")!;
check("a spot-checked unit carries the workbook's row", known.properties!.DC_PER_FT === 747.51 && known.properties!.HEARING_DATE === "2024-03-13" && known.properties!.WELLS === 1 && known.properties!.AVG_LATERAL_FT === 18595, JSON.stringify(known.properties));
// The eight approved aliases are the join's only judgement call; assert one landed.
check("an alias-joined unit carries the shapefile's spelling, not the workbook's", dcFeatures.some((f) => f.properties!.UNIT_NAME === "Cheetah NHS C") && !dcFeatures.some((f) => f.properties!.UNIT_NAME === "Cheetah NSH C"));
// Bearcats NB BUF keeps its own three-well hearing: aliasing the later single-well
// "210H" row onto it would let one well's cost stand in for the unit's.
const bearcats = dcFeatures.find((f) => f.properties!.UNIT_NAME === "Bearcats NB BUF")!;
check("Bearcats NB BUF carries its three-well hearing, not the single-well one", bearcats.properties!.WELLS === 3 && bearcats.properties!.DC_PER_FT === 775.91 && bearcats.properties!.HEARING_DATE === "2025-05-07" && bearcats.properties!.AVG_LATERAL_FT === 20492, JSON.stringify(bearcats.properties));

// Hit test at a known location: Carroll County seat (Carrollton) lies in Carroll County, Center Township.
const hits = hitTest([-81.0860, 40.5728], loaded.filter((l) => l.def.tier === "reference"));
check("hit test at Carrollton returns township, county and phase window in priority order", hits.map((h) => h.def.id).join(",") === "ref.townships,ref.counties,ref.phase_windows", hits.map((h) => `${h.def.id}:${h.feature.properties?.NAME ?? h.feature.properties?.Area}`).join(" | "));
check("hit test names Carroll County / Center township", hits.some((h) => h.def.id === "ref.counties" && h.feature.properties?.NAME === "Carroll") && hits.some((h) => h.def.id === "ref.townships" && h.feature.properties?.NAME === "Center"), hits.map((h) => String(h.feature.properties?.NAME ?? h.feature.properties?.Area)).join(","));
check("hit test outside every layer returns nothing", hitTest([-84.5, 39.1], loaded).length === 0);

// Frio Leases: the stored lease schedule. Every source field on every record, typed, no
// dBASE null markers left as text; totals checked against an independent read of the .dbf.
const frioLayer = loaded.find((l) => l.def.id === "opt.frio_leases")!;
const frioF = frioLayer.data.collection.features.map((f) => f.properties!);
const FRIO_FIELDS = ["LEASE_NO","OGL_REC","BOOK","PAGE","LESSOR","LESSEE","OGL_DATE","PRIM_TERM","EXP_DATE","EXT_TERM","LEASE_STAT","WELLS_HBP","STATE","COUNTY","TOWNSHIP","MAPPING","SEC","TWN","RNG","TAX_PARCEL","LEGAL_DESC","DEPTHS","GROSS_AC","OGL_MI","OGL_WI","TRACT_WI","NET_AC","FRIO_ROY","LESSEE_NRI","TRACT_NRI","NRI_NET_AC","EXT_PMT_DT","EXT_USD_AC","EXT_PMT","UNIT_PMT_O","UNIT_USDAC","UNIT_PMT","COST_FREE","SURF_USE","ROFR","CONSENT","NOTIFY_ASM","PUGH","PUGH_NOTES","POOLING","POOL_SIZE","SHUTIN","SHUTIN_NTS","FORCE_MAJ","OGL_OBLIG","OGL_OBL_NT","ADD_PROV","GEOM_NOTE","Join_Count","Maj_UnitID","All_UnitID"];
check("Frio: every record carries FRIO_ID, SOURCE_ROW, all 56 source fields in source order, then UNIT_TYPE, UNIT_OPER and UNIT_SPLIT", frioF.every((p) => Object.keys(p).join(",") === ["FRIO_ID", "SOURCE_ROW", ...FRIO_FIELDS, "UNIT_TYPE", "UNIT_OPER", "UNIT_SPLIT"].join(",")), Object.keys(frioF[0]).length + " keys");
check("Frio: every field has a readable label in the drawer", Object.keys(frioF[0]).every((k) => !!frioLayer.def.attributeLabels?.[k]), Object.keys(frioF[0]).filter((k) => !frioLayer.def.attributeLabels?.[k]).join(","));
check("Frio: no asterisk null markers or padded text survive", frioF.every((p) => Object.values(p).every((v) => typeof v !== "string" || (!/^\*+$/.test(v) && v === v.trim()))));
check("Frio: numeric fields are numbers or null", frioF.every((p) => ["LEASE_NO", "GROSS_AC", "NET_AC", "OGL_WI", "TRACT_NRI", "NRI_NET_AC", "EXT_PMT", "UNIT_PMT", "Join_Count"].every((k) => p[k] === null || typeof p[k] === "number")));
const sum = (k: string) => Math.round(frioF.reduce((a, p) => a + ((p[k] as number) ?? 0), 0) * 100) / 100;
check("Frio: 494 leases; net, gross and NRI net acres match the source (7,520.74 / 13,344.98 / 6,016.60)", new Set(frioF.map((p) => p.LEASE_NO)).size === 494 && sum("NET_AC") === 7520.74 && sum("GROSS_AC") === 13344.98 && sum("NRI_NET_AC") === 6016.6, `${sum("NET_AC")} / ${sum("GROSS_AC")} / ${sum("NRI_NET_AC")}`);
check("Frio: SOURCE_ROW runs 1..1174, so every shapefile record is kept", frioF.map((p) => p.SOURCE_ROW).join(",") === Array.from({ length: 1174 }, (_, i) => i + 1).join(","));
check("Frio: status is one of the four filed codes, or null on the 48 records without schedule data", frioF.every((p) => p.LEASE_STAT === null || ["PRM Term", "EXT Term", "PT HBP", "HBP"].includes(p.LEASE_STAT as string)) && frioF.filter((p) => p.LEASE_STAT === null).length === 48);
const r1 = frioF.find((p) => p.FRIO_ID === "1-1")!;
check("Frio record 1 keeps its values as filed (checked against the raw .dbf)", r1.SOURCE_ROW === 1 && r1.OGL_REC === "202500000259" && r1.BOOK === 171 && r1.PAGE === "1052" && r1.LEASE_STAT === "HBP" && r1.TAX_PARCEL === "15-0000870.000" && r1.GROSS_AC === 3.23 && r1.NET_AC === 1.615 && r1.TRACT_NRI === 0.4 && r1.Maj_UnitID === "COBALT CBR A UNIT" && String(r1.WELLS_HBP).split("\n")[0] === "COBALT CBR 1A (34019229560000)", JSON.stringify(r1).slice(0, 200));
const inLease = hitTest(labelAnchor(frioLayer.data.byId.get("1-1")!.geometry)!, loaded.filter((l) => l.def.id === "opt.frio_leases" || l.def.id === "ref.townships"));
check("Frio record 1 sits in Harrison township, Carroll County, as its COUNTY and TOWNSHIP fields say", inLease.some((h) => h.def.id === "ref.townships" && h.feature.properties?.NAME === "Harrison" && h.feature.properties?.COUNTY_NAME === "Carroll"), inLease.map((h) => String(h.feature.properties?.NAME ?? h.feature.properties?.FRIO_ID)).join(","));

// Frio tie-out: units, wells and lease tracts agree with each other. Every
// figure here was also computed independently from the VDR workbooks.
const fuL = loaded.find((l) => l.def.id === "opt.frio_units")!, fwL = loaded.find((l) => l.def.id === "opt.frio_wells")!;
const fuF = fuL.data.collection.features.map((f) => f.properties!), fwF = fwL.data.collection.features.map((f) => f.properties!);
const count = <T,>(xs: T[], key: (x: T) => unknown) => { const m: Record<string, number> = {}; for (const x of xs) { const k = String(key(x)); m[k] = (m[k] ?? 0) + 1; } return m; };
check("Frio units: 45 named (EXISTING), 139 upside (ASSUMED)", count(fuF, (p) => p["Unit Type"]).EXISTING === 45 && count(fuF, (p) => p["Unit Type"]).ASSUMED === 139 && Object.keys(count(fuF, (p) => p["Unit Type"])).length === 2, JSON.stringify(count(fuF, (p) => p["Unit Type"])));
check("Frio wells: 71 PDP, 9 DUC, 3 permitted, 40 pre-permit, 449 upside locations", ["1PDP:71", "2DUC:9", "3PERM:3", "4PREPERM:40", "5LOC:449"].every((kv) => { const [k, v] = kv.split(":"); return count(fwF, (p) => p.Status)[k] === Number(v); }), JSON.stringify(count(fwF, (p) => p.Status)));
check("Frio wells: every upside location is in an assumed unit, every other well in a named unit", fwF.every((p) => (p.Status === "5LOC") === (p["Unit Type"] === "ASSUMED")));
const unitBySummary = new Map(fuF.map((p) => [p.SUMMARY_ID as string, p]));
check("Frio wells: every well's unit is a Frio unit of the same type", fwF.every((p) => unitBySummary.get(p.UnitID as string)?.["Unit Type"] === p["Unit Type"]));
check("Frio units: well counts per unit add up to the wells layer, by category", fuF.every((u) => fwF.filter((w) => w.UnitID === u.SUMMARY_ID).length === u.WELLS && fwF.filter((w) => w.UnitID === u.SUMMARY_ID && w.Status === "1PDP").length === u.WELLS_PDP && fwF.filter((w) => w.UnitID === u.SUMMARY_ID && w.Status === "5LOC").length === u.WELLS_LOC) && fuF.reduce((n, u) => n + (u.WELLS as number), 0) === 572);
// Halfway along the lateral by length; a two-vertex lateral's middle vertex is its toe.
const mid = (g: any): [number, number] => {
  const c: number[][] = g.type === "LineString" ? g.coordinates : g.coordinates.flat();
  const seg = c.slice(1).map((q, i) => Math.hypot(q[0] - c[i][0], q[1] - c[i][1]));
  let run = 0; const half = seg.reduce((a, b) => a + b, 0) / 2;
  for (let i = 0; i < seg.length; i++) { if (run + seg[i] >= half && seg[i] > 0) { const t = (half - run) / seg[i]; return [c[i][0] + t * (c[i + 1][0] - c[i][0]), c[i][1] + t * (c[i + 1][1] - c[i][1])]; } run += seg[i]; }
  return [c[0][0], c[0][1]];
};
const outside = fwL.data.collection.features.filter((f) => !pointInGeometry(mid(f.geometry), fuL.data.collection.features.find((u) => u.properties!.SUMMARY_ID === f.properties!.UnitID)!.geometry));
check("Frio wells: every lateral's halfway point lies inside its unit's outline", outside.length === 0, outside.map((f) => f.properties!.WellName).slice(0, 5).join(","));
check("Frio units: one unit is named differently in the shapefile and the summary, and keeps both names", fuF.filter((p) => p.UnitID !== p.SUMMARY_ID).map((p) => `${p.UnitID}=${p.SUMMARY_ID}`).join(",") === "SMIERCIAK NORTH UNIT=O14199");
check("Frio units: Point Pleasant net acres are WI × gross acres on every unit", fuF.every((p) => Math.abs((p.WI_ppls as number) * (p.GrossAcres as number) - (p.NA_ppls as number)) < 1e-6));
const unitByShp = new Map(fuF.map((p) => [p.UnitID as string, p]));
check("Frio leases: every tract's majority unit is a Frio unit, and UNIT_TYPE / UNIT_OPER are that unit's", frioF.every((p) => { const u = unitByShp.get(p.Maj_UnitID as string); return !!u && u["Unit Type"] === p.UNIT_TYPE && u.Operator === p.UNIT_OPER; }));
const sumOf = (xs: Record<string, unknown>[], k: string) => Math.round(xs.reduce((a, p) => a + ((p[k] as number) ?? 0), 0) * 100) / 100;
check("Frio leases: net acres by the unit each tract mostly lies in (UNIT_TYPE): 1,210.06 named, 6,310.69 upside, 7,520.74 in all", sumOf(frioF, "NET_AC") === 7520.74 && sumOf(frioF.filter((p) => p.UNIT_TYPE === "EXISTING"), "NET_AC") === 1210.06 && sumOf(frioF.filter((p) => p.UNIT_TYPE === "ASSUMED"), "NET_AC") === 6310.69);
// Each tract's net acres split across the units its outline falls in (UNIT_SPLIT,
// build_frio.py unit_split): exact shares, the largest the map's majority unit.
const splitOf = (p: Record<string, unknown>) => frioUnitSplit(p.UNIT_SPLIT);
const shareSum = (p: Record<string, unknown>) => splitOf(p).reduce((a, x) => a + Math.round(x.share * 1e6), 0);
check("Frio leases: every tract has a unit split whose shares add to exactly 1, every part a Frio unit or OUTSIDE, largest first",
  frioF.every((p) => splitOf(p).length > 0 && shareSum(p) === 1e6 && splitOf(p).every((x, i, a) => (x.unit === "OUTSIDE" || unitByShp.has(x.unit)) && x.share > 0 && (i === 0 || a[i - 1].share >= x.share))));
const allOf = (p: Record<string, unknown>) => new Set(String(p.All_UnitID ?? "").split(",").map((x) => x.trim()));
check("Frio leases: the largest unit in each split is the tract's majority unit, and every unit in it is one the exporter's join lists",
  frioF.every((p) => { const u = splitOf(p).filter((x) => x.unit !== "OUTSIDE"); return u[0]?.unit === p.Maj_UnitID && u.every((x) => allOf(p).has(x.unit)); }));
const r2 = (v: number) => Math.round(v * 100) / 100;
const split41 = splitOf(frioF.find((p) => p.FRIO_ID === "41-1")!);
// The unit totals are recomputed here from the tracts' splits, not read back from the build.
const partsIn = (uid: string) => frioF.flatMap((p) => splitOf(p).filter((x) => x.unit === uid).map((x) => ({ p, w: x.share })));
const acOf = (xs: { p: Record<string, unknown>; w: number }[]) => xs.reduce((a, { p, w }) => a + ((p.NET_AC as number) ?? 0) * w, 0);
const outsideAc = acOf(frioF.flatMap((p) => splitOf(p).filter((x) => x.unit === "OUTSIDE").map((x) => ({ p, w: x.share }))));
check("Frio: unit net acres (tracts split by area) plus the 54.55 outside every unit add back to the lease total, 7,520.74; most of the outside is tract 41-1 (55.7%)",
  sumOf(fuF, "FRIO_NET_AC") === 7466.2 && r2(outsideAc) === 54.55 && r2(fuF.reduce((a, u) => a + (u.FRIO_NET_AC as number), 0) + outsideAc) === 7520.74 && split41.map((x) => `${x.unit}=${x.share}`).join(";") === "OUTSIDE=0.55676;O14572=0.44324"
  && frioF.filter((p) => splitOf(p).length > 1).length === 372, `${sumOf(fuF, "FRIO_NET_AC")} + ${r2(outsideAc)}`);
// PDP and lease expiration by unit.
const expKeys = [...new Set(fuF.flatMap((p) => Object.keys(p).filter((k) => /^EXP_\d{4}$/.test(k))))].sort();
check("Frio units: every unit carries EXP_<year> for exactly the registry's years", expKeys.join(",") === FRIO_EXP_YEARS.map((y) => `EXP_${y}`).join(",") && fuF.every((p) => expKeys.every((k) => typeof p[k] === "number")), expKeys.join(","));
const r4 = (v: number) => Math.round(v * 1e4) / 1e4;
const isOpen = (p: Record<string, unknown>) => p.LEASE_STAT === "PRM Term" || p.LEASE_STAT === "EXT Term";
const badUnit = fuF.filter((u) => {
  const t = partsIn(u.UnitID as string);
  const open = t.filter(({ p }) => isOpen(p));
  const exps = open.map(({ p }) => p.EXP_DATE as string).sort();
  return Math.abs(acOf(t) - (u.FRIO_NET_AC as number)) > 1e-3
    || t.length !== u.FRIO_TRACTS || new Set(t.map(({ p }) => p.LEASE_NO)).size !== u.FRIO_LEASES || (exps[0] ?? null) !== u.NEXT_EXP
    || Math.abs(acOf(t.filter(({ p }) => p.LEASE_STAT === "HBP" || p.LEASE_STAT === "PT HBP")) - (u.HBP_NET_AC as number)) > 1e-3
    || FRIO_EXP_YEARS.some((y) => Math.abs(acOf(open.filter(({ p }) => String(p.EXP_DATE).slice(0, 4) === y)) - (u[`EXP_${y}`] as number)) > 1e-3)
    || Math.abs(t.filter(({ p }) => p.LEASE_STAT === "PRM Term").reduce((a, { p, w }) => a + ((p.EXT_PMT as number) ?? 0) * w, 0) - (u.PRM_EXT_PMT as number)) > 0.01
    || Math.abs(FRIO_EXP_YEARS.reduce((a, y) => a + (u[`EXP_${y}`] as number), 0) - (u.OPEN_NET_AC as number)) > 1e-3
    || Math.abs((u.HBP_NET_AC as number) + (u.OPEN_NET_AC as number) - (u.FRIO_NET_AC as number)) > 1e-3;
});
check("Frio units: tracts, leases, net acres, held, not held by year, earliest expiration and extension payments are each tract's share, on every unit, as the splits say", badUnit.length === 0 && frioF.filter(isOpen).every((p) => typeof p.EXP_DATE === "string"), badUnit.map((u) => u.UnitID).slice(0, 5).join(","));
const yearTot = FRIO_EXP_YEARS.map((y) => `${y}:${r4(fuF.reduce((a, p) => a + (p[`EXP_${y}`] as number), 0)).toFixed(2)}`).join(" ");
check("Frio: not-held net acres in units by year the term ends; 2,321.71 held, 5,144.49 not held", yearTot === "2026:46.92 2027:186.11 2028:369.44 2029:270.59 2030:3131.75 2031:1131.61 2032:4.17 2035:3.89" && sumOf(fuF, "HBP_NET_AC") === 2321.71 && sumOf(fuF, "OPEN_NET_AC") === 5144.49, yearTot);
const pdpSpec = fuL.def.filters!.find((f) => f.id === "pdp")!;
const pdpUnits = fuF.filter((p) => filterValue(pdpSpec, p) === "PDP").map((p) => p.SUMMARY_ID as string).sort();
const wellPdpUnits = [...new Set(fwF.filter((w) => w.Status === "1PDP").map((w) => w.UnitID as string))].sort();
check("Frio PDP filter: 23 units, exactly the units of the 71 PDP wells, every one a named unit", pdpUnits.length === 23 && pdpUnits.join() === wellPdpUnits.join() && fuF.filter((p) => filterValue(pdpSpec, p) === "PDP").every((p) => p["Unit Type"] === "EXISTING"), `${pdpUnits.length}`);
const nonPdp = fuF.filter((p) => filterValue(pdpSpec, p) === "NOT_PDP");
check("Frio non-PDP units: 1,640.84 net acres held, 2030 the biggest year at 3,090.92", sumOf(nonPdp, "HBP_NET_AC") === 1640.84 && sumOf(nonPdp, "EXP_2030") === 3090.92 && nonPdp.length === 161, `${sumOf(nonPdp, "HBP_NET_AC")} ${sumOf(nonPdp, "EXP_2030")}`);
check("Frio units: by split, O14130 holds 38.57 net acres (81 tracts) and O14558 130.50", r2(fuF.find((u) => u.UnitID === "O14130")!.FRIO_NET_AC as number) === 38.57 && fuF.find((u) => u.UnitID === "O14130")!.FRIO_TRACTS === 81 && r2(fuF.find((u) => u.UnitID === "O14558")!.FRIO_NET_AC as number) === 130.5);
check("Frio: TenOaks Point Pleasant net acres total 7,475.13 against Frio's 7,520.74", sumOf(fuF, "NA_ppls") === 7475.13, String(sumOf(fuF, "NA_ppls")));
check("Frio: extension payments on primary-term tracts total $19,254,370 by tract, $19,242,907.46 of it on the parts inside units", Math.round(sumOf(frioF.filter((p) => p.LEASE_STAT === "PRM Term"), "EXT_PMT")) === 19254370 && sumOf(fuF, "PRM_EXT_PMT") === 19242907.46, String(sumOf(fuF, "PRM_EXT_PMT")));
check("Frio: the workbook's None/NA text is restored where the shapefile left it blank", (count(frioF, (p) => p.UNIT_PMT_O).None === 957 && count(frioF, (p) => p.UNIT_PMT_O).Yes === 145 && count(frioF, (p) => p.UNIT_PMT_O).PAID === 3 && count(frioF, (p) => p.UNIT_PMT_O).null === 69), JSON.stringify(count(frioF, (p) => p.UNIT_PMT_O)));
check("Frio: text the shapefile cut at 254 characters is whole again", frioF.some((p) => String(p.WELLS_HBP ?? "").length > 254) && frioF.filter((p) => String(p.LEGAL_DESC ?? "").length > 254).length === 7);

// Geo: three traced maps in one layer, each feature labelled with its map, and
// each new map's zones landing in the townships its image draws them in.
const geoLayer = loaded.find((l) => l.def.id === "opt.geo_overlay")!;
const geoFeatures = geoLayer.data.collection.features;
const perMap = (m: string) => geoFeatures.filter((f) => f.properties!.MAP === m).length;
check("Geo: 9 features from the first map, 6 from AOI 2, 7 from AOI 3, nothing unlabelled", perMap("Paris, West, Brown, Augusta, Washington") === 9 && perMap("AOI 2") === 6 && perMap("AOI 3") === 7 && geoFeatures.length === 22, geoFeatures.map((f) => f.properties!.MAP).join("|"));
const townshipAt = (id: string) => { const a = labelAnchor(geoLayer.data.byId.get(id)!.geometry)!; return hitTest(a, loaded.filter((l) => l.def.id === "ref.townships"))[0]?.feature.properties; };
const aoi3Red = townshipAt("geo-aoi3-red-1");
check("Geo AOI 3: the red patch (sections 5 and 11 on the map) is in German township, Harrison", aoi3Red?.NAME === "German" && aoi3Red?.COUNTY_NAME === "Harrison", JSON.stringify(aoi3Red));
const aoi2Yellow = townshipAt("geo-aoi2-yellow-1");
check("Geo AOI 2: the largest yellow patch (sections 18, 19 and 22 on the map) is in Perry township, Tuscarawas", aoi2Yellow?.NAME === "Perry" && aoi2Yellow?.COUNTY_NAME === "Tuscarawas", JSON.stringify(aoi2Yellow));

// Type curve areas: TC_NUMBER labels 1..30, and greedy placement drops collisions instead of stacking them.
const tc = loaded.find((l) => l.def.id === "opt.tc_areas")!;
const nums = tc.data.collection.features.map((f) => f.properties!.TC_NUMBER as number).sort((a, b) => a - b);
check("TC_NUMBER runs 1..30 and is unique", nums.join(",") === Array.from({ length: 30 }, (_, i) => i + 1).join(","));
// The Frio layers (grouped, off by default) are left out: a Frio unit covers this point.
const tcHits = hitTest([-81.0860, 40.5728], loaded.filter((l) => !l.def.group));
check("with type curve areas on, the TC polygon is the primary hit at Carrollton", tcHits[0]?.def.id === "opt.tc_areas", tcHits.map((h) => h.def.id).join(","));

// Inside a unit, the unit identifies first and the rest of the stack still resolves beneath it.
const inUnit = labelAnchor(odnr.data.byId.get("BOWERSTON_NORTH")!.geometry)!;
const unitHits = hitTest(inUnit, loaded);
check("inside Bowerston North the unit is the primary hit, over its drilling unit, the TC area, township, county and phase window", unitHits.map((h) => h.def.id).join(",") === "opt.odnr_units,opt.drilling_units,opt.tc_areas,ref.townships,ref.counties,ref.phase_windows", unitHits.map((h) => h.def.id).join(","));
check("Bowerston North resolves to its ODNR attributes", unitHits[0]?.feature.properties?.UNIT_NAME === "Bowerston North" && unitHits[0]?.feature.properties?.STATUS === "EFF" && unitHits[0]?.feature.properties?.OPERATOR === "EOG Ohio", JSON.stringify(unitHits[0]?.feature.properties));
const cands = tc.data.collection.features.map((f, i) => { const a = labelAnchor(f.geometry)!; return { id: String(i), x: (a[0] + 81.72) * 400, y: (40.87 - a[1]) * 400, width: 26, height: 20, priority: 1 }; });
const shown = placeLabels(cands, { width: 500, height: 520 });
check("label placement keeps a subset without overlaps at a small viewport", shown.size > 0 && shown.size < cands.length, `${shown.size}/${cands.length}`);
check("label placement keeps every label when the viewport is large", placeLabels(cands.map((c) => ({ ...c, x: c.x * 8, y: c.y * 8 })), { width: 4000, height: 4200 }).size === cands.length);

console.log(failures ? `\n${failures} GIS data check(s) FAILED` : "\nGIS data: all checks passed");
process.exit(failures ? 1 : 0);
