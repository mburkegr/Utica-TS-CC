/**
 * Reads PDP well volumes from a CSV file or rows pasted from Excel (tab-separated).
 * One row per well per month, a header row first. Columns, in any order and case:
 *   well   (well, well name, name, lease, api)          required
 *   month  (month, date, prod date, prod mth, ...)      required
 *   oil    (oil, oil bbl, gross oil, ...)               bbl/month, gross 8/8ths
 *   gas    (gas, gas mcf, gross gas, ...)               Mcf/month, gross 8/8ths, raw wellhead
 *   wi, nri (wi, nri, or any name ending in them, e.g.  required, decimal or whole percent;
 *           GR_TOTAL_WI and GR_TOTAL_NRI)               each well needs them on at least one row
 *   fee profile (fee profile, fee, cost profile)         optional: the well's fee profile by name; blank
 *                                                       or "Default" for the package's Default costs.
 *                                                       A well needs it on one row only.
 *   ngl profile (ngl profile, ngl profile name)         optional: one of the deal's NGL profiles by name,
 *                                                       or "Default" for the deal's Default components;
 *                                                       blank or "Package" for the package's NGL profile. One row per well.
 * At least one of oil and gas is required. Months may be 2027-01-01, 2027-01,
 * 1/1/2027, 1/2027 or Jan-27. Numbers may carry thousands commas. Other
 * columns (Propnum, API10, Operator, ...) are ignored.
 *
 * Wells are keyed and listed by well name, in name order. When several
 * columns could name the well, the earliest alias wins, so "Well" is used
 * before "API". Each well runs from its first month with volume to its last:
 * zero months before first production or after the last are dropped (a
 * forecast file often starts every well on the same date), so they carry no
 * fixed LOE and cannot trip the economic limit. Every month in between is
 * kept, however long the forecast runs.
 */

/** WI and NRI are the file's own, decimal: there are no default interests. */
export interface PdpUploadWell {
  name: string; wi: number; nri: number; start: string; oil: number[]; gas: number[];
  /** The fee profile the file names for the well; absent when the file has none for it (the package's Default). */
  feeProfile?: string;
  /** The NGL profile the file names for the well ("Default" included); absent when the file has none for it (the package's). */
  nglProfile?: string;
}
export interface PdpUploadResult { wells: PdpUploadWell[]; errors: string[]; warnings: string[]; rows: number }

const ALIASES: Record<"well" | "month" | "oil" | "gas" | "wi" | "nri" | "fee" | "ngl", string[]> = {
  well: ["well", "wellname", "name", "lease", "leasename", "api", "apinumber", "uwi"],
  month: ["month", "date", "proddate", "productiondate", "productionmonth", "prodmonth", "prodmth", "productionmth", "mth", "period"],
  oil: ["oil", "oilbbl", "oilbbls", "grossoil", "grossoilbbl", "grossoilbbls", "oilvolume"],
  gas: ["gas", "gasmcf", "grossgas", "grossgasmcf", "gasvolume", "rawgas", "wellheadgas"],
  wi: ["wi", "workinginterest"],
  nri: ["nri", "netrevenueinterest"],
  fee: ["feeprofile", "fee", "feeprofilename", "costprofile"],
  // Not plain "NGL": that is an NGL volume column in some exports.
  ngl: ["nglprofile", "nglprofilename"],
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
  // The earliest alias that is present wins (Well before API); WI and NRI also match a name ending in them.
  const col = (k: keyof typeof ALIASES) => {
    for (const a of ALIASES[k]) { const i = head.indexOf(a); if (i >= 0) return i; }
    if (k === "nri") return head.findIndex((h) => h.endsWith("nri"));
    if (k === "wi") return head.findIndex((h) => h.endsWith("wi") && !h.endsWith("nri"));
    return -1;
  };
  const c = { well: col("well"), month: col("month"), oil: col("oil"), gas: col("gas"), wi: col("wi"), nri: col("nri"), fee: col("fee"), ngl: col("ngl") };
  if (c.well < 0) errors.push("No well column: name one 'Well' (or Well Name, Lease, API).");
  if (c.month < 0) errors.push("No month column: name one 'Month' (or Date, Prod Date).");
  if (c.oil < 0 && c.gas < 0) errors.push("No volume columns: name them 'Oil' (bbl) and 'Gas' (Mcf).");
  if (c.wi < 0) errors.push("No WI column: name one 'WI' (or any name ending in WI, e.g. GR_TOTAL_WI). Each well's WI comes from the file.");
  if (c.nri < 0) errors.push("No NRI column: name one 'NRI' (or any name ending in NRI, e.g. GR_TOTAL_NRI). Each well's NRI comes from the file.");
  if (errors.length) return { wells: [], errors, warnings, rows: 0 };

  const byWell = new Map<string, { name: string; wi: number | null; nri: number | null; fee: string | null; feeWarned: boolean; ngl: string | null; nglWarned: boolean; vols: Map<number, { oil: number; gas: number }> }>();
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
    if (!w) { w = { name, wi: null, nri: null, fee: null, feeWarned: false, ngl: null, nglWarned: false, vols: new Map() }; byWell.set(name, w); }
    if (w.vols.has(mk)) { errors.push(`Row ${line}: ${name} already has ${isoOf(mk).slice(0, 7)}.`); continue; }
    for (const k of ["wi", "nri"] as const) {
      const v = c[k] < 0 ? null : parseInterest(r[c[k]]);
      if (v !== null && !(v >= 0 && v <= 1)) { errors.push(`Row ${line}: ${k.toUpperCase()} must be between 0 and 1 (or 0% to 100%).`); continue; }
      if (v !== null && w[k] === null) w[k] = v;
      else if (v !== null && w[k] !== null && Math.abs((w[k] as number) - v) > 1e-9) warnings.push(`${name}: ${k.toUpperCase()} differs between rows; using the first (${w[k]}).`);
    }
    const fee = c.fee < 0 ? "" : (r[c.fee] ?? "").trim().replace(/\s+/g, " ");
    if (fee && w.fee === null) w.fee = fee;
    else if (fee && w.fee !== null && fee.toLowerCase() !== w.fee.toLowerCase() && !w.feeWarned && (w.feeWarned = true)) warnings.push(`${name}: fee profile differs between rows; using the first (${w.fee}).`);
    const ngl = c.ngl < 0 ? "" : (r[c.ngl] ?? "").trim().replace(/\s+/g, " ");
    if (ngl && w.ngl === null) w.ngl = ngl;
    else if (ngl && w.ngl !== null && ngl.toLowerCase() !== w.ngl.toLowerCase() && !w.nglWarned && (w.nglWarned = true)) warnings.push(`${name}: NGL profile differs between rows; using the first (${w.ngl}).`);
    w.vols.set(mk, { oil, gas });
    rows++;
  }
  if (errors.length) return { wells: [], errors: errors.slice(0, 12).concat(errors.length > 12 ? [`...and ${errors.length - 12} more.`] : []), warnings, rows };

  for (const w of byWell.values()) {
    const missing = [w.wi === null ? "WI" : "", w.nri === null ? "NRI" : ""].filter(Boolean);
    if (missing.length) errors.push(`${w.name}: no ${missing.join(" or ")} on any row. Each well's interests come from the file.`);
  }
  if (errors.length) return { wells: [], errors: errors.slice(0, 12).concat(errors.length > 12 ? [`...and ${errors.length - 12} more.`] : []), warnings, rows };

  const wells: PdpUploadWell[] = [];
  const trimmed: string[] = [], empty: string[] = [];
  for (const w of byWell.values()) {
    const all = [...w.vols.keys()].sort((a, b) => a - b);
    const has = (k: number) => { const v = w.vols.get(k); return !!v && (v.oil > 0 || v.gas > 0); };
    const first = all.findIndex(has);
    let last = all.length - 1;
    while (last >= 0 && !has(all[last])) last--;
    const ks = first < 0 ? [] : all.slice(first, last + 1);
    if (!ks.length) { empty.push(w.name); continue; }
    if (ks.length < all.length) trimmed.push(w.name);
    const start = ks[0], end = ks[ks.length - 1];
    const oil: number[] = [], gas: number[] = [];
    for (let k = start; k <= end; k++) { const v = w.vols.get(k); oil.push(v?.oil ?? 0); gas.push(v?.gas ?? 0); }
    const gaps = end - start + 1 - ks.length;
    if (gaps) warnings.push(`${w.name}: ${gaps} month${gaps === 1 ? "" : "s"} missing between ${isoOf(start).slice(0, 7)} and ${isoOf(end).slice(0, 7)}, read as zero volume (a zero month can trip the economic limit).`);
    wells.push({ name: w.name, wi: w.wi as number, nri: w.nri as number, start: isoOf(start), oil, gas, ...(w.fee && w.fee.toLowerCase() !== "default" ? { feeProfile: w.fee } : {}), ...(w.ngl ? { nglProfile: w.ngl } : {}) });
  }
  if (trimmed.length) warnings.unshift(`${trimmed.length} well${trimmed.length === 1 ? "" : "s"} start at first production: zero months before the first month with volume (or after the last) were dropped.`);
  if (empty.length) warnings.unshift(`${empty.length === 1 ? `${empty[0]} has` : `${empty.length} wells have`} no volume in any month and ${empty.length === 1 ? "was" : "were"} left out${empty.length > 1 ? `: ${empty.slice(0, 5).join(", ")}${empty.length > 5 ? ", ..." : ""}` : ""}.`);
  wells.sort((a, b) => a.name.localeCompare(b.name, "en", { numeric: true, sensitivity: "base" }));
  return { wells, errors, warnings, rows };
}
