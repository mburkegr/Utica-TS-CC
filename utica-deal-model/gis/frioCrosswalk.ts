/**
 * The Frio lease-to-unit crosswalk, built from the map's own layers: every row
 * of the lease schedule (the Frio Leases layer) tied to the Frio units by the
 * tract's UNIT_SPLIT, its net acres split by share of area. Framework-free.
 *
 * Tabs: Read Me, Unit Summary (one row per unit, then outside, then a total),
 * or, for a subset of units (the ones tagged into the model), those units and their total only,
 * Lease to Unit (one row per lease number and unit) and Tract Detail (one row
 * per schedule row and unit). Values only: every figure is computed here.
 */
import { frioUnitSplit } from "./frioSplit";
import type { XlsxSheet, CellValue } from "./xlsx";

type Props = Record<string, unknown>;
export const CROSSWALK_OUTSIDE = "Outside any Frio unit";
const HELD = new Set(["HBP", "PT HBP"]);
const OPEN = new Set(["PRM Term", "EXT Term"]);

const n = (v: unknown) => (typeof v === "number" && Number.isFinite(v) ? v : 0);
const str = (v: unknown) => (v === null || v === undefined ? "" : String(v));
const isoDate = (v: unknown) => (typeof v === "string" && /^\d{4}-\d{2}-\d{2}/.test(v) ? v.slice(0, 10) : null);
const minDate = (xs: (string | null)[]) => xs.filter((x): x is string => !!x).sort()[0] ?? null;

export interface CrosswalkPart { tract: Props; unit: string; share: number }
export interface CrosswalkUnitRow {
  unit: string; unitType: string; operator: string; county: string; pdpWells: number | null;
  netAcres: number; nriNetAcres: number; held: number; notHeld: number; byYear: Record<string, number>;
  tracts: number; leases: number; earliestExpiration: string | null; primaryTermExtPmt: number; leaseNumbers: string;
}
export interface CrosswalkLeaseRow {
  lease: string | number; lessor: string; unit: string; unitType: string; operator: string; pdpWells: number | null; tracts: number;
  netAcres: number; nriNetAcres: number; leaseNetAcres: number; shareOfLease: number; earliestExpiration: string | null; held: "All" | "Part" | "No";
}
export interface Crosswalk { years: string[]; parts: CrosswalkPart[]; units: CrosswalkUnitRow[]; outside: CrosswalkUnitRow; leases: CrosswalkLeaseRow[] }

/** Every (tract, unit, share) part, in schedule order then largest share first; OUTSIDE becomes CROSSWALK_OUTSIDE. */
export function crosswalkParts(tracts: readonly Props[]): CrosswalkPart[] {
  return tracts.flatMap((t) => frioUnitSplit(t.UNIT_SPLIT).map(({ unit, share }) => ({ tract: t, unit: unit === "OUTSIDE" ? CROSSWALK_OUTSIDE : unit, share })));
}

export function frioCrosswalk(tracts: readonly Props[], units: readonly Props[]): Crosswalk {
  const parts = crosswalkParts(tracts);
  const years = [...new Set(tracts.filter((t) => OPEN.has(str(t.LEASE_STAT)) && isoDate(t.EXP_DATE)).map((t) => isoDate(t.EXP_DATE)!.slice(0, 4)))].sort();
  const unitBy = new Map(units.map((u) => [str(u.UnitID), u]));
  const partsIn = new Map<string, CrosswalkPart[]>();
  for (const p of parts) { const a = partsIn.get(p.unit) ?? []; a.push(p); partsIn.set(p.unit, a); }

  const unitRow = (unit: string): CrosswalkUnitRow => {
    const u = unitBy.get(unit); const ps = partsIn.get(unit) ?? [];
    const ac = (xs: CrosswalkPart[]) => xs.reduce((a, p) => a + n(p.tract.NET_AC) * p.share, 0);
    const open = ps.filter((p) => OPEN.has(str(p.tract.LEASE_STAT)));
    return {
      unit, unitType: str(u?.["Unit Type"]), operator: str(u?.Operator), county: str(u?.SUMMARY_COUNTY), pdpWells: u ? n(u.WELLS_PDP) : null,
      netAcres: ac(ps), nriNetAcres: ps.reduce((a, p) => a + n(p.tract.NRI_NET_AC) * p.share, 0),
      held: ac(ps.filter((p) => HELD.has(str(p.tract.LEASE_STAT)))), notHeld: ac(open),
      byYear: Object.fromEntries(years.map((y) => [y, ac(open.filter((p) => isoDate(p.tract.EXP_DATE)?.startsWith(y)))])),
      tracts: ps.length, leases: new Set(ps.map((p) => str(p.tract.LEASE_NO))).size,
      earliestExpiration: minDate(open.map((p) => isoDate(p.tract.EXP_DATE))),
      primaryTermExtPmt: ps.filter((p) => p.tract.LEASE_STAT === "PRM Term").reduce((a, p) => a + n(p.tract.EXT_PMT) * p.share, 0),
      leaseNumbers: [...new Set(ps.map((p) => p.tract.LEASE_NO))].sort((a, b) => n(a) - n(b) || str(a).localeCompare(str(b))).join(", "),
    };
  };
  const pdpFirst = [...unitBy.keys()].sort((a, b) => (n(unitBy.get(a)!.WELLS_PDP) > 0 ? 0 : 1) - (n(unitBy.get(b)!.WELLS_PDP) > 0 ? 0 : 1) || a.localeCompare(b));

  const leaseNet = new Map<string, number>();
  for (const t of tracts) leaseNet.set(str(t.LEASE_NO), (leaseNet.get(str(t.LEASE_NO)) ?? 0) + n(t.NET_AC));
  const pairs = new Map<string, CrosswalkPart[]>();
  for (const p of parts) { const k = `${str(p.tract.LEASE_NO)}\u0000${p.unit}`; const a = pairs.get(k) ?? []; a.push(p); pairs.set(k, a); }
  const leases: CrosswalkLeaseRow[] = [...pairs.values()].map((ps): CrosswalkLeaseRow => {
    const t0 = ps[0].tract, unit = ps[0].unit, u = unitBy.get(unit);
    const net = ps.reduce((a, p) => a + n(p.tract.NET_AC) * p.share, 0), all = leaseNet.get(str(t0.LEASE_NO)) ?? 0;
    const held = ps.map((p) => HELD.has(str(p.tract.LEASE_STAT)));
    return {
      lease: t0.LEASE_NO as string | number, lessor: str(t0.LESSOR), unit, unitType: str(u?.["Unit Type"]), operator: str(u?.Operator), pdpWells: u ? n(u.WELLS_PDP) : null,
      tracts: ps.length, netAcres: net, nriNetAcres: ps.reduce((a, p) => a + n(p.tract.NRI_NET_AC) * p.share, 0), leaseNetAcres: all, shareOfLease: all ? net / all : 0,
      earliestExpiration: minDate(ps.filter((p) => OPEN.has(str(p.tract.LEASE_STAT))).map((p) => isoDate(p.tract.EXP_DATE))),
      held: held.every(Boolean) ? "All" : held.some(Boolean) ? "Part" : "No",
    };
  }).sort((a, b) => n(a.lease) - n(b.lease) || str(a.lease).localeCompare(str(b.lease)) || (a.unit === CROSSWALK_OUTSIDE ? 1 : 0) - (b.unit === CROSSWALK_OUTSIDE ? 1 : 0) || a.unit.localeCompare(b.unit));

  return { years, parts, units: pdpFirst.map(unitRow), outside: unitRow(CROSSWALK_OUTSIDE), leases };
}

/** Units to keep (by UnitID) and, optionally, each one's risk color for a column of its own. */
export interface CrosswalkSubset { ids: readonly string[]; colors?: Readonly<Record<string, string>> }

/**
 * The crosswalk as workbook sheets. `asOf` (e.g. "12/15/2026") is printed on the Read Me tab.
 * With `subset`, only those units' rows are kept on every tab, the part of a lease outside them
 * (in other units or in none) is left out, and each row says the unit's risk color.
 */
export function crosswalkSheets(full: Crosswalk, asOf: string, subset?: CrosswalkSubset): XlsxSheet[] {
  const keep = subset ? new Set(subset.ids) : null;
  const cw: Crosswalk = keep ? { ...full, units: full.units.filter((r) => keep.has(r.unit)), parts: full.parts.filter((p) => keep.has(p.unit)), leases: full.leases.filter((r) => keep.has(r.unit)) } : full;
  const rowsOf: CrosswalkUnitRow[] = keep ? cw.units : [...cw.units, cw.outside];
  const colorName = (unit: string) => { const c = subset?.colors?.[unit]; return c ? c[0].toUpperCase() + c.slice(1) : ""; };
  const colorOf = (unit: string): CellValue[] => (keep ? [colorName(unit)] : []);
  const colorCol = keep ? [{ header: "Risk Color", width: 9 }] : [];
  const totalOf = (k: (r: CrosswalkUnitRow) => number) => rowsOf.reduce((a, r) => a + k(r), 0);
  const unitCells = (r: CrosswalkUnitRow): CellValue[] => [
    r.unit, ...colorOf(r.unit), r.unitType, r.operator, r.county, r.pdpWells, r.pdpWells === null ? "" : r.pdpWells > 0 ? "PDP" : "Non-PDP",
    r.netAcres, r.nriNetAcres, r.held, r.notHeld, ...cw.years.map((y) => r.byYear[y]),
    r.tracts, r.leases, r.earliestExpiration, r.primaryTermExtPmt, r.leaseNumbers,
  ];
  const bold = (v: string): CellValue => ({ value: v, format: "bold" });
  const net = [...full.units, full.outside].reduce((a, r) => a + r.netAcres, 0), inUnits = full.units.reduce((a, r) => a + r.netAcres, 0);
  const fmt = (v: number) => v.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  const readMe: string[] = [
    keep ? "Lease to unit crosswalk, Frio II position: tagged units only" : "Lease to unit crosswalk, Frio II position",
    `Built from the Master Utica Artifact's map data on ${asOf}.`,
    ...(keep ? [`Only the ${cw.units.length} Frio units tagged into the model when this was downloaded. They hold ${fmt(totalOf((r) => r.netAcres))} net acres and $${Math.round(totalOf((r) => r.primaryTermExtPmt)).toLocaleString("en-US")} of primary-term extension payments. The part of a lease in any other unit, or in no unit, is left out; 'Lease Net Acres (all units)' still shows the whole lease.`] : []),
    "",
    "What this is",
    `${keep ? "The rows of the Frio Lease Schedule with any part in those units" : "Every row of the Frio Lease Schedule"} (${new Set(cw.parts.map((p) => p.tract.FRIO_ID)).size.toLocaleString("en-US")} tract rows on ${new Set(cw.parts.map((p) => str(p.tract.LEASE_NO))).size} lease numbers) tied to the Frio units on the map, with each tract's net acres split across the units it lies in.`,
    "",
    "How the link is made",
    "Each tract's outline is overlaid on the unit outlines. 'Share of Tract in Unit' is the fraction of the tract's mapped area inside that unit (the Frio Leases layer's UNIT_SPLIT). Net acres in unit = tract net acres x share. The part inside no unit is 'Outside any Frio unit'.",
    "Where unit outlines overlap, shares are scaled so a tract counts once; a part under 1% of a tract (a sliver where the two shapefiles disagree) goes to the tract's largest unit.",
    `The map's Frio Units totals use this same split. ${keep ? "All Frio units hold" : "Units hold"} ${fmt(inUnits)} net acres; with the part outside every unit, that is ${fmt(net)}.`,
    "'Majority Unit (map)' is the unit a tract mostly lies in; the map's lease filters on unit type and operator use it.",
    "",
    "Things to know before bidding",
    "Shares are by mapped area: they assume a tract's net acres are spread evenly over its outline. The lease schedule itself does not split a tract between units.",
    "Tracts the source marks 'TEA ESTIMATED SHAPE' have estimated outlines, so their shares are estimates too.",
    "'OGL Expiration' is the end of the term as filed, before any extension the lease allows. HBP and PT HBP tracts are held by production.",
    "Unit type, operator and PDP wells are from the TenOaks Unit Assessment.",
    "Every cell holds a value, not a formula: Tract Detail is the source of every total.",
  ];
  return [
    { name: "Read Me", header: false, columns: [{ header: "", width: 130, format: "wrap" }], rows: readMe.map((t, i) => [i === 0 || ["What this is", "How the link is made", "Things to know before bidding"].includes(t) ? bold(t) : t]) },
    {
      name: "Unit Summary",
      columns: [
        { header: "Unit", width: 26 }, ...colorCol, { header: "Unit Type", width: 11 }, { header: "Operator", width: 24 }, { header: "County", width: 12 },
        { header: "PDP Wells", width: 8, format: "integer" }, { header: "PDP?", width: 8 },
        { header: "Frio Net Acres in Unit", width: 13, format: "acres" }, { header: "Frio NRI Net Acres", width: 13, format: "acres" },
        { header: "Held by Production", width: 13, format: "acres" }, { header: "Not Held", width: 13, format: "acres" },
        ...cw.years.map((y) => ({ header: `Not Held, Expires ${y}`, width: 11, format: "acres" as const })),
        { header: "Tracts (any part in unit)", width: 10, format: "integer" }, { header: "Leases (any part in unit)", width: 10, format: "integer" },
        { header: "Earliest Expiration (not held)", width: 13, format: "date" }, { header: "Primary-Term Ext. Payments ($)", width: 15, format: "usd" },
        { header: "Lease Numbers", width: 60 },
      ],
      rows: [
        ...rowsOf.map(unitCells),
        [bold(keep ? "Total (tagged units)" : "Total (units + outside)"), ...colorOf(""), "", "", "", "", "", totalOf((r) => r.netAcres), totalOf((r) => r.nriNetAcres), totalOf((r) => r.held), totalOf((r) => r.notHeld),
          ...cw.years.map((y) => totalOf((r) => r.byYear[y])), "", "", "", totalOf((r) => r.primaryTermExtPmt), ""],
      ],
    },
    {
      name: "Lease to Unit",
      columns: [
        { header: "Lease #", width: 8 }, { header: "Lessor (first row)", width: 34 }, { header: "Unit", width: 26 }, ...colorCol, { header: "Unit Type", width: 11 },
        { header: "Operator", width: 24 }, { header: "PDP Wells in Unit", width: 9, format: "integer" }, { header: "Tracts", width: 8, format: "integer" },
        { header: "Net Acres in Unit", width: 13, format: "acres" }, { header: "NRI Net Acres in Unit", width: 13, format: "acres" },
        { header: "Lease Net Acres (all units)", width: 13, format: "acres" }, { header: "% of Lease in Unit", width: 10, format: "share" },
        { header: "Earliest OGL Expiration (not held)", width: 14, format: "date" }, { header: "Held by Production?", width: 12 },
      ],
      rows: cw.leases.map((r) => [r.lease, r.lessor, r.unit, ...colorOf(r.unit), r.unitType, r.operator, r.pdpWells, r.tracts, r.netAcres, r.nriNetAcres, r.leaseNetAcres, r.shareOfLease, r.earliestExpiration, r.held]),
    },
    {
      name: "Tract Detail",
      columns: [
        { header: "Sched Row", width: 9, format: "integer" }, { header: "Lease #", width: 8 }, { header: "Tract ID (map)", width: 11 }, { header: "Lessor", width: 34 },
        { header: "Lessee", width: 26 }, { header: "County", width: 11 }, { header: "Township", width: 13 }, { header: "Tax Parcel", width: 16 },
        { header: "Lease Status", width: 11 }, { header: "OGL Expiration", width: 12, format: "date" }, { header: "Tract Net Acres", width: 12, format: "acres" },
        { header: "Tract NRI Net Acres", width: 12, format: "acres" }, { header: "Majority Unit (map)", width: 24 }, { header: "Unit", width: 24 }, ...colorCol,
        { header: "Share of Tract in Unit", width: 11, format: "share" }, { header: "Net Acres in Unit", width: 13, format: "acres" },
        { header: "NRI Net Acres in Unit", width: 13, format: "acres" }, { header: "Extension Payment ($)", width: 13, format: "usd" },
        { header: "Primary-Term Ext. Payment in Unit ($)", width: 14, format: "usd" },
      ],
      rows: cw.parts.map(({ tract: t, unit, share }) => [
        n(t.SOURCE_ROW) + 1, t.LEASE_NO as string | number, str(t.FRIO_ID), str(t.LESSOR), str(t.LESSEE), str(t.COUNTY), str(t.TOWNSHIP), str(t.TAX_PARCEL),
        str(t.LEASE_STAT), isoDate(t.EXP_DATE), t.NET_AC as number | null, t.NRI_NET_AC as number | null, str(t.Maj_UnitID), unit, ...colorOf(unit), share,
        n(t.NET_AC) * share, n(t.NRI_NET_AC) * share, t.EXT_PMT as number | null, t.LEASE_STAT === "PRM Term" ? n(t.EXT_PMT) * share : 0,
      ]),
    },
  ];
}
