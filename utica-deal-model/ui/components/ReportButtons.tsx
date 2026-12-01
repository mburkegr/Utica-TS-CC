import React from "react";
import { useDownloads, saveText, copyHtml } from "../adapters/downloads";

/**
 * "Download for export" (an HTML file) and "Copy for email" (the same report on
 * the clipboard as formatted HTML). The report is built on click: drawing the
 * charts takes a moment, so the buttons show that it is working.
 */
export function ReportButtons({ filename, build }: { filename: string; build: () => Promise<string> }) {
  const dl = useDownloads();
  const [msg, setMsg] = React.useState<string | null>(null);
  const [working, setWorking] = React.useState(false);
  const flash = (m: string) => { setMsg(m); setTimeout(() => setMsg(null), 3000); };
  const run = async (act: (html: string) => Promise<string>) => {
    setWorking(true);
    try { flash(await act(await build())); } catch { flash("Export failed"); } finally { setWorking(false); }
  };
  return (
    <span className="export">
      {dl && <button className="btn primary" data-testid="download-export" disabled={working} onClick={() => run(async (html) => { const r = await saveText(dl, filename, html, "text/html"); return r === "saved" ? "Saved" : r === "declined" ? "" : "Download unavailable"; })}>Download for export</button>}
      <button className="btn secondary" data-testid="copy-export" disabled={working} onClick={() => run(async (html) => {
        const body = /<body[^>]*>([\s\S]*)<\/body>/.exec(html)?.[1] ?? html;
        const plain = body.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim();
        return (await copyHtml(body, plain)) ? "Copied - paste into your email" : "Copy failed - use Download for export";
      })}>Copy for email</button>
      {working && <span className="status"><span className="spinner" /> Drawing charts</span>}
      {!working && msg && <span className="status">{msg}</span>}
    </span>
  );
}
