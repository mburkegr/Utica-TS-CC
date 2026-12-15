/** Layer registry: consistent definitions, every asset key resolves through the manifest, every style token is defined for light and dark, legend order covers the phase classes. */
import * as fs from "node:fs"; import * as path from "node:path";
import { LAYER_REGISTRY, REFERENCE_LAYERS, OPTIONAL_LAYERS, PHASE_ORDER, UNIT_STATUS_ORDER, UNIT_STATUS_LABELS, OPERATOR_ALIASES, getLayer, validateRegistry, styleTokens, layersInDrawOrder, legendFor, phaseOf, regionOf, unitStatusLabel, operatorOf, dcPerFt, lateralFt, hearingDate, dcBand, DC_BANDS, resolveSourceUrl, GEO_ZONE_ORDER, GEO_ZONE_LABELS, zoneLabel, geoRiskLabel, FRIO_STATUS_ORDER, FRIO_ATTRIBUTE_LABELS, frioStatusLabel, attributesCsv, FRIO_UNIT_TYPE_ORDER, frioUnitTypeLabel, FRIO_RESCAT_ORDER, frioRescatLabel, FRIO_UNIT_ATTRIBUTE_LABELS, FRIO_WELL_ATTRIBUTE_LABELS, frioWellMix, FRIO_EXP_YEARS, frioExpiryByYear, frioPdpOption, frioPdpLabel, frioUnitSplit, frioUnitSplitText, filterValue, filterOptions, applyLayerFilters, layerTotals, formatTotal, yearOf, hitTest, distanceToLines, pixelToleranceDeg, indexCollection } from "../gis/index";
import manifest from "../gis-data/manifest.json";

const root = path.join(path.dirname(new URL(import.meta.url).pathname), "..");
let failures = 0;
const pos0 = () => getLayer("opt.acreage_position");
const check = (name: string, ok: boolean, detail = "") => { console.log(`  ${ok ? "PASS" : "FAIL"}  ${name}${detail ? "  (" + detail + ")" : ""}`); if (!ok) failures++; };
console.log("\nGIS layer registry");

const issues = validateRegistry(LAYER_REGISTRY, manifest as any);
check("registry validates", issues.length === 0, issues.join("; "));
// Reference layers identify by name alone: the drawer's full attribute list
// still carries GEOID and land area for anyone who wants them.
check("townships, counties and phase windows show a name and no summary rows", ["ref.townships", "ref.counties", "ref.phase_windows"].every((id) => getLayer(id).popup.fields.length === 0));
check("a title-only popup still names its feature", getLayer("ref.counties").popup.title({ NAMELSAD: "Carroll County" }) === "Carroll County" && getLayer("ref.phase_windows").popup.title({ Area: "North Lean Condensate" }) === "North Lean Condensate");
check("the phase legend still classifies, even with the rows gone", phaseOf("North Lean Condensate") === "Lean Condensate" && regionOf("North Lean Condensate") === "North");
check("a popup with no title is still rejected", validateRegistry([{ ...getLayer("ref.counties"), popup: { fields: [] } } as any], manifest as any).some((i) => /needs a title/.test(i)));
check("three reference layers; Geo, type curve areas, drilling units, ODNR units, unit D&C, the three Frio layers and acreage position are the optional layers", REFERENCE_LAYERS.length === 3 && OPTIONAL_LAYERS.map((l) => l.id).join(",") === "opt.geo_overlay,opt.tc_areas,opt.odnr_units,opt.drilling_units,opt.unit_dc,opt.frio_units,opt.frio_leases,opt.frio_wells,opt.acreage_position", OPTIONAL_LAYERS.map((l) => l.id).join(","));
check("every optional layer is off by default and lazy", OPTIONAL_LAYERS.every((l) => l.defaultVisible === false && l.loading === "lazy"));
check("Type Curve Areas: labeled by TC_NUMBER with collision avoidance, above every reference layer in the selection stack", getLayer("opt.tc_areas").label?.field === "TC_NUMBER" && getLayer("opt.tc_areas").label?.avoidCollisions === true && getLayer("opt.tc_areas").selectionPriority > Math.max(...REFERENCE_LAYERS.map((l) => l.selectionPriority)));
check("every manifest layer is referenced by exactly one registry entry", Object.keys((manifest as any).layers).every((k) => LAYER_REGISTRY.filter((l) => l.source.kind === "asset" && l.source.manifestKey === k).length === 1));
check("draw order: phase windows, townships, counties, then operational layers on top", layersInDrawOrder().map((l) => l.id).join(",") === "ref.phase_windows,ref.townships,ref.counties,opt.geo_overlay,opt.tc_areas,opt.drilling_units,opt.odnr_units,opt.unit_dc,opt.frio_units,opt.frio_leases,opt.frio_wells,opt.acreage_position");
check("selection priority: acreage position, Frio wells, Frio leases, Frio units, unit D&C, ODNR units, drilling units, type curve areas, Geo, townships, counties, phase windows", [...LAYER_REGISTRY].sort((a, b) => b.selectionPriority - a.selectionPriority).map((l) => l.id).join(",") === "opt.acreage_position,opt.frio_wells,opt.frio_leases,opt.frio_units,opt.unit_dc,opt.odnr_units,opt.drilling_units,opt.tc_areas,opt.geo_overlay,ref.townships,ref.counties,ref.phase_windows");
// Drilling units are not "units" for analysis: that category keys picks on UNIT_ID, which drilling units do not carry.
const du = getLayer("opt.drilling_units");
check("drilling units sit outside the units category, so select mode neither loads nor picks them", du.category === "wells" && du.renderer === "canvas" && du.idField === "DU_ID");
check("a drilling unit is titled by its pad, else its API number, else generically", du.popup.title({ PAD_ID: 1326 }) === "Well pad 1326" && du.popup.title({ API_WELLNO: "34013206250100" }) === "Well 34013206250100" && du.popup.title({}) === "Drilling unit");
check("county labels on by default, township labels behind a toggle with a minimum zoom", LAYER_REGISTRY.find((l) => l.id === "ref.counties")!.label!.defaultOn === true && LAYER_REGISTRY.find((l) => l.id === "ref.townships")!.label!.defaultOn === false && (LAYER_REGISTRY.find((l) => l.id === "ref.townships")!.label!.minZoom ?? 0) >= 9);
// Phase windows are one unfilled white outline now, not six filled classes.
const phaseLayer = getLayer("ref.phase_windows");
check("the phase legend is a single boundary row", legendFor(phaseLayer).map((e) => e.label).join("|") === "Phase window boundary");
check("phase windows draw unfilled, so the legend swatch is a line", phaseLayer.style.kind === "static" && (phaseLayer.style as any).style.fill === undefined && legendFor(phaseLayer)[0].kind === "line");
check("the phase outline is one shared token, not a colour per class", phaseLayer.style.kind === "static" && (phaseLayer.style as any).style.stroke === "--gis-phase-line");
check("PHASE_ORDER is still the geological order for anything listing phases", PHASE_ORDER.join("|") === "Oil|Rich Condensate|Condensate|Lean Condensate|Wet Gas|Dry Gas");
check("counties keep their own outline token, distinct from townships", getLayer("ref.counties").style.kind === "static" && (getLayer("ref.counties").style as any).style.stroke === "--gis-county-line" && (getLayer("ref.townships").style as any).style.stroke === "--gis-township-line");
check("phase classifier strips region and merges Dry Gas East/West", phaseOf("North Rich Condensate") === "Rich Condensate" && phaseOf("Core Dry Gas East") === "Dry Gas" && phaseOf("South Oil") === "Oil" && regionOf("Core Wet Gas") === "Core");

// Geo: the traced image zones. Toggle reads "Geo"; the colour is the zone, shown capitalized, raw value untouched.
const geo = getLayer("opt.geo_overlay");
check("Geo: named Geo, optional, drawn under the type curve areas and above every reference layer", geo.name === "Geo" && geo.zIndex < getLayer("opt.tc_areas").zIndex && geo.zIndex > Math.max(...REFERENCE_LAYERS.map((l) => l.zIndex)));
check("Geo legend: High risk, Moderate risk, Good, in the red, yellow, green order", legendFor(geo).map((e) => e.label).join("|") === "High risk|Moderate risk|Good" && GEO_ZONE_ORDER.join(",") === "red,yellow,green", legendFor(geo).map((e) => e.label).join("|"));
check("Geo legend swatches keep the zone colours: red is high risk, green is good", legendFor(geo)[0].style.fill === "--gis-geo-red-fill" && legendFor(geo)[2].style.fill === "--gis-geo-green-fill", JSON.stringify(legendFor(geo).map((e) => e.style.fill)));
const geoRow = (label: string, p: Record<string, unknown>) => geo.popup.fields.find((f) => f.label === label)!.derive!(p);
check("Geo popup: titled by rating, with the rating and the raw colour as rows", geo.popup.title({ ZONE: "red" }) === "Geo: High risk" && geoRow("Rating", { ZONE: "yellow" }) === "Moderate risk" && geoRow("Colour", { ZONE: "yellow" }) === "Yellow" && geoRiskLabel("GREEN") === "Good");
check("Geo: an unknown colour shows as itself, a missing one as Unknown", geoRiskLabel("blue") === "Blue" && geoRiskLabel(undefined) === "Unknown" && zoneLabel(undefined) === "Unknown" && Object.keys(GEO_ZONE_LABELS).join(",") === "red,yellow,green");

// Frio Leases: its own toggle, every source field labelled, downloadable as a CSV.
const frio = getLayer("opt.frio_leases");
check("Frio Leases: own optional toggle, ownership category, canvas, drawn and picked just under Acreage Position", frio.name === "Frio Leases" && frio.tier === "optional" && frio.category === "ownership" && frio.renderer === "canvas" && frio.zIndex < getLayer("opt.acreage_position").zIndex && frio.zIndex > getLayer("opt.unit_dc").zIndex && frio.selectionPriority < getLayer("opt.acreage_position").selectionPriority && frio.selectionPriority > getLayer("opt.unit_dc").selectionPriority);
check("Frio legend: primary term, extended term, PT HBP (as filed), held by production", legendFor(frio).map((e) => e.label).join("|") === "Primary term|Extended term|PT HBP|Held by production (HBP)" && FRIO_STATUS_ORDER.join(",") === "PRM Term,EXT Term,PT HBP,HBP", legendFor(frio).map((e) => e.label).join("|"));
check("Frio status: raw code translated at display time, an unknown code shown as filed, a blank as not stated", frioStatusLabel("HBP") === "Held by production (HBP)" && frioStatusLabel("XYZ") === "XYZ" && frioStatusLabel(null) === "Status not stated");
check("Frio popup: titled by lease and tract, dates as m/d/yy", frio.popup.title({ LEASE_NO: 1, FRIO_ID: "1-1" }) === "Frio lease 1 (tract 1-1)" && frio.popup.fields.find((f) => f.key === "EXP_DATE")!.derive!({ EXP_DATE: "2029-11-24" }) === "11/24/29");
check("the three Frio layers offer their attributes as a CSV and label their fields; no other layer opts in", frio.attributeDownload?.filename === "Frio_Lease_Schedule.csv" && frio.attributeLabels === FRIO_ATTRIBUTE_LABELS && LAYER_REGISTRY.filter((l) => l.attributeDownload).map((l) => l.id).sort().join(",") === "opt.frio_leases,opt.frio_units,opt.frio_wells");

// The Frio section: units, leases and wells grouped under one dropdown, each with filters and totals.
const fu = getLayer("opt.frio_units"), fw = getLayer("opt.frio_wells");
check("Frio group: exactly the three Frio layers, nothing else grouped", LAYER_REGISTRY.filter((l) => l.group).map((l) => `${l.id}:${l.group}`).sort().join(",") === "opt.frio_leases:Frio,opt.frio_units:Frio,opt.frio_wells:Frio");
check("Frio Units: drawn under Frio Leases and above Unit D&C; outside the units category so select mode ignores it", fu.zIndex < frio.zIndex && fu.zIndex > getLayer("opt.unit_dc").zIndex && fu.category !== "units" && fu.idField === "UnitID" && fu.geometry === "polygon");
check("Frio Wells: lines, above Frio Leases, under Acreage Position, outside the units category", fw.geometry === "line" && fw.zIndex > frio.zIndex && fw.zIndex < pos0().zIndex && fw.category !== "units" && fw.idField === "PropNum");
check("unit type: named or upside, raw code kept", legendFor(fu).map((e) => e.label).join("|") === "Named unit|Upside (assumed unit)" && FRIO_UNIT_TYPE_ORDER.join(",") === "EXISTING,ASSUMED" && frioUnitTypeLabel(null) === "No unit" && frioUnitTypeLabel("OTHER") === "OTHER");
check("upside units are dashed, named units solid", (fu.style as any).classes.ASSUMED.dashArray && !(fu.style as any).classes.EXISTING.dashArray);
check("well legend: the TenOaks reserve categories in README order", legendFor(fw).map((e) => e.label).join("|") === "Producing (PDP)|Drilled, uncompleted (DUC)|Permitted, not spud|Named unit, not yet permitted|Upside location" && FRIO_RESCAT_ORDER.join(",") === "1PDP,2DUC,3PERM,4PREPERM,5LOC" && frioRescatLabel("9X") === "9X");
check("well legend swatches are lines", legendFor(fw).every((e) => e.kind === "line"));
check("unit popup: well mix leaves out zero counts", frioWellMix({ WELLS: 5, WELLS_PDP: 2, WELLS_DUC: 0, WELLS_LOC: 3 }) === "5: 2 PDP · 3 upside" && frioWellMix({ WELLS: 0 }) === "none");
check("unit popup: earliest expiration as m/d/yy, or none open", fu.popup.fields.find((f) => f.key === "NEXT_EXP")!.derive!({ NEXT_EXP: "2030-05-01" }) === "5/1/30" && fu.popup.fields.find((f) => f.key === "NEXT_EXP")!.derive!({ NEXT_EXP: null }) === "none open");
check("Frio unit and well attribute labels are their own tables", fu.attributeLabels === FRIO_UNIT_ATTRIBUTE_LABELS && fw.attributeLabels === FRIO_WELL_ATTRIBUTE_LABELS);
check("lease unit split: parsed largest first, OUTSIDE kept, junk dropped", JSON.stringify(frioUnitSplit("O14130=0.693353;OUTSIDE=0.306647")) === JSON.stringify([{ unit: "O14130", share: 0.693353 }, { unit: "OUTSIDE", share: 0.306647 }])
  && frioUnitSplit(null).length === 0 && frioUnitSplit("").length === 0 && frioUnitSplit("A=x;B=1").length === 1 && frioUnitSplit("RH SPARGER S NTG HR UNIT=1.000000")[0].unit === "RH SPARGER S NTG HR UNIT");
check("lease popup: net acres and share in each unit, and outside any unit", frioUnitSplitText({ UNIT_SPLIT: "OUTSIDE=0.556760;O14572=0.443240", NET_AC: 89.58999969 }) === "outside any unit: 49.88 ac (55.7%) · O14572: 39.71 ac (44.3%)"
  && frioUnitSplitText({ UNIT_SPLIT: "O14095=1.000000", NET_AC: null }) === "O14095: (100%)" && frioUnitSplitText({}) === null
  && frio.popup.fields.find((f) => f.key === "UNIT_SPLIT")!.derive === frioUnitSplitText && !!FRIO_ATTRIBUTE_LABELS.UNIT_SPLIT);
check("lease filters: status, expiration year, unit type, unit payment, operator, county", (frio.filters ?? []).map((f) => f.id).join(",") === "status,expires,unit_type,unit_payment,operator,county");
check("unit filters: PDP, type, earliest expiration year, operator, county", (fu.filters ?? []).map((f) => f.id).join(",") === "pdp,unit_type,next_exp,operator,county");
const pdpF = fu.filters!.find((f) => f.id === "pdp")!;
check("PDP filter: a unit with a producing well is PDP; none, zero or missing is not; PDP listed first",
  filterValue(pdpF, { WELLS_PDP: 3 }) === "PDP" && filterValue(pdpF, { WELLS_PDP: 0 }) === "NOT_PDP" && filterValue(pdpF, {}) === "NOT_PDP" && frioPdpOption({ WELLS_PDP: 1 }) === "PDP"
  && pdpF.order!.join(",") === "PDP,NOT_PDP" && frioPdpLabel("PDP") === "Has producing wells (PDP)" && frioPdpLabel("NOT_PDP") === "No producing wells");
check("unit popup: not-held net acres by the year the term ends, in year order, years with none left out",
  frioExpiryByYear({ EXP_2031: 1.5, EXP_2027: 12.3, EXP_2028: 0, OPEN_NET_AC: 13.8, NEXT_EXP: "2027-01-01" }) === "2027: 12.30 · 2031: 1.50" && frioExpiryByYear({ EXP_2030: 0 }) === "none"
  && fu.popup.fields.find((f) => /by year/.test(f.label))!.derive!({ EXP_2030: 2 }) === "2030: 2.00" && fu.popup.fields.some((f) => f.key === "HBP_NET_AC"));
check("unit totals: held, not held, one line per expiration year, and PDP wells", ["HBP_NET_AC", "OPEN_NET_AC", ...FRIO_EXP_YEARS.map((y) => `EXP_${y}`), "WELLS_PDP"].every((k) => fu.totals!.some((t) => t.key === k))
  && FRIO_EXP_YEARS.every((y) => FRIO_UNIT_ATTRIBUTE_LABELS[`EXP_${y}`]?.includes(y)));
check("well filters: reserve category, unit type, operator, county", (fw.filters ?? []).map((f) => f.id).join(",") === "category,unit_type,operator,county");
check("yearOf: leading ISO year, else null", yearOf("2030-11-24") === "2030" && yearOf("NA") === null && yearOf(null) === null);
check("a duplicate filter id is rejected", validateRegistry([{ ...frio, filters: [frio.filters![0], frio.filters![0]] }], manifest as any).some((i) => /duplicate filter id/.test(i)));

// Filter mechanics on a small layer.
const tiny = indexCollection(frio, { type: "FeatureCollection", features: [
  { type: "Feature", properties: { FRIO_ID: "a", LEASE_STAT: "HBP", EXP_DATE: "2029-01-01", NET_AC: 1.5, EXT_PMT: 100, UNIT_TYPE: "EXISTING", COUNTY: "Carroll" }, geometry: { type: "Polygon", coordinates: [[[-81, 40], [-80.9, 40], [-80.9, 40.1], [-81, 40]]] } },
  { type: "Feature", properties: { FRIO_ID: "b", LEASE_STAT: "PRM Term", EXP_DATE: "2030-01-01", NET_AC: 2, EXT_PMT: 250.4, UNIT_TYPE: "ASSUMED", COUNTY: "Carroll" }, geometry: { type: "Polygon", coordinates: [[[-81.2, 40], [-81.1, 40], [-81.1, 40.1], [-81.2, 40]]] } },
  { type: "Feature", properties: { FRIO_ID: "c", LEASE_STAT: null, EXP_DATE: null, NET_AC: null, UNIT_TYPE: "ASSUMED", COUNTY: "Stark" }, geometry: { type: "Polygon", coordinates: [[[-81.4, 40], [-81.3, 40], [-81.3, 40.1], [-81.4, 40]]] } },
] } as any);
const fspec = (id: string) => frio.filters!.find((f) => f.id === id)!;
check("filterValue: derived year, blank as empty string", filterValue(fspec("expires"), { EXP_DATE: "2030-01-01" }) === "2030" && filterValue(fspec("status"), { LEASE_STAT: null }) === "");
const statusOpts = filterOptions(fspec("status"), tiny.collection.features);
check("filterOptions: legend order first, labels translated, blank last", statusOpts.map((o) => `${o.label}=${o.count}`).join("|") === "Primary term=1|Held by production (HBP)=1|Status not stated=1", statusOpts.map((o) => `${o.label}=${o.count}`).join("|"));
check("filterOptions: years sort by value", filterOptions(fspec("expires"), tiny.collection.features).map((o) => o.label).join("|") === "2029|2030|No date");
check("no selection returns the same data object", applyLayerFilters(frio, tiny, {}) === tiny && applyLayerFilters(frio, tiny, { status: [] }) === tiny);
const oneType = applyLayerFilters(frio, tiny, { unit_type: ["ASSUMED"] });
check("one filter keeps any ticked option and re-indexes", oneType.featureCount === 2 && oneType.byId.has("b") && oneType.byId.has("c") && !oneType.byId.has("a") && oneType.bbox[0] === -81.4);
const two = applyLayerFilters(frio, tiny, { unit_type: ["ASSUMED"], county: ["Carroll"] });
check("two filters combine with AND", two.featureCount === 1 && two.byId.has("b"));
check("a blank option filters blanks", applyLayerFilters(frio, tiny, { status: [""] }).byId.has("c") && applyLayerFilters(frio, tiny, { status: [""] }).featureCount === 1);
check("nothing matching gives an empty layer, not the whole one", applyLayerFilters(frio, tiny, { county: ["Noble"] }).featureCount === 0);
const tt = layerTotals(frio.totals!, tiny.collection.features);
check("totals sum numbers and skip nulls", tt[0].value === 3.5 && tt[2].value === 350.4 && formatTotal(tt[0].total, tt[0].value) === "3.50" && formatTotal(tt[2].total, tt[2].value) === "$350" && formatTotal({ key: "x", label: "x", format: "integer" }, 1234.4) === "1,234");

// Line picking: within tolerance of a lateral, nearest first; never without a tolerance.
const lines = indexCollection(fw, { type: "FeatureCollection", features: [
  { type: "Feature", properties: { PropNum: "W1" }, geometry: { type: "LineString", coordinates: [[-81, 40], [-81, 40.05]] } },
  { type: "Feature", properties: { PropNum: "W2" }, geometry: { type: "LineString", coordinates: [[-80.999, 40], [-80.999, 40.05]] } },
] } as any);
const tol = pixelToleranceDeg(6, 14, 40);
check("pixel tolerance: 6 px at zoom 14 and latitude 40 is 6 × 360 × cos(40°) / (256 × 2^14) degrees, about 44 m", Math.abs(tol - (6 * 360 * Math.cos((40 * Math.PI) / 180)) / (256 * 16384)) < 1e-12 && tol > 0.00039 && tol < 0.0004, String(tol));
const lh = hitTest([-80.9994, 40.02], [{ def: fw, data: lines }], 0.0005);
check("a click near two laterals picks both, nearest first", lh.map((h) => h.featureId).join(",") === "W2,W1", lh.map((h) => h.featureId).join(","));
check("a click away from the laterals picks none", hitTest([-80.99, 40.02], [{ def: fw, data: lines }], 0.0005).length === 0);
check("lines are never picked without a tolerance", hitTest([-81, 40.02], [{ def: fw, data: lines }]).length === 0);
check("distance to a line is measured to the segment, not past its end", Math.abs(distanceToLines([-81, 40.06], lines.collection.features[0].geometry, 1) - 0.01) < 1e-9);
// attributesCsv: one column per key in first-seen order, nulls blank, commas, quotes and line breaks quoted.
const csv = attributesCsv([{ properties: { A: 1, B: "x, y" } }, { properties: { A: null, C: 'say "hi"\nthen' } }, { properties: null }]);
check("attributesCsv quotes what needs quoting and unions the keys", csv === 'A,B,C\r\n1,"x, y",\r\n,,"say ""hi""\nthen"\r\n,,\r\n', JSON.stringify(csv));

// Acreage Position: our own tracts, on top of everything, outside the units category so select mode ignores it.
const pos = getLayer("opt.acreage_position");
check("Acreage Position: named for the toggle, ownership category, canvas, drawn and picked above every other layer", pos.name === "Acreage Position" && pos.category === "ownership" && pos.renderer === "canvas" && LAYER_REGISTRY.every((l) => l === pos || (l.zIndex < pos.zIndex && l.selectionPriority < pos.selectionPriority)));
check("Acreage Position legend: Leasehold, Minerals", legendFor(pos).map((e) => e.label).join("|") === "Leasehold|Minerals");
check("Acreage Position popup: titled by category and tract, effective date shown as m/d/yy", pos.popup.title({ CATEGORY: "Leasehold", TRACT_ID: "18512_0002" }) === "Leasehold 18512_0002" && pos.popup.fields.find((f) => f.key === "EFFECTIVE_DATE")!.derive!({ EFFECTIVE_DATE: "2024-04-23" }) === "4/23/24");

// ODNR Units: the unit layer is canvas-rendered (829 polygons), keyed on UNIT_ID and styled by order status.
const units = getLayer("opt.odnr_units");
check("ODNR Units: canvas renderer, unlabeled, drawn and selected above the type curve areas", units.renderer === "canvas" && units.label === undefined && units.zIndex > getLayer("opt.tc_areas").zIndex && units.selectionPriority > getLayer("opt.tc_areas").selectionPriority);
check("ODNR Units: identity UNIT_ID, name UNIT_NAME, category units", units.idField === "UNIT_ID" && units.nameField === "UNIT_NAME" && units.category === "units");
check("ODNR Units legend is keyed on the raw status codes in process order", legendFor(units).map((e) => e.key).join("|") === UNIT_STATUS_ORDER.join("|"));
check("ODNR Units popup carries operator, order, status, formation, acres and vintage", units.popup.fields.map((f) => f.key).join(",") === "OPERATOR,ORDER_NO,STATUS,FORMATION,ACRES,EDIT_DATE");

// Status: the raw code keys the style; every reader-facing surface shows the official ODNR expansion.
check("legend shows the expanded ODNR status names, not the codes", legendFor(units).map((e) => e.label).join("|") === "Pending|Effective|Chief's Order Issued|No Longer Effective", legendFor(units).map((e) => e.label).join("|"));
check("status expansions match the ODNR mappings", unitStatusLabel("PEN") === "Pending" && unitStatusLabel("EFF") === "Effective" && unitStatusLabel("COI") === "Chief's Order Issued" && unitStatusLabel("NLE") === "No Longer Effective");
check("status lookup tolerates case and padding, and passes an unknown code through", unitStatusLabel(" eff ") === "Effective" && unitStatusLabel("XYZ") === "XYZ" && unitStatusLabel("") === "Unknown" && unitStatusLabel(null) === "Unknown");
check("the popup derives the expanded status and leaves STATUS untouched", units.popup.fields.find((f) => f.key === "STATUS")!.derive!({ STATUS: "COI" }) === "Chief's Order Issued");
check("NLE is registered with a style although the current extract has none", Object.keys(UNIT_STATUS_LABELS).every((c) => (units.style as any).classes[c]) && (units.style as any).classes.NLE.dashArray !== undefined);

// Operator: an alias map, not an edit to the source. Aliases are approved explicitly, never inferred.
check("approved operator aliases canonicalize", operatorOf("Gulfport Energy Transferred to Gulfport Appalachia") === "Gulfport Appalachia" && operatorOf("Gulfport Appalachia") === "Gulfport Appalachia" && operatorOf("Gulfport Energy") === "Gulfport Appalachia" && operatorOf("INR Onio") === "INR Ohio" && operatorOf("INR Ohio") === "INR Ohio");
check("operator matching ignores case and collapses whitespace", operatorOf("  gulfport   energy  ") === "Gulfport Appalachia" && operatorOf("inr onio") === "INR Ohio");
check("EOG Ohio, EOG Resources, Eclipse and OG Resources are one operator, shown as EOG", ["EOG Ohio", "EOG Resources", "Eclipse", "OG Resources"].every((v) => operatorOf(v) === "EOG"));
check("any EOG or EAP filing, and Encino Acquisition Partners, shows as EOG", ["EOG", "eog  ohio", "EOG Production Co", "EAP", "EAP Ohio", "Encino Acquisition Partners"].every((v) => operatorOf(v) === "EOG"), ["EAP Ohio", "Encino Acquisition Partners"].map(operatorOf).join(" | "));
check("the EOG/EAP rule needs a whole word: look-alikes pass through as filed", operatorOf("EOGX Energy") === "EOGX Energy" && operatorOf("Geog") === "Geog" && operatorOf("Eapton") === "Eapton");
check("Rice Drilling D files under EQT", operatorOf("Rice Drilling D") === "EQT");
check("an unaliased operator passes through as filed", operatorOf("Ascent") === "Ascent" && operatorOf("Hilcorp Energy") === "Hilcorp Energy");
check("Tiburon is an operator in its own right, not folded into Tiburon Oil and Gas Ohio", operatorOf("Tiburon") === "Tiburon" && operatorOf("Tiburon Oil and Gas Ohio") === "Tiburon Oil and Gas Ohio");
check("the alias map holds only the approved entries", Object.keys(OPERATOR_ALIASES).sort().join("|") === ["gulfport energy transferred to gulfport appalachia", "gulfport appalachia", "gulfport energy", "inr onio", "inr ohio", "encino acquisition partners", "eclipse", "og resources", "rice drilling d", "grenadier", "grenadier energy", "grenadier energy iii", "tiburon oil & gas ohio", "tiburon oil and gas ohio"].sort().join("|"), Object.keys(OPERATOR_ALIASES).join(" | "));
check("the popup derives the canonical operator and leaves OPERATOR untouched", units.popup.fields.find((f) => f.key === "OPERATOR")!.derive!({ OPERATOR: "Gulfport Energy" }) === "Gulfport Appalachia");

// Unit D&C: the layer exists to show a number on the map, so its label is on by default.
const dc = getLayer("opt.unit_dc");
check("Unit D&C: canvas renderer, drawn and selected above the units layer", dc.renderer === "canvas" && dc.zIndex > getLayer("opt.odnr_units").zIndex && dc.selectionPriority > getLayer("opt.odnr_units").selectionPriority);
check("Unit D&C: labels on by default, with collision avoidance and no toggle needed", dc.label?.defaultOn === true && dc.label?.avoidCollisions === true && dc.label?.field === "DC_PER_FT");
check("the label reads dollars per foot, rounded", dc.label!.derive!({ DC_PER_FT: 747.51 }) === "$748/ft" && dc.label!.derive!({ DC_PER_FT: 1307.54 }) === "$1,308/ft");
check("a missing D&C labels as n/a rather than NaN", dcPerFt(undefined) === "n/a" && dcPerFt(null) === "n/a" && dcPerFt("747") === "n/a");
check("Unit D&C popup leads with D&C then the hearing date, and carries the unit acreage", dc.popup.fields.map((f) => f.key).join(",") === "DC_PER_FT,HEARING_DATE,WELLS,AVG_LATERAL_FT,ACRES,OPERATOR,STATUS");
check("hearing dates render short, without a timezone shifting the day", hearingDate("2025-06-18") === "6/18/25" && hearingDate("2026-10-21") === "10/21/26" && hearingDate("2024-01-01") === "1/1/24" && hearingDate("2025-12-31") === "12/31/25");
check("a malformed or missing hearing date degrades rather than throwing", hearingDate("") === "n/a" && hearingDate(null) === "n/a" && hearingDate("not a date") === "not a date");
check("lateral length carries its unit", lateralFt(18595) === "18,595 ft" && lateralFt(undefined) === "n/a");
// The heatmap: six cost bands, cheapest first, with an exclusive upper bound.
check("the legend lists six cost bands cheapest first", legendFor(dc).map((e) => e.label).join(" | ") === "< $500/ft | $500 - 600/ft | $600 - 700/ft | $700 - 800/ft | $800 - 900/ft | $900+/ft", legendFor(dc).map((e) => e.label).join(" | "));
check("a cost lands in the band the legend names", dcBand(412) === "u500" && dcBand(550) === "d500" && dcBand(650) === "d600" && dcBand(750) === "d700" && dcBand(850) === "d800" && dcBand(1307.54) === "d900");
check("band edges are exclusive upper bounds, so 600 is a 600-700 unit", dcBand(499.99) === "u500" && dcBand(500) === "d500" && dcBand(599.99) === "d500" && dcBand(600) === "d600" && dcBand(900) === "d900");
check("a missing or non-numeric cost falls through to the fallback style", dcBand(undefined) === "unknown" && dcBand(null) === "unknown" && dcBand("700") === "unknown" && dcBand(NaN) === "unknown");
check("every band has its own fill token and they are all distinct", (() => { const fills = DC_BANDS.map((b) => (dc.style as any).classes[b.key].fill); return new Set(fills).size === 6 && fills.every((f: string) => /^--gis-dc-[a-z0-9]+-fill$/.test(f)); })());
check("bands share one outline, so the fill alone carries the value", DC_BANDS.every((b) => (dc.style as any).classes[b.key].stroke === "--gis-dc-line"));
check("the D&C popup derives operator and status the same way the units layer does", dc.popup.fields.find((f) => f.key === "OPERATOR")!.derive!({ OPERATOR: "EOG Ohio" }) === "EOG" && dc.popup.fields.find((f) => f.key === "STATUS")!.derive!({ STATUS: "EFF" }) === "Effective");

// Style tokens defined in ui/gis/gis.css for light, system dark and forced dark.
const css = fs.readFileSync(path.join(root, "ui/gis/gis.css"), "utf8");
const blockOf = (re: RegExp) => { const m = re.exec(css); return m ? m[0] : ""; };
const light = blockOf(/^:root\{[\s\S]*?\}/m), sysDark = blockOf(/@media \(prefers-color-scheme: dark\)\{[\s\S]*?\n\}/), attrDark = blockOf(/:root\[data-theme="dark"\]\{[\s\S]*?\}/);
const tokens = styleTokens().concat(["--gis-highlight-line", "--gis-highlight-fill", "--gis-label-tc-text", "--gis-label-tc-bg", "--gis-label-tc-ring", "--gis-label-dc-text", "--gis-label-dc-bg", "--gis-label-dc-ring"]);
const missing = (b: string) => tokens.filter((t) => !b.includes(`${t}:`));
check("every registry style token is defined for light", missing(light).length === 0, missing(light).join(","));
check("every registry style token is defined for system dark", missing(sysDark).length === 0, missing(sysDark).join(","));
check("every registry style token is defined for forced dark", missing(attrDark).length === 0, missing(attrDark).join(","));
check("system dark block guarded against a viewer-forced light theme", sysDark.includes(':root:not([data-theme="light"])'));

// Asset resolution: unpublished layers resolve to null (surfaced as "not published"), published ones to /_blob/<id>.
const c = LAYER_REGISTRY[0];
const unpub = { layers: { [(c.source as any).manifestKey]: { file: "", sha256: "", asset: { id: "", url: "" } } } };
const pub = { layers: { [(c.source as any).manifestKey]: { file: "", sha256: "", asset: { id: "abc", url: "/_blob/abc" } } } };
check("unpublished asset resolves to null", resolveSourceUrl(c, unpub as any) === null);
check("published asset resolves to its /_blob url", resolveSourceUrl(c, pub as any) === "/_blob/abc");
const published = Object.values((manifest as any).layers).filter((l: any) => l.asset.url).length;
console.log(`  info  manifest: ${published}/${Object.keys((manifest as any).layers).length} layers have published asset urls`);

console.log(failures ? `\n${failures} registry check(s) FAILED` : "\nGIS registry: all checks passed");
process.exit(failures ? 1 : 0);
