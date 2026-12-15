/**
 * Runtime `downloads` capability (published-page contract 0.2.52).
 * `claude.use("downloads")` resolves the namespace or null; null hides the
 * download affordance and the page falls back to copy-to-clipboard.
 */
import React from "react";

type DownloadsNs = { save(req: { filename: string; data: string | Blob }): Promise<{ status: string }> };

let pending: Promise<DownloadsNs | null> | null = null;
/** Resolves the namespace once per page; a missing runtime is never cached, so a later-arriving runtime is still picked up. */
export function resolveDownloads(): Promise<DownloadsNs | null> {
  const c = (globalThis as any).claude;
  if (!c || typeof c.use !== "function") return Promise.resolve(null);
  if (!pending) {
    pending = Promise.resolve(c.use("downloads")).then((ns: any) => (ns && typeof ns.save === "function" ? (ns as DownloadsNs) : null)).catch(() => null);
  }
  return pending;
}

export function useDownloads(): DownloadsNs | null {
  const [ns, setNs] = React.useState<DownloadsNs | null>(null);
  React.useEffect(() => { let alive = true; resolveDownloads().then((d) => { if (alive) setNs(d); }); return () => { alive = false; }; }, []);
  return ns;
}

/** Offer a CSV to the viewer. Returns a short status for the UI; "declined" is silent. */
export async function saveCsv(ns: DownloadsNs, filename: string, csv: string): Promise<"saved" | "declined" | "error"> {
  try { await ns.save({ filename, data: new Blob([csv], { type: "text/csv" }) }); return "saved"; }
  catch (e: any) { return e && e.code === "declined" ? "declined" : "error"; }
}

/** Offer a binary file (e.g. an .xlsx workbook) to the viewer. */
export async function saveBytes(ns: DownloadsNs, filename: string, bytes: Uint8Array, type: string): Promise<"saved" | "declined" | "error"> {
  try { await ns.save({ filename, data: new Blob([bytes as Uint8Array<ArrayBuffer>], { type }) }); return "saved"; }
  catch (e: any) { return e && e.code === "declined" ? "declined" : "error"; }
}

/** Offer any text file (e.g. an HTML report) to the viewer. */
export async function saveText(ns: DownloadsNs, filename: string, text: string, type: string): Promise<"saved" | "declined" | "error"> {
  try { await ns.save({ filename, data: new Blob([text], { type }) }); return "saved"; }
  catch (e: any) { return e && e.code === "declined" ? "declined" : "error"; }
}

/** Put formatted HTML on the clipboard (with a plain-text fallback), so it pastes into an email with its formatting. */
export async function copyHtml(html: string, plain: string): Promise<boolean> {
  try {
    const CI = (globalThis as any).ClipboardItem;
    if (!CI || !navigator.clipboard?.write) return false;
    await navigator.clipboard.write([new CI({ "text/html": new Blob([html], { type: "text/html" }), "text/plain": new Blob([plain], { type: "text/plain" }) })]);
    return true;
  } catch { return false; }
}

export function copyText(text: string): Promise<boolean> {
  try { return (navigator.clipboard?.writeText(text) ?? Promise.reject()).then(() => true).catch(() => false); } catch { return Promise.resolve(false); }
}
