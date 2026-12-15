/**
 * Layer Library. Reference layers are permanent and load when the GIS opens;
 * optional layers (none yet) are off by default and lazy-load on first toggle.
 * The map draws whatever is registered here; it has no dataset-specific code.
 */
import { tcBaseLateral, tcOilEur, tcGasEur, tcCurveName } from "../tcCurves";
import type { LayerDefinition, LayerFilter, PathStyle, StyleToken } from "./types";
import { yearOf } from "../filters";

const REGION_PREFIX = /^(Core|North|South)\s+/;
/** "North Rich Condensate" → "Rich Condensate"; "Core Dry Gas East" → "Dry Gas". */
export function phaseOf(area: unknown): string { return String(area ?? "").replace(REGION_PREFIX, "").replace(/^Dry Gas (East|West)$/, "Dry Gas"); }
export function regionOf(area: unknown): string { const m = REGION_PREFIX.exec(String(area ?? "")); return m ? m[1] : ""; }

/**
 * Geologically ordered from oil to dry gas. The windows are no longer drawn in
 * these colours — they are an unfilled white outline, because the coloured
 * fills made the map too busy under the operational layers — but the order is
 * still the right one for anything that lists the phases, and `phaseOf` and
 * `regionOf` still derive them from the `Area` attribute.
 */
export const PHASE_ORDER = ["Oil", "Rich Condensate", "Condensate", "Lean Condensate", "Wet Gas", "Dry Gas"] as const;

export const REFERENCE_LAYERS: LayerDefinition[] = [
  {
    id: "ref.phase_windows", name: "Utica Phase Windows", category: "reference", tier: "reference", geometry: "polygon",
    source: { kind: "asset", manifestKey: "phase_windows" }, loading: "eager", defaultVisible: true, renderer: "svg",
    zIndex: 10, idField: "Area", nameField: "Area", selectable: true, selectionPriority: 10,
    description: "Interpreted Utica/Point Pleasant fluid windows by region (Core, North, South). Drawn unfilled beneath county and township lines; click one to read its area name. The source `Id` attribute is 0 for every polygon, so `Area` is the feature identity.",
    attribution: "Internal interpretation (OH_TC_Areas)",
    // The title is the full area name, so Region and Phase rows would only
    // repeat it; `regionOf` and `phaseOf` still drive the legend classes.
    popup: { title: (p) => String(p.Area ?? "Phase window"), fields: [] },
    // No fill and one white outline: the phase is read from the popup title, not
    // from a colour, and six filled classes under the unit layers was too much.
    style: { kind: "static", legendLabel: "Phase window boundary", style: { stroke: "--gis-phase-line", weight: 1.6, opacity: 0.9 } },
  },
  {
    id: "ref.townships", name: "Townships", category: "reference", tier: "reference", geometry: "polygon",
    source: { kind: "asset", manifestKey: "townships" }, loading: "eager", defaultVisible: true, renderer: "svg",
    zIndex: 20, idField: "GEOID", nameField: "NAME", selectable: true, selectionPriority: 30,
    description: "Civil township boundaries for the ten Utica-area counties.", attribution: "US Census TIGER/Line 2025 (county subdivisions)",
    // Name only: a click is asking "which township is this", and the drawer's
    // full attribute list is there for anyone who wants GEOID or land area.
    popup: { title: (p) => String(p.NAMELSAD ?? p.NAME ?? "Township"), fields: [] },
    label: { field: "NAME", defaultOn: false, toggleLabel: "Township Names", minZoom: 10, className: "gis-label gis-label-township" },
    style: { kind: "static", legendLabel: "Township boundary", style: { stroke: "--gis-township-line", weight: 0.9, dashArray: "4 3", opacity: 0.95, fill: "--gis-township-fill", fillOpacity: 0 } },
  },
  {
    id: "ref.counties", name: "Counties", category: "reference", tier: "reference", geometry: "polygon",
    source: { kind: "asset", manifestKey: "counties" }, loading: "eager", defaultVisible: true, renderer: "svg",
    zIndex: 30, idField: "GEOID", nameField: "NAME", selectable: true, selectionPriority: 20,
    description: "County boundaries: Belmont, Carroll, Columbiana, Guernsey, Harrison, Jefferson, Monroe, Noble, Stark, Tuscarawas.", attribution: "US Census TIGER/Line 2025 (counties)",
    popup: { title: (p) => String(p.NAMELSAD ?? p.NAME ?? "County"), fields: [] },
    label: { field: "NAME", defaultOn: true, className: "gis-label gis-label-county" },
    style: { kind: "static", legendLabel: "County boundary", style: { stroke: "--gis-county-line", weight: 2, opacity: 1, fill: "--gis-county-fill", fillOpacity: 0.05 } },
  },
];

/**
 * ODNR unitization order status. The raw code is what the source files and what
 * stays in the feature's STATUS property; these are the official ODNR expansions,
 * used wherever a status is shown to a reader (legend, popup, detail drawer).
 * NLE does not occur in the current extract but is registered so a data refresh
 * that introduces it renders with a style and a label instead of the fallback.
 */
export const UNIT_STATUS_LABELS: Record<string, string> = {
  PEN: "Pending",
  EFF: "Effective",
  COI: "Chief's Order Issued",
  NLE: "No Longer Effective",
};
/** Legend order: the order of an application through the process. */
export const UNIT_STATUS_ORDER = ["PEN", "EFF", "COI", "NLE"] as const;
/** Expanded status name for display; unknown codes show verbatim rather than being hidden. */
export function unitStatusLabel(code: unknown): string {
  const k = String(code ?? "").trim().toUpperCase();
  return UNIT_STATUS_LABELS[k] ?? (k || "Unknown");
}
const unitStatusClass = (code: string, token: string, dashArray?: string): PathStyle & { label: string } => ({
  label: UNIT_STATUS_LABELS[code], stroke: `--gis-unit-${token}-line` as StyleToken, weight: 1.6, opacity: 1, dashArray,
  fill: `--gis-unit-${token}-fill` as StyleToken, fillOpacity: 0.18,
});

/**
 * Operator canonicalization. ODNR files an operator name free-form, so one
 * company arrives under several spellings. Display, legends and grouping use
 * the canonical name; the filed value is never rewritten — it stays in the
 * feature's OPERATOR property and shows in the detail drawer's full attribute
 * list. Keys are the filed value, whitespace-collapsed and lower-cased.
 *
 * Entries are added only on explicit approval, never inferred from a name that
 * merely looks like a variant of another.
 */
export const OPERATOR_ALIASES: Record<string, string> = {
  "gulfport energy transferred to gulfport appalachia": "Gulfport Appalachia",
  "gulfport appalachia": "Gulfport Appalachia",
  "gulfport energy": "Gulfport Appalachia",
  "inr onio": "INR Ohio",
  "inr ohio": "INR Ohio",
  // EOG: any filed name starting "EOG" or "EAP" also maps here (see
  // operatorOf). EAP is Encino Acquisition Partners, which EOG acquired; the
  // Eclipse unit is now EOG's, and "OG Resources" is a dropped leading E.
  "encino acquisition partners": "EOG",
  "eclipse": "EOG",
  "og resources": "EOG",
  // EQT acquired Rice Energy in 2017.
  "rice drilling d": "EQT",
  // Approved by the owner, 2026-12-07: the Grenadier filings are one operator.
  "grenadier": "Grenadier Energy",
  "grenadier energy": "Grenadier Energy",
  "grenadier energy iii": "Grenadier Energy",
  // Approved by the owner, 2026-12-07: "&" and "and" are one filing.
  "tiburon oil & gas ohio": "Tiburon Oil and Gas Ohio",
  "tiburon oil and gas ohio": "Tiburon Oil and Gas Ohio",
  // "Tiburon" is deliberately absent: it is an active operator in its own
  // right, not a short spelling of "Tiburon Oil and Gas Ohio".
};
/** Approved by the owner: every EOG or EAP filing ("EOG Ohio", "EOG Resources", "EAP Ohio", ...) is EOG. */
const EOG_PREFIX = /^(eog|eap)\b/;
/**
 * Shown for a unit ODNR filed with no operator (Alabaster NE STC NB in the
 * 2026-12-01 extract), so it still has a name in the popup, search and the
 * operator filter, which would otherwise drop it and undercount the layer.
 */
export const OPERATOR_NOT_FILED = "Operator not filed";
/** Canonical operator name for display and grouping; an unaliased name passes through as filed. */
export function operatorOf(value: unknown): string {
  const raw = String(value ?? "").replace(/\s+/g, " ").trim();
  if (!raw) return OPERATOR_NOT_FILED;
  const key = raw.toLowerCase();
  return OPERATOR_ALIASES[key] ?? (EOG_PREFIX.test(key) ? "EOG" : raw);
}

/** Drilling unit popup title: ODNR keys a merged pad unit by its pad, a lone well by its API number. */
export function drillingUnitTitle(p: Record<string, unknown>): string {
  return p.PAD_ID ? `Well pad ${p.PAD_ID}` : p.API_WELLNO ? `Well ${p.API_WELLNO}` : "Drilling unit";
}

// ---------------------------------------------------------------------------
// D&C display
// ---------------------------------------------------------------------------

const whole = new Intl.NumberFormat("en-US", { maximumFractionDigits: 0 });
/** Drilling and completion cost, dollars per lateral foot: the map label and the popup both read this. */
export function dcPerFt(value: unknown): string { return typeof value === "number" ? `$${whole.format(value)}/ft` : "n/a"; }
/** Lateral length with its unit, so the popup row is readable without a column header. */
export function lateralFt(value: unknown): string { return typeof value === "number" ? `${whole.format(value)} ft` : "n/a"; }

/**
 * D&C cost bands, cheapest first: the heatmap ramp runs dark green through
 * yellow to red. `max` is exclusive, so $600/ft falls in the 600-700 band.
 *
 * The ramp is deliberately multi-hue rather than one-hue light-to-dark,
 * because cheap-to-expensive is read as green-to-red here. The values were
 * stepped so that every adjacent pair clears a normal-vision OKLab ΔE of 15
 * and the colour-vision-deficient floor, in both themes; each unit also
 * carries its exact cost as a label, so colour is never the only encoding.
 */
export const DC_BANDS = [
  { key: "u500", label: "< $500/ft", max: 500 },
  { key: "d500", label: "$500 - 600/ft", max: 600 },
  { key: "d600", label: "$600 - 700/ft", max: 700 },
  { key: "d700", label: "$700 - 800/ft", max: 800 },
  { key: "d800", label: "$800 - 900/ft", max: 900 },
  { key: "d900", label: "$900+/ft", max: Infinity },
] as const;

/** Band key for a cost; a non-numeric cost falls to the registry's fallback style. */
export function dcBand(value: unknown): string {
  if (typeof value !== "number" || !Number.isFinite(value)) return "unknown";
  for (const b of DC_BANDS) if (value < b.max) return b.key;
  return "d900";
}

const dcClass = (key: string, label: string): PathStyle & { label: string } => ({
  // One shared outline for every band: the fill carries the value, and six
  // competing stroke colours would only muddy it.
  label, stroke: "--gis-dc-line", weight: 1.2, opacity: 0.9,
  fill: `--gis-dc-${key}-fill` as StyleToken, fillOpacity: 0.62,
});

/**
 * "2025-06-18" → "6/18/25". Parsed from the string rather than through Date,
 * which would shift the day across a timezone for a date-only value.
 */
export function hearingDate(value: unknown): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(value ?? "").trim());
  return m ? `${Number(m[2])}/${Number(m[3])}/${m[1].slice(2)}` : String(value ?? "") || "n/a";
}

/** Geo overlay zones, as the source image colours them. */
export const GEO_ZONE_ORDER = ["red", "yellow", "green"] as const;
/** "red" → "Red". The raw value stays lowercase in the data. */
export function zoneLabel(value: unknown): string { const s = String(value ?? "").trim(); return s ? s[0].toUpperCase() + s.slice(1).toLowerCase() : "Unknown"; }
/** What each colour means, per the owner: red high risk, yellow moderate, green good. Keyed by the raw ZONE. */
export const GEO_ZONE_LABELS: Record<(typeof GEO_ZONE_ORDER)[number], string> = { red: "High risk", yellow: "Moderate risk", green: "Good" };
/** "red" → "High risk". An unrecognised colour shows as the colour itself rather than being hidden. */
export function geoRiskLabel(value: unknown): string { const k = String(value ?? "").trim().toLowerCase(); return (GEO_ZONE_LABELS as Record<string, string>)[k] ?? zoneLabel(value); }

/** Frio lease status as filed (LEASE_STAT), in the legend's order. */
export const FRIO_STATUS_ORDER = ["PRM Term", "EXT Term", "PT HBP", "HBP"] as const;
const FRIO_STATUS_LABELS: Record<string, string> = { "PRM Term": "Primary term", "EXT Term": "Extended term", HBP: "Held by production (HBP)" };
/** "PRM Term" → "Primary term". PT HBP, and any code not listed, shows as filed. */
export function frioStatusLabel(value: unknown): string { const s = String(value ?? "").trim(); return FRIO_STATUS_LABELS[s] ?? (s || "Status not stated"); }
/** Readable names for the Frio lease schedule's source fields, shown beside the raw key in the detail drawer. */
export const FRIO_ATTRIBUTE_LABELS: Record<string, string> = {
  FRIO_ID: "Tract ID (lease no.-record)", SOURCE_ROW: "Shapefile record no.",
  LEASE_NO: "Lease no.", OGL_REC: "Recording no.", BOOK: "Book", PAGE: "Page", LESSOR: "Lessor", LESSEE: "Lessee",
  OGL_DATE: "Lease date", PRIM_TERM: "Primary term (yrs)", EXP_DATE: "Expiration date", EXT_TERM: "Extension term (yrs)",
  LEASE_STAT: "Lease status", WELLS_HBP: "Wells holding by production", STATE: "State", COUNTY: "County", TOWNSHIP: "Township",
  MAPPING: "Mapping", SEC: "Section", TWN: "Survey township", RNG: "Range", TAX_PARCEL: "Tax parcel", LEGAL_DESC: "Legal description",
  DEPTHS: "Depths", GROSS_AC: "Gross acres", OGL_MI: "Lease mineral interest", OGL_WI: "Lease working interest",
  TRACT_WI: "Tract working interest", NET_AC: "Net acres", FRIO_ROY: "Royalty", LESSEE_NRI: "Lessee NRI", TRACT_NRI: "Tract NRI",
  NRI_NET_AC: "NRI net acres", EXT_PMT_DT: "Extension payment date", EXT_USD_AC: "Extension $/acre", EXT_PMT: "Extension payment ($)",
  UNIT_PMT_O: "Unit payment", UNIT_USDAC: "Unit payment $/acre", UNIT_PMT: "Unit payment ($)", COST_FREE: "Cost-free royalty",
  SURF_USE: "Surface use", ROFR: "Right of first refusal", CONSENT: "Consent", NOTIFY_ASM: "Notice of assignment",
  PUGH: "Pugh clause", PUGH_NOTES: "Pugh notes", POOLING: "Pooling", POOL_SIZE: "Pool size", SHUTIN: "Shut-in", SHUTIN_NTS: "Shut-in notes",
  FORCE_MAJ: "Force majeure", OGL_OBLIG: "Lease obligations", OGL_OBL_NT: "Obligation notes", ADD_PROV: "Additional provisions",
  GEOM_NOTE: "Geometry note", Join_Count: "Units intersected (count)", Maj_UnitID: "Unit (largest overlap)", All_UnitID: "All units intersected",
  UNIT_SPLIT: "Share of the tract's mapped area in each unit (OUTSIDE = in no unit)",
  UNIT_TYPE: "Unit type of that unit", UNIT_OPER: "Operator of that unit",
};

/** TenOaks unit type (Unit Summary "Unit Type"): EXISTING is an operator-named unit, ASSUMED a unit TenOaks expects (upside). */
export const FRIO_UNIT_TYPE_ORDER = ["EXISTING", "ASSUMED"] as const;
const FRIO_UNIT_TYPE_LABELS: Record<string, string> = { EXISTING: "Named unit", ASSUMED: "Upside (assumed unit)" };
export function frioUnitTypeLabel(value: unknown): string { const s = String(value ?? "").trim(); return FRIO_UNIT_TYPE_LABELS[s] ?? (s || "No unit"); }

/** TenOaks reserve category (RSV_CAT), in the order the README defines them. */
export const FRIO_RESCAT_ORDER = ["1PDP", "2DUC", "3PERM", "4PREPERM", "5LOC"] as const;
const FRIO_RESCAT_LABELS: Record<string, string> = {
  "1PDP": "Producing (PDP)", "2DUC": "Drilled, uncompleted (DUC)", "3PERM": "Permitted, not spud",
  "4PREPERM": "Named unit, not yet permitted", "5LOC": "Upside location",
};
/** "1PDP" → "Producing (PDP)". An unlisted code shows as filed. */
export function frioRescatLabel(value: unknown): string { const s = String(value ?? "").trim(); return FRIO_RESCAT_LABELS[s] ?? (s || "Not stated"); }

/**
 * The years in which an open (primary or extended term) Frio tract's term ends, as filed.
 * Each Frio unit carries EXP_<year> for every one of them (gis-data/scripts/build_frio.py,
 * tract_fields); tests/gis_data.test.ts checks this list against the layer.
 */
export const FRIO_EXP_YEARS = ["2026", "2027", "2028", "2029", "2030", "2031", "2032", "2035"] as const;

const acres2 = new Intl.NumberFormat("en-US", { maximumFractionDigits: 2, minimumFractionDigits: 2 });
/** "2027: 12.30 · 2030: 45.00" over a unit's EXP_<year> net acres, years with none left out. */
export function frioExpiryByYear(p: Record<string, unknown>): string {
  const bits = Object.keys(p).filter((k) => /^EXP_\d{4}$/.test(k)).sort()
    .flatMap((k) => (typeof p[k] === "number" && (p[k] as number) > 0 ? [`${k.slice(4)}: ${acres2.format(p[k] as number)}`] : []));
  return bits.length ? bits.join(" · ") : "none";
}

/** PDP if the unit has a producing well, else not: the Frio Units PDP filter. */
export function frioPdpOption(p: Record<string, unknown>): string { return typeof p.WELLS_PDP === "number" && p.WELLS_PDP > 0 ? "PDP" : "NOT_PDP"; }
export function frioPdpLabel(v: string): string { return v === "PDP" ? "Has producing wells (PDP)" : v === "NOT_PDP" ? "No producing wells" : v; }

/**
 * A Frio tract's UNIT_SPLIT ("O14130=0.693353;O14131=0.138810;OUTSIDE=0.1"), as
 * written by gis-data/scripts/build_frio.py (unit_split): the share of the tract's
 * mapped area in each unit, largest first, OUTSIDE for the part in no unit.
 */
export function frioUnitSplit(value: unknown): { unit: string; share: number }[] {
  if (typeof value !== "string" || !value) return [];
  return value.split(";").flatMap((part) => { const i = part.lastIndexOf("="); const share = Number(part.slice(i + 1)); return i > 0 && Number.isFinite(share) ? [{ unit: part.slice(0, i), share }] : []; });
}

const pct1 = new Intl.NumberFormat("en-US", { style: "percent", maximumFractionDigits: 1 });
/** "O14130: 7.77 ac (69.3%) · O14131: 1.55 ac (13.9%) · outside any unit: ..." over the tract's net acres. */
export function frioUnitSplitText(p: Record<string, unknown>): string | null {
  const parts = frioUnitSplit(p.UNIT_SPLIT);
  if (!parts.length) return null;
  const net = typeof p.NET_AC === "number" ? p.NET_AC : null;
  return parts.map(({ unit, share }) => `${unit === "OUTSIDE" ? "outside any unit" : unit}: ${net == null ? "" : `${acres2.format(net * share)} ac `}(${pct1.format(share)})`).join(" · ");
}

export const FRIO_UNIT_ATTRIBUTE_LABELS: Record<string, string> = {
  UnitID: "Unit (units shapefile)", SUMMARY_ID: "Unit (TenOaks Unit Summary)", County: "County (units shapefile)",
  SUMMARY_COUNTY: "County (TenOaks Unit Summary)", "Unit Type": "Unit type (EXISTING = named, ASSUMED = upside)",
  GrossAcres: "Gross acres", WidthFT: "Width (ft)", LengthFT: "Length (ft)", TractIDs: "Frio tracts in unit (TenOaks)",
  WI_ppls: "Unit WI, Point Pleasant", NRI_ppls: "Unit NRI, Point Pleasant", NA_ppls: "Net acres, Point Pleasant (WI × gross)",
  WELLS: "Wells and locations", WELLS_PDP: "Producing (PDP)", WELLS_DUC: "Drilled, uncompleted (DUC)", WELLS_PERM: "Permitted, not spud",
  WELLS_PREPERM: "Not yet permitted", WELLS_LOC: "Upside locations",
  FRIO_TRACTS: "Frio tracts with any part in this unit", FRIO_LEASES: "Frio leases with any part in this unit", FRIO_NET_AC: "Frio net acres in this unit (each tract by its share of area, UNIT_SPLIT)",
  OPEN_NET_AC: "Of those, net acres not held (primary or extended term)", NEXT_EXP: "Earliest expiration of those", PRM_EXT_PMT: "Extension payments on primary-term tracts ($)",
  HBP_NET_AC: "Of those, net acres held by production (HBP, PT HBP)",
  ...Object.fromEntries(FRIO_EXP_YEARS.map((y) => [`EXP_${y}`, `Net acres not held whose term ends in ${y}`])),
};
export const FRIO_WELL_ATTRIBUTE_LABELS: Record<string, string> = {
  PropNum: "ARIES PROPNUM", Status: "Reserve category (TenOaks)", Rescat: "Reserve category (wells shapefile)",
  "WI (Dec.)": "Modeled WI (decimal)", "NRI (Dec.)": "Modeled NRI (decimal)", TractIDs: "Frio tracts crossed by the lateral",
  WIStart: "WI start (%)", WIEnd: "WI end (%)", RIStart: "RI start (%)", RIEnd: "RI end (%)", LatLenMI: "Lateral (mi, shapefile)",
  Long: "Surface longitude", Lat: "Surface latitude", LongBH: "Bottom-hole longitude", LatBH: "Bottom-hole latitude",
  PermitDt: "Permit date", SpudDt: "Spud date", CompDt: "Completion date",
};

/** "71 PDP · 9 DUC · 449 upside" over the unit's well counts; zero counts are left out. */
export function frioWellMix(p: Record<string, unknown>): string {
  const parts: [string, string][] = [["WELLS_PDP", "PDP"], ["WELLS_DUC", "DUC"], ["WELLS_PERM", "permitted"], ["WELLS_PREPERM", "not yet permitted"], ["WELLS_LOC", "upside"]];
  const bits = parts.flatMap(([k, l]) => (typeof p[k] === "number" && (p[k] as number) > 0 ? [`${p[k]} ${l}`] : []));
  return bits.length ? `${p.WELLS ?? 0}: ${bits.join(" · ")}` : "none";
}

const frioFilter = {
  unitType: (field: string): LayerFilter => ({ id: "unit_type", label: "Named unit or upside", field, order: [...FRIO_UNIT_TYPE_ORDER], optionLabel: frioUnitTypeLabel, blankLabel: "No unit" }),
  operator: (field: string): LayerFilter => ({ id: "operator", label: "Operator", field }),
  county: (field: string): LayerFilter => ({ id: "county", label: "County", field }),
};

/** Optional layers (Layer Library). Off by default, lazy-loaded on first toggle, cached for the session. */
export const OPTIONAL_LAYERS: LayerDefinition[] = [
  {
    // Traced from section-grid map images (gis-data/source/geo_overlay*.webp) by
    // gis-data/scripts/build_geo_overlay.py; MAP names the image. ZONE is the colour as drawn;
    // the map shows its meaning (geoRiskLabel). Drawn under every other optional layer.
    id: "opt.geo_overlay", name: "Geo", category: "reference", tier: "optional", geometry: "polygon",
    source: { kind: "asset", manifestKey: "geo_overlay" }, loading: "lazy", defaultVisible: false, renderer: "svg",
    zIndex: 35, idField: "GEO_ID", nameField: "ZONE", selectable: true, selectionPriority: 35,
    description: "Red, yellow and green zones from three maps, traced and placed on township corners: Paris, West, Brown, Augusta and Washington (fit within about 170 m); AOI 2, Union, Mill, Rush, Perry and Washington (Guernsey) (within about 65 m); AOI 3, Rumley, Archer, German, Green and Cadiz (within about 60 m). AOI 2 and 3 are EMF Geoscience green-yellow-red maps based on the Big Lime 2nd order residual. Red is high risk, yellow moderate risk, green good.",
    attribution: "Internal map image; EMF Geoscience AOI 2 (14 April 2025) and AOI 3 (11 August 2026) GYR maps; georeferenced to TIGER 2025 township corners",
    popup: {
      title: (p) => `Geo: ${geoRiskLabel(p.ZONE)}`,
      fields: [{ key: "ZONE", label: "Rating", derive: (p) => geoRiskLabel(p.ZONE) }, { key: "ZONE", label: "Colour", derive: (p) => zoneLabel(p.ZONE) }, { key: "MAP", label: "Map", format: "text" }],
    },
    style: {
      kind: "categorical", field: "ZONE", order: [...GEO_ZONE_ORDER],
      classes: Object.fromEntries(GEO_ZONE_ORDER.map((z) => [z, { label: GEO_ZONE_LABELS[z], stroke: `--gis-geo-${z}-line` as StyleToken, weight: 1, opacity: 0.9, fill: `--gis-geo-${z}-fill` as StyleToken, fillOpacity: 0.4 }])) as Record<string, PathStyle & { label: string }>,
      fallback: { label: "Other", stroke: "--gis-unit-other-line", weight: 1, fill: "--gis-unit-other-fill", fillOpacity: 0.3 },
    },
  },
  {
    id: "opt.tc_areas", name: "Type Curve Areas", category: "reference", tier: "optional", geometry: "polygon",
    source: { kind: "asset", manifestKey: "tc_areas" }, loading: "lazy", defaultVisible: false, renderer: "svg",
    zIndex: 40, idField: "TC_NUMBER", nameField: "NAME", selectable: true, selectionPriority: 40,
    description: "Type-curve areas (30 polygons) with spacing and confidence. Base lateral and EURs shown are the model's type curves from the owner's workbook, matched by TC number, not the map file's own figures. Labeled by TC number when enabled.",
    attribution: "Internal interpretation (Utica_TC_Areas, 2026-09-21)",
    popup: {
      title: (p) => `TC ${p.TC_NUMBER ?? "?"}: ${p.NAME ?? ""}`,
      fields: [
        { key: "NAME", label: "Name", format: "text" },
        { key: "AOI", label: "AOI", format: "text" },
        { key: "TC_NUMBER", label: "TC number", format: "integer" },
        { key: "SPACING", label: "Spacing", format: "integer" },
        // From the type-curve workbook (the model's library), not the map file's BASE_LL / OIL_EUR / GAS_EUR.
        { key: "TC_NUMBER", label: "Model type curve", derive: tcCurveName },
        { key: "TC_NUMBER", label: "Base lateral (workbook)", derive: tcBaseLateral },
        { key: "TC_NUMBER", label: "Oil EUR (workbook)", derive: tcOilEur },
        { key: "TC_NUMBER", label: "Gas EUR (workbook, raw)", derive: tcGasEur },
        { key: "CONFIDENCE", label: "Confidence", format: "text" },
      ],
    },
    label: { field: "TC_NUMBER", defaultOn: true, className: "gis-label gis-label-tc", avoidCollisions: true, fontPx: 12, paddingPx: 4 },
    style: { kind: "static", legendLabel: "Type curve area", style: { stroke: "--gis-tc-line", weight: 1.6, opacity: 1, dashArray: "6 3", fill: "--gis-tc-fill", fillOpacity: 0.12 } },
  },
  {
    id: "opt.odnr_units", name: "ODNR Units", category: "units", tier: "optional", geometry: "polygon",
    source: { kind: "asset", manifestKey: "odnr_units" }, loading: "lazy", defaultVisible: false, renderer: "canvas",
    zIndex: 50, idField: "UNIT_ID", nameField: "UNIT_NAME", selectable: true, selectionPriority: 50,
    description: "Ohio unitization units ordered under ORC 1509.28 (829 polygons), colored by order status: Pending, Effective, Chief's Order Issued, No Longer Effective. Canvas-rendered: at this feature count SVG paths make panning sluggish.",
    attribution: "ODNR Division of Oil and Gas Resources Management, Unitizations shapefile (NAD83 Ohio South ftUS, reprojected to EPSG:4326)",
    popup: {
      title: (p) => String(p.UNIT_NAME ?? "Unit"),
      fields: [
        { key: "OPERATOR", label: "Operator", derive: (p) => operatorOf(p.OPERATOR) },
        { key: "ORDER_NO", label: "Order no.", format: "text" },
        { key: "STATUS", label: "Status", derive: (p) => unitStatusLabel(p.STATUS) },
        { key: "FORMATION", label: "Formation", format: "text" },
        { key: "ACRES", label: "Acres", format: "integer" },
        { key: "EDIT_DATE", label: "ODNR updated", format: "date", optional: true },
      ],
    },
    style: {
      kind: "categorical", field: "STATUS", order: [...UNIT_STATUS_ORDER],
      classes: {
        PEN: unitStatusClass("PEN", "pen"),
        EFF: unitStatusClass("EFF", "eff"),
        COI: unitStatusClass("COI", "coi"),
        // Dashed as well as grey: "no longer effective" should read as inactive without relying on hue alone.
        NLE: unitStatusClass("NLE", "nle", "5 3"),
      },
      fallback: { label: "Other", stroke: "--gis-unit-other-line", weight: 1.4, fill: "--gis-unit-other-fill", fillOpacity: 0.15 },
    },
  },
  {
    // Drilled acreage, under the units: ODNR's outline of the area each horizontal
    // well or pad produces, from as-drilled plats. The source has no name,
    // operator or date, so the popup is the pad, the API number and the area.
    id: "opt.drilling_units", name: "ODNR Drilling Units", category: "wells", tier: "optional", geometry: "polygon",
    source: { kind: "asset", manifestKey: "drilling_units" }, loading: "lazy", defaultVisible: false, renderer: "canvas",
    zIndex: 45, idField: "DU_ID", nameField: "DU_ID", selectable: true, selectionPriority: 45,
    description: "Horizontal drilling units (1,014 polygons): the area each producing horizontal well or well pad drains, from ODNR's as-drilled survey plats. Approximate boundaries; the as-drilled plat is the authority. Drawn under the ODNR units, so drilled acreage outside any unit shows on its own.",
    attribution: "ODNR Division of Oil and Gas Resources Management, Horizontal_Drilling_Units shapefile (NAD83 Ohio South ftUS, reprojected to EPSG:4326)",
    popup: {
      title: drillingUnitTitle,
      fields: [
        { key: "PAD_ID", label: "Well pad", format: "text", optional: true },
        { key: "API_WELLNO", label: "API well no.", format: "text", optional: true },
        { key: "ACRES", label: "Acres", format: "integer" },
      ],
    },
    style: { kind: "static", legendLabel: "Drilled (producing) area", style: { stroke: "--gis-du-line", weight: 1.2, opacity: 1, fill: "--gis-du-fill", fillOpacity: 0.14 } },
  },
  {
    id: "opt.unit_dc", name: "Unit D&C", category: "units", tier: "optional", geometry: "polygon",
    source: { kind: "asset", manifestKey: "unit_dc" }, loading: "lazy", defaultVisible: false, renderer: "canvas",
    zIndex: 60, idField: "UNIT_ID", nameField: "UNIT_NAME", selectable: true, selectionPriority: 60,
    description: "The 363 ODNR units that carry a drilling-and-completion cost, labeled with D&C in dollars per lateral foot. Geometry is the unit polygon; D&C, hearing date, well count and average lateral come from the internal workbook.",
    attribution: "ODNR Unitizations geometry joined to the internal D&C workbook (see gis-data/scripts/build_unit_dc.py)",
    popup: {
      title: (p) => String(p.UNIT_NAME ?? "Unit"),
      fields: [
        { key: "DC_PER_FT", label: "D&C", derive: (p) => dcPerFt(p.DC_PER_FT) },
        { key: "HEARING_DATE", label: "Hearing date", derive: (p) => hearingDate(p.HEARING_DATE) },
        { key: "WELLS", label: "Wells", format: "integer" },
        { key: "AVG_LATERAL_FT", label: "Avg lateral", derive: (p) => lateralFt(p.AVG_LATERAL_FT) },
        { key: "ACRES", label: "Unit acres", format: "integer" },
        { key: "OPERATOR", label: "Operator", derive: (p) => operatorOf(p.OPERATOR) },
        { key: "STATUS", label: "Status", derive: (p) => unitStatusLabel(p.STATUS) },
      ],
    },
    // Labels on by default: seeing the number without clicking is the point of
    // the layer. Collision avoidance drops the rest, largest unit first.
    label: { field: "DC_PER_FT", derive: (p) => dcPerFt(p.DC_PER_FT), defaultOn: true, className: "gis-label gis-label-dc", avoidCollisions: true, fontPx: 11, paddingPx: 3 },
    style: {
      kind: "categorical", field: "DC_PER_FT", classify: (v) => dcBand(v), order: DC_BANDS.map((b) => b.key),
      classes: Object.fromEntries(DC_BANDS.map((b) => [b.key, dcClass(b.key, b.label)])) as Record<string, PathStyle & { label: string }>,
      fallback: { label: "No cost", stroke: "--gis-dc-line", weight: 1.2, fill: "--gis-unit-other-fill", fillOpacity: 0.2 },
    },
  },
  {
    // TenOaks' unit outlines for the Frio position, joined to the Unit Summary
    // and tied to the Frio wells and lease tracts (gis-data/scripts/build_frio.py).
    // Drawn under Frio Leases, so the tracts read against their unit.
    id: "opt.frio_units", name: "Frio Units", category: "opportunities", tier: "optional", geometry: "polygon", group: "Frio",
    source: { kind: "asset", manifestKey: "frio_units" }, loading: "lazy", defaultVisible: false, renderer: "canvas",
    zIndex: 62, idField: "UnitID", nameField: "UnitID", selectable: true, selectionPriority: 62,
    description: "184 units around the Frio position: 45 named by their operator and 139 that TenOaks assumes will be formed (upside). Each carries the TenOaks Point Pleasant interest, its well and location counts, and the Frio net acres in it, each tract split across units by its share of area.",
    attribution: "Frio - Units shapefile and the TenOaks Unit Assessment (Unit Summary tab), Frio II VDR, WGS 84",
    popup: {
      title: (p) => `${p.UnitID ?? "Unit"}`,
      fields: [
        { key: "Unit Type", label: "Type", derive: (p) => frioUnitTypeLabel(p["Unit Type"]) },
        { key: "Operator", label: "Operator", format: "text" },
        { key: "SUMMARY_COUNTY", label: "County", format: "text" },
        { key: "GrossAcres", label: "Gross acres", format: "number" },
        { key: "WI_ppls", label: "Unit WI (PPLS)", format: "percent" },
        { key: "NA_ppls", label: "Net acres (PPLS)", format: "number" },
        { key: "WELLS", label: "Wells and locations", derive: (p) => frioWellMix(p) },
        { key: "FRIO_NET_AC", label: "Frio net acres in unit", format: "number" },
        { key: "HBP_NET_AC", label: "Of which held by production", format: "number" },
        { key: "OPEN_NET_AC", label: "Of which not held", format: "number" },
        { key: "NEXT_EXP", label: "Earliest expiration", derive: (p) => (p.NEXT_EXP ? hearingDate(p.NEXT_EXP) : "none open"), optional: true },
        { key: "OPEN_NET_AC", label: "Not held, net acres by year the term ends", derive: (p) => frioExpiryByYear(p) },
      ],
    },
    style: {
      kind: "categorical", field: "Unit Type", order: [...FRIO_UNIT_TYPE_ORDER],
      classes: {
        EXISTING: { label: frioUnitTypeLabel("EXISTING"), stroke: "--gis-frio-named-line", weight: 1.6, opacity: 1, fill: "--gis-frio-named-fill", fillOpacity: 0.18 },
        ASSUMED: { label: frioUnitTypeLabel("ASSUMED"), stroke: "--gis-frio-upside-line", weight: 1.4, dashArray: "6 4", opacity: 1, fill: "--gis-frio-upside-fill", fillOpacity: 0.12 },
      },
      fallback: { label: "Type not stated", stroke: "--gis-unit-other-line", weight: 1, dashArray: "4 3", fill: "--gis-unit-other-fill", fillOpacity: 0.2 },
    },
    filters: [
      { id: "pdp", label: "Producing wells (PDP)", field: "WELLS_PDP", derive: frioPdpOption, order: ["PDP", "NOT_PDP"], optionLabel: frioPdpLabel },
      frioFilter.unitType("Unit Type"),
      { id: "next_exp", label: "Earliest open expiration (year)", field: "NEXT_EXP", derive: (p) => yearOf(p.NEXT_EXP), sortByValue: true, blankLabel: "No open Frio tracts" },
      frioFilter.operator("Operator"),
      frioFilter.county("SUMMARY_COUNTY"),
    ],
    totals: [
      { key: "GrossAcres", label: "Gross acres", format: "number" },
      { key: "NA_ppls", label: "Net acres (PPLS, TenOaks)", format: "number" },
      { key: "FRIO_NET_AC", label: "Frio net acres (tracts split by area)", format: "number" },
      { key: "HBP_NET_AC", label: "Of which held by production", format: "number" },
      { key: "OPEN_NET_AC", label: "Of which not held", format: "number" },
      ...FRIO_EXP_YEARS.map((y) => ({ key: `EXP_${y}`, label: `Not held, term ends ${y}`, format: "number" as const })),
      { key: "WELLS", label: "Wells and locations", format: "integer" },
      { key: "WELLS_PDP", label: "Producing wells (PDP)", format: "integer" },
      { key: "PRM_EXT_PMT", label: "Extension payments, primary term", format: "usd" },
    ],
    attributeLabels: FRIO_UNIT_ATTRIBUTE_LABELS,
    attributeDownload: { filename: "Frio_Units.csv" },
  },
  {
    // The Frio II lease schedule, one polygon per leased tract, every attribute of
    // the source kept under its source name (gis-data/scripts/build_frio_leases.py).
    // Drawn and picked just under Acreage Position, above every other layer.
    id: "opt.frio_leases", name: "Frio Leases", category: "ownership", tier: "optional", geometry: "polygon", group: "Frio",
    source: { kind: "asset", manifestKey: "frio_leases" }, loading: "lazy", defaultVisible: false, renderer: "canvas",
    zIndex: 65, idField: "FRIO_ID", nameField: "FRIO_ID", selectable: true, selectionPriority: 65,
    description: "Frio II lease schedule: 1,174 leased tracts on 494 leases (7,521 net acres), colored by lease status. Every field of the source is kept, plus the type and operator of the unit each tract mostly falls in: the detail drawer lists all of them and the layer panel downloads them as a CSV.",
    attribution: "Frio - Lease Shapefile (2026-12-09), WGS 84, checked cell for cell against Frio - Lease Schedule.xlsx; unit type from the TenOaks Unit Assessment",
    popup: {
      title: (p) => `Frio lease ${p.LEASE_NO ?? "?"} (tract ${p.FRIO_ID ?? "?"})`,
      fields: [
        { key: "LESSOR", label: "Lessor", format: "text", optional: true },
        { key: "LESSEE", label: "Lessee", format: "text", optional: true },
        { key: "LEASE_STAT", label: "Status", derive: (p) => (p.LEASE_STAT == null ? null : frioStatusLabel(p.LEASE_STAT)), optional: true },
        { key: "OGL_DATE", label: "Lease date", derive: (p) => hearingDate(p.OGL_DATE), optional: true },
        { key: "EXP_DATE", label: "Expires", derive: (p) => hearingDate(p.EXP_DATE), optional: true },
        { key: "NET_AC", label: "Net acres", format: "number", optional: true },
        { key: "NRI_NET_AC", label: "NRI net acres", format: "number", optional: true },
        { key: "TAX_PARCEL", label: "Tax parcel", format: "text", optional: true },
        { key: "Maj_UnitID", label: "Unit", format: "text", optional: true },
        { key: "UNIT_TYPE", label: "Unit type", derive: (p) => frioUnitTypeLabel(p.UNIT_TYPE) },
        { key: "UNIT_SPLIT", label: "Net acres by unit (share of tract area)", derive: frioUnitSplitText },
      ],
    },
    filters: [
      { id: "status", label: "Lease status", field: "LEASE_STAT", order: [...FRIO_STATUS_ORDER], optionLabel: frioStatusLabel, blankLabel: "Status not stated" },
      { id: "expires", label: "Expires (year)", field: "EXP_DATE", derive: (p) => yearOf(p.EXP_DATE), sortByValue: true, blankLabel: "No date" },
      frioFilter.unitType("UNIT_TYPE"),
      { id: "unit_payment", label: "Payment owed at unitization", field: "UNIT_PMT_O", order: ["Yes", "PAID", "None"] },
      frioFilter.operator("UNIT_OPER"),
      frioFilter.county("COUNTY"),
    ],
    totals: [
      { key: "NET_AC", label: "Net acres", format: "number" },
      { key: "NRI_NET_AC", label: "NRI net acres", format: "number" },
      { key: "EXT_PMT", label: "Extension payments, as scheduled", format: "usd" },
      { key: "UNIT_PMT", label: "Unitization payments, as scheduled", format: "usd" },
    ],
    style: {
      kind: "categorical", field: "LEASE_STAT", order: [...FRIO_STATUS_ORDER],
      classes: {
        "PRM Term": { label: frioStatusLabel("PRM Term"), stroke: "--gis-frio-prm-line", weight: 1, opacity: 1, fill: "--gis-frio-prm-fill", fillOpacity: 0.45 },
        "EXT Term": { label: frioStatusLabel("EXT Term"), stroke: "--gis-frio-ext-line", weight: 1, opacity: 1, fill: "--gis-frio-ext-fill", fillOpacity: 0.45 },
        "PT HBP": { label: frioStatusLabel("PT HBP"), stroke: "--gis-frio-pthbp-line", weight: 1, opacity: 1, fill: "--gis-frio-pthbp-fill", fillOpacity: 0.45 },
        HBP: { label: frioStatusLabel("HBP"), stroke: "--gis-frio-hbp-line", weight: 1, opacity: 1, fill: "--gis-frio-hbp-fill", fillOpacity: 0.45 },
      },
      fallback: { label: "Status not stated", stroke: "--gis-unit-other-line", weight: 1, dashArray: "4 3", fill: "--gis-unit-other-fill", fillOpacity: 0.3 },
    },
    attributeLabels: FRIO_ATTRIBUTE_LABELS,
    attributeDownload: { filename: "Frio_Lease_Schedule.csv" },
  },
  {
    // Frio wells and locations, one lateral each, joined to the TenOaks Unit
    // Assessment (gis-data/scripts/build_frio.py). Drawn above every layer but
    // Acreage Position; picked only when the click is on or near the line.
    id: "opt.frio_wells", name: "Frio Wells", category: "wells", tier: "optional", geometry: "line", group: "Frio",
    source: { kind: "asset", manifestKey: "frio_wells" }, loading: "lazy", defaultVisible: false, renderer: "canvas",
    zIndex: 68, idField: "PropNum", nameField: "WellName", selectable: true, selectionPriority: 68,
    description: "572 Frio wells and locations as laterals, colored by TenOaks reserve category: 123 in named units (71 producing, 9 DUC, 3 permitted, 40 not yet permitted) and 449 upside locations in assumed units.",
    attribution: "Frio - Wells shapefile and the TenOaks Unit Assessment (Unit Assessment tab), Frio II VDR, WGS 84",
    popup: {
      title: (p) => `${p.WellName ?? "Well"}`,
      fields: [
        { key: "Status", label: "Category", derive: (p) => frioRescatLabel(p.Status) },
        { key: "UnitID", label: "Unit", format: "text" },
        { key: "Unit Type", label: "Unit type", derive: (p) => frioUnitTypeLabel(p["Unit Type"]) },
        { key: "Operator", label: "Operator", format: "text" },
        { key: "API10", label: "API", format: "text" },
        { key: "LatLength (ft)", label: "Lateral (ft)", format: "integer" },
        { key: "WI (Dec.)", label: "WI", format: "percent" },
        { key: "NRI (Dec.)", label: "NRI", format: "percent" },
        { key: "SpudDt", label: "Spud", derive: (p) => (p.SpudDt ? hearingDate(p.SpudDt) : null), optional: true },
        { key: "CompDt", label: "Completed", derive: (p) => (p.CompDt ? hearingDate(p.CompDt) : null), optional: true },
      ],
    },
    style: {
      kind: "categorical", field: "Status", order: [...FRIO_RESCAT_ORDER],
      classes: {
        "1PDP": { label: frioRescatLabel("1PDP"), stroke: "--gis-frio-well-pdp", weight: 2.4, opacity: 1 },
        "2DUC": { label: frioRescatLabel("2DUC"), stroke: "--gis-frio-well-duc", weight: 2.4, opacity: 1 },
        "3PERM": { label: frioRescatLabel("3PERM"), stroke: "--gis-frio-well-perm", weight: 2.2, opacity: 1 },
        "4PREPERM": { label: frioRescatLabel("4PREPERM"), stroke: "--gis-frio-well-preperm", weight: 2, opacity: 1 },
        "5LOC": { label: frioRescatLabel("5LOC"), stroke: "--gis-frio-well-loc", weight: 1.6, dashArray: "5 4", opacity: 1 },
      },
      fallback: { label: "Category not stated", stroke: "--gis-unit-other-line", weight: 1.5, dashArray: "2 3" },
    },
    filters: [
      { id: "category", label: "Reserve category", field: "Status", order: [...FRIO_RESCAT_ORDER], optionLabel: frioRescatLabel },
      frioFilter.unitType("Unit Type"),
      frioFilter.operator("Operator"),
      frioFilter.county("County"),
    ],
    totals: [
      { key: "LatLength (ft)", label: "Lateral feet", format: "integer" },
    ],
    attributeLabels: FRIO_WELL_ATTRIBUTE_LABELS,
    attributeDownload: { filename: "Frio_Wells.csv" },
  },
  {
    // Our own leasehold and mineral tracts, from the internal land shapefile
    // (gis-data/scripts/build_acreage_position.py). Drawn and picked above every
    // other layer: it is the position the rest of the map is read against.
    id: "opt.acreage_position", name: "Acreage Position", category: "ownership", tier: "optional", geometry: "polygon",
    source: { kind: "asset", manifestKey: "acreage_position" }, loading: "lazy", defaultVisible: false, renderer: "canvas",
    zIndex: 70, idField: "TRACT_ID", nameField: "TRACT_ID", selectable: true, selectionPriority: 70,
    description: "Our Ohio leasehold and mineral tracts (942 tracts, 10,701 net acres), colored by Leasehold or Minerals. Net acres, effective date, lessee and lessor as filed in the land system.",
    attribution: "Internal land system export, PAK_OH_Leasehold_Minerals (2026-12-02), Web Mercator reprojected to EPSG:4326",
    popup: {
      title: (p) => `${p.CATEGORY ?? "Tract"} ${p.TRACT_ID ?? ""}`.trim(),
      fields: [
        { key: "NET_ACRES", label: "Net acres", format: "number" },
        { key: "EFFECTIVE_DATE", label: "Effective", derive: (p) => hearingDate(p.EFFECTIVE_DATE) },
        { key: "LESSEE", label: "Lessee", format: "text", optional: true },
        { key: "LESSOR", label: "Lessor", format: "text", optional: true },
      ],
    },
    style: {
      kind: "categorical", field: "CATEGORY", order: ["Leasehold", "Minerals"],
      classes: {
        Leasehold: { label: "Leasehold", stroke: "--gis-pos-lease-line", weight: 1.2, opacity: 1, fill: "--gis-pos-lease-fill", fillOpacity: 0.45 },
        Minerals: { label: "Minerals", stroke: "--gis-pos-min-line", weight: 1.2, opacity: 1, fill: "--gis-pos-min-fill", fillOpacity: 0.45 },
      },
      fallback: { label: "Other", stroke: "--gis-unit-other-line", weight: 1.2, fill: "--gis-unit-other-fill", fillOpacity: 0.3 },
    },
  },
];

export const LAYER_REGISTRY: readonly LayerDefinition[] = [...REFERENCE_LAYERS, ...OPTIONAL_LAYERS];

export function getLayer(id: string): LayerDefinition { const l = LAYER_REGISTRY.find((x) => x.id === id); if (!l) throw new Error(`unknown layer ${id}`); return l; }

/** Draw order: ascending zIndex. */
export function layersInDrawOrder(defs: readonly LayerDefinition[] = LAYER_REGISTRY): LayerDefinition[] { return [...defs].sort((a, b) => a.zIndex - b.zIndex); }

/** Style tokens a stylesheet must define for every registered layer. */
export function styleTokens(defs: readonly LayerDefinition[] = LAYER_REGISTRY): string[] {
  const out = new Set<string>();
  const add = (s: PathStyle) => { out.add(s.stroke); if (s.fill) out.add(s.fill); };
  for (const d of defs) { if (d.style.kind === "static") add(d.style.style); else { Object.values(d.style.classes).forEach(add); add(d.style.fallback); } }
  return [...out].sort();
}

export interface ManifestLike { layers: Record<string, { file: string; sha256: string; asset: { id: string; url: string } }> }

/** Static consistency checks, run in tests and at GIS startup (dev builds). */
export function validateRegistry(defs: readonly LayerDefinition[], manifest: ManifestLike): string[] {
  const issues: string[] = [];
  const ids = new Set<string>();
  for (const d of defs) {
    if (ids.has(d.id)) issues.push(`${d.id}: duplicate id`); ids.add(d.id);
    if (!/^[a-z]+\.[a-z0-9_]+$/.test(d.id)) issues.push(`${d.id}: id must look like "<group>.<name>"`);
    if (d.tier === "reference" && (d.loading !== "eager" || !d.defaultVisible)) issues.push(`${d.id}: reference layers are eager and visible by default`);
    if (d.tier === "optional" && (d.loading !== "lazy" || d.defaultVisible)) issues.push(`${d.id}: optional layers are lazy and off by default`);
    if (d.source.kind === "asset" && !manifest.layers[d.source.manifestKey]) issues.push(`${d.id}: manifest key "${d.source.manifestKey}" is not in gis-data/manifest.json`);
    if (d.style.kind === "categorical" && d.style.order) for (const k of d.style.order) if (!d.style.classes[k]) issues.push(`${d.id}: legend order names unknown class "${k}"`);
    if (d.label && d.label.defaultOn === false && !d.label.toggleLabel) issues.push(`${d.id}: labels that are off by default need a toggleLabel`);
    if (typeof d.popup.title !== "function") issues.push(`${d.id}: popup needs a title`);
    const fids = new Set<string>();
    for (const f of d.filters ?? []) { if (fids.has(f.id)) issues.push(`${d.id}: duplicate filter id "${f.id}"`); fids.add(f.id); }
    if (d.group && d.tier !== "optional") issues.push(`${d.id}: only optional layers are grouped`);
  }
  return issues;
}
