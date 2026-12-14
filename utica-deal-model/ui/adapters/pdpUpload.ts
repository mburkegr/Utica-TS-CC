/**
 * Reads PDP well volumes from a CSV file or rows pasted from Excel (tab-separated).
 * One row per well per month, a header row first. Columns, in any order and case:
 *   well   (well, well name, name, lease, api)          required
 *   month  (month, date, prod date, production month)   required
 *   oil    (oil, oil bbl, gross oil, ...)               bbl/month, gross 8/8ths
 *   gas    (gas, gas mcf, gross gas, ...)               Mcf/month, gross 8/8ths, raw wellhead
 *   wi, nri                                             optional, decimal or whole percent
 * At least one of oil and gas is required. Months may be 2027-01-01, 2027-01,
 * 1/1/2027, 1/2027 or Jan-27. Numbers may carry thousands commas.
 */

export interface PdpUploadWell { name: string; wi: number | null; nri: number | null; start: string; oil: number[]; gas: number[] }
export interface PdpUploadResult { wells: PdpUploadWell[]; errors: string[]; warnings: string[]; rows: number }

const ALIASES: Record<"well" | "month" | "oil" | "gas" | "wi" | "nri", string[]> = {
  well: ["well", "wellname", "name", "lease", "leasename", "api", "apinumber", "uwi"],
  month: ["month", "date", "proddate", "productiondate", "productionmonth", "period"],
  oil: ["oil", "oilbbl", "oilbbls", "grossoil", "grossoilbbl", "grossoilbbls", "oilvolume"],
  gas: ["gas", "gasmcf", "grossgas", "grossgasmcf", "gasvolume", "rawgas", "wellheadgas"],
  wi: ["wi", "workinginterest"],
  nri: ["nri", "netrevenueinterest"],
};
const norm = (s: string) => s.toLowerCase().replace(/\(.*?\)/g, "").replace(/[^a-z0-9]/g, "");

/** Splits delimited text into rows, honouring double-quoted fields. */
export function splitDelimited(text: string, delim: string): string[][] {
  const out: string[][] = [];
  let row: string[] = [], cur = "", q = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (q) {
      if (c === '"' && text[i + 1] === '"') { cur += '"'; i++; } else if (c === '"') q = false; else cur += c;
    } else if (c === '"') q = true;
    else if (c === delim) { row.push(cur); cur = ""; }
    else if (c === "\n" || c === "\r") {
      if (c === "\r" && text[i + 1] === "\n") i++;
      row.push(cur); out.push(row); row = []; cur = "";
    } else cur += c;
  }
  if (cur !== "" || row.length) { row.push(cur); out.push(row); }
  return out.filter((r) => r.some((x) => x.trim() !== ""));
}

const MONTHS = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"];
/** "2027-01-01" | "2027-01" | "1/1/2027" | "1/2027" | "Jan-27" | "Jan 2027" -> month number (year * 12 + month - 1), or null. */
export function parseUploadMonth(raw: string): number | null {
  const s = raw.trim();
  let y: number, m: number;
  let r = /^(\d{4})-(\d{1,2})(?:-(\d{1,2}))?/.exec(s);
  if (r) { y = +r[1]; m = +r[2]; }
  else if ((r = /^(\d{1,2})\/(\d{1,2})\/(\d{2}|\d{4})$/.exec(s))) { y = +r[3]; m = +r[1]; }
  else if ((r = /^(\d{1,2})\/(\d{4})$/.exec(s))) { y = +r[2]; m = +r[1]; }
  else if ((r = /^([A-Za-z]{3})[A-Za-z]*[-\s/](\d{2}|\d{4})$/.exec(s))) { y = +r[2]; m = MONTHS.indexOf(r[1].toLowerCase()) + 1; }
  else return null;
  if (y < 100) y += 2000;
  if (!(m >= 1 && m <= 12) || y < 1900 || y > 2200) return null;
  return y * 12 + (m - 1);
}
const isoOf = (k: number) => `${Math.floor(k / 12)}-${String((k % 12) + 1).padStart(2, "0")}-01`;

/** "1,234.5" -> 1234.5; blank -> 0; anything else -> NaN. */
function parseNum(raw: string | undefined): number {
  const s = (raw ?? "").trim().replace(/[$,\s]/g, "");
  if (s === "" || s === "-") return 0;
  const neg = /^\(.*\)$/.test(s);
  const v = Number(neg ? s.slice(1, -1) : s);
  return neg ? -v : v;
}
/** WI/NRI as a decimal: values above 1 are read as whole percent. */
function parseInterest(raw: string | undefined): number | null {
  if (raw === undefined || raw.trim() === "") return null;
  const v = parseNum(raw.replace("%", ""));
  if (!Number.isFinite(v)) return NaN;
  return v > 1 || raw.includes("%") ? v / 100 : v;
}

export function parsePdpVolumes(text: string): PdpUploadResult {
  const errors: string[] = [], warnings: string[] = [];
  const first = text.split(/\r?\n/).find((l) => l.trim() !== "") ?? "";
  const delim = first.includes("\t") ? "\t" : first.includes(";") && !first.includes(",") ? ";" : ",";
  const grid = splitDelimited(text, delim);
  if (grid.length < 2) return { wells: [], errors: ["Expected a header row and at least one row of volumes."], warnings, rows: 0 };
  const head = grid[0].map(norm);
  const col = (k: keyof typeof ALIASES) => head.findIndex((h) => ALIASES[k].includes(h));
  const c = { well: col("well"), month: col("month"), oil: col("oil"), gas: col("gas"), wi: col("wi"), nri: col("nri") };
  if (c.well < 0) errors.push("No well column: name one 'Well' (or Well Name, Lease, API).");
  if (c.month < 0) errors.push("No month column: name one 'Month' (or Date, Prod Date).");
  if (c.oil < 0 && c.gas < 0) errors.push("No volume columns: name them 'Oil' (bbl) and 'Gas' (Mcf).");
  if (errors.length) return { wells: [], errors, warnings, rows: 0 };

  const byWell = new Map<string, { name: string; wi: number | null; nri: number | null; vols: Map<number, { oil: number; gas: number }> }>();
  let rows = 0;
  for (let i = 1; i < grid.length; i++) {
    const r = grid[i], line = i + 1;
    const name = (r[c.well] ?? "").trim();
    if (!name) { errors.push(`Row ${line}: no well name.`); continue; }
    const mk = parseUploadMonth(r[c.month] ?? "");
    if (mk === null) { errors.push(`Row ${line}: can't read the month '${(r[c.month] ?? "").trim()}'.`); continue; }
    const oil = c.oil < 0 ? 0 : parseNum(r[c.oil]), gas = c.gas < 0 ? 0 : parseNum(r[c.gas]);
    if (!Number.isFinite(oil) || !Number.isFinite(gas)) { errors.push(`Row ${line}: volumes must be numbers.`); continue; }
    if (oil < 0 || gas < 0) { errors.push(`Row ${line}: volumes can't be negative.`); continue; }
    let w = byWell.get(name);
    if (!w) { w = { name, wi: null, nri: null, vols: new Map() }; byWell.set(name, w); }
    if (w.vols.has(mk)) { errors.push(`Row ${line}: ${name} already has ${isoOf(mk).slice(0, 7)}.`); continue; }
    for (const k of ["wi", "nri"] as const) {
      const v = c[k] < 0 ? null : parseInterest(r[c[k]]);
      if (v !== null && !(v >= 0 && v <= 1)) { errors.push(`Row ${line}: ${k.toUpperCase()} must be between 0 and 1 (or 0% to 100%).`); continue; }
      if (v !== null && w[k] === null) w[k] = v;
      else if (v !== null && w[k] !== null && Math.abs((w[k] as number) - v) > 1e-9) warnings.push(`${name}: ${k.toUpperCase()} differs between rows; using the first (${w[k]}).`);
    }
    w.vols.set(mk, { oil, gas });
    rows++;
  }
  if (errors.length) return { wells: [], errors: errors.slice(0, 12).concat(errors.length > 12 ? [`...and ${errors.length - 12} more.`] : []), warnings, rows };

  const wells: PdpUploadWell[] = [];
  for (const w of byWell.values()) {
    const ks = [...w.vols.keys()].sort((a, b) => a - b);
    const start = ks[0], end = ks[ks.length - 1];
    const oil: number[] = [], gas: number[] = [];
    for (let k = start; k <= end; k++) { const v = w.vols.get(k); oil.push(v?.oil ?? 0); gas.push(v?.gas ?? 0); }
    const gaps = end - start + 1 - ks.length;
    if (gaps) warnings.push(`${w.name}: ${gaps} month${gaps === 1 ? "" : "s"} missing between ${isoOf(start).slice(0, 7)} and ${isoOf(end).slice(0, 7)}, read as zero volume (a zero month can trip the economic limit).`);
    wells.push({ name: w.name, wi: w.wi, nri: w.nri, start: isoOf(start), oil, gas });
  }
  return { wells, errors, warnings, rows };
}
