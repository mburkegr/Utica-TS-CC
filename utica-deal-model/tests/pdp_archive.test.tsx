/**
 * PDP packages: a named package of PDP wells, read from an ARIES-style
 * forecast export, valued over every month of its forecast, and archived in
 * the page's db. The db is a stand-in with the real contract's shape that
 * refuses any document over 256 KiB, so a full-size package (71 wells of
 * 40-year forecasts, as in the FRIO file) must be chunked to be saved at all.
 */
import "global-jsdom/register";
import React from "react";
import { render, screen, fireEvent, waitFor, act } from "@testing-library/react";
import { App } from "../ui/App";
import { initialState, defaultPdp } from "../ui/state/defaults";
import { parsePdpVolumes } from "../ui/adapters/pdpUpload";
import { valuePdp, wellsFromUpload } from "../ui/adapters/pdp";
import { dbPdpArchiveStore, packPdp, unpackPdp, PDP_ARCHIVE_COLLECTION, type ArchivedPdpSummary } from "../ui/adapters/pdpArchive";
import { runPdp, parseMonth, monthToIso } from "../engine/index";
import { pdpAssumptions } from "../ui/adapters/pdp";
import type { PdpSetup } from "../ui/state/types";
import { deck, lib } from "./adapters";

const data = { typeCurves: lib, priceDeck: deck };
let failures = 0;
const check = (n: string, ok: boolean, d = "") => { console.log(`  ${ok ? "PASS" : "FAIL"}  ${n}${d ? "  (" + d + ")" : ""}`); if (!ok) failures++; };
const navTab = (label: string) => [...document.querySelectorAll(".rail nav .tab")].find((b) => b.textContent === label) as HTMLElement;
const confirm = (id: string) => { fireEvent.click(screen.getByTestId(id)); fireEvent.click(screen.getByTestId(`${id}-confirm`)); };

const DOC_CAP = 256 * 1024;
/** Stand-in db: documents by path, nested collections, live ordered listing, and the 256 KiB document cap. */
function fakeDb() {
  const docs = new Map<string, Record<string, unknown>>();
  const subs = new Set<() => void>();
  const kids = (col: string) => [...docs.entries()].filter(([p]) => p.startsWith(col + "/") && !p.slice(col.length + 1).includes("/"));
  const snap = (rows: [string, Record<string, unknown>][]) => ({ docs: rows.map(([p, b]) => ({ id: p.split("/").pop(), data: () => JSON.parse(JSON.stringify(b)) })) });
  const docRef = (path: string): any => ({
    async set(b: Record<string, unknown>) {
      const size = new TextEncoder().encode(JSON.stringify(b)).length;
      if (size > DOC_CAP) throw { code: "invalid_argument", message: `document over 256 KiB (${size})` };
      docs.set(path, JSON.parse(JSON.stringify(b))); subs.forEach((f) => f());
    },
    async delete() { docs.delete(path); subs.forEach((f) => f()); },
    collection: (sub: string) => colRef(`${path}/${sub}`),
  });
  const colRef = (col: string): any => ({
    doc: (id: string) => docRef(`${col}/${id}`),
    async get() { return snap(kids(col)); },
    orderBy: (f: string, dir: string) => ({
      onSnapshot(next: (s: any) => void) {
        const tell = () => next(snap(kids(col).sort((a, b) => String(b[1][f]).localeCompare(String(a[1][f])) * (dir === "desc" ? 1 : -1))));
        subs.add(tell); tell(); return () => { subs.delete(tell); };
      },
    }),
  });
  return { docs, collection: colRef, doc: docRef };
}

/** A forecast like the FRIO export: every well's rows start 2026-01, zero until first production, then a decline. */
function ariesCsv(wells: { name: string; api: string; firstProd: number; months: number; wi: number; nri: number; q0: number }[]): string {
  const lines = ["Propnum,Well,API10,TC,Operator,Reservoir,GR_TOTAL_WI,GR_TOTAL_NRI,Prod_Mth,Gross_Oil_Bbls,Gross_Gas_Mcf"];
  for (const w of wells) for (let i = 0; i < w.months; i++) {
    const y = 2026 + Math.floor(i / 12), m = (i % 12) + 1;
    const on = i >= w.firstProd, q = on ? w.q0 * Math.pow(0.985, i - w.firstProd) : 0;
    lines.push(`P${w.api},${w.name},${w.api},"APPLIED TC9, fit to prod",EOG,POINT PLEASANT,${w.wi},${w.nri},${m}/1/${y},${q.toFixed(1)},${(q * 14).toFixed(1)}`);
  }
  return lines.join("\n") + "\n";
}

async function main() {
  console.log("\nPDP packages");

  // ---- reading an ARIES export ----
  const csv = ariesCsv([
    { name: "BISHOP TML 10A", api: "3415700010", firstProd: 10, months: 480, wi: 0.01469757, nri: 0.0117581, q0: 9000 },
    { name: "BISHOP TML 2A", api: "3415700002", firstProd: 4, months: 480, wi: 0.01469757, nri: 0.0117581, q0: 8000 },
  ]);
  const p = parsePdpVolumes(csv);
  const w2 = p.wells[0], w10 = p.wells[1];
  check("the ARIES headers read as is: Well, Prod_Mth, Gross_Oil_Bbls, Gross_Gas_Mcf, GR_TOTAL_WI, GR_TOTAL_NRI", p.errors.length === 0 && p.wells.length === 2 && w2.wi === 0.01469757 && w2.nri === 0.0117581, p.errors.join(" | "));
  check("wells are named by the Well column, not Propnum or API10, and listed in well-name order (2A before 10A)", w2.name === "BISHOP TML 2A" && w10.name === "BISHOP TML 10A");
  check("each well starts at its first month with volume; the zero months before it are dropped and reported", w2.start === "2026-05-01" && w10.start === "2026-11-01" && w2.oil[0] > 0 && w2.oil.length === 476 && w10.oil.length === 470 && /2 wells start at first production/.test(p.warnings.join()), `${w2.start} ${w2.oil.length} / ${w10.start} ${w10.oil.length}`);
  check("a header naming the API first still takes the well name from Well", parsePdpVolumes("API,Well,Month,Oil,Gas,WI,NRI\n123,Smith 1H,2027-01,10,20,0.5,0.4\n").wells[0]?.name === "Smith 1H");
  const allZero = parsePdpVolumes("Well,Month,Oil,Gas,WI,NRI\nDry 1,2027-01,0,0,1,0.8\nWet 1,2027-01,5,5,1,0.8\n");
  check("a well with no volume at all is left out, by name", allZero.wells.length === 1 && /Dry 1 has no volume/.test(allZero.warnings.join()), allZero.warnings.join(" | "));

  // ---- every month is valued ----
  const st0 = initialState(deck);
  const deal = { ...st0.inputs.deal, effectiveDate: "2026-01-01" };
  const setup: PdpSetup = { ...defaultPdp(), name: "FRIO", wells: wellsFromUpload(p.wells), fixedLoe: 50 };
  const v = valuePdp(setup, deal, deck);
  const r2 = v.base.wells[0];
  check("a 476-month forecast is valued month by month to its end, with no 360-month cutoff", r2.rows.length === 476 && monthToIso(r2.rows[r2.rows.length - 1].month) === "2065-12-01" && r2.shutInMonth === null, `${r2.rows.length} rows to ${monthToIso(r2.rows[r2.rows.length - 1].month)}`);
  // Counterfactual: the same well with its pre-production zero months kept is shut in before it produces.
  const a = pdpAssumptions(setup, deal);
  const raw = { id: "raw", name: "raw", wi: w2.wi as number, nri: w2.nri as number, firstMonth: parseMonth("2026-01-01"), oil: [0, 0, 0, 0, ...w2.oil], gas: [0, 0, 0, 0, ...w2.gas] };
  const kept = runPdp([raw], a, deal, deck).wells[0];
  check("why the zero months go: kept, the economic limit shuts the well in at its first zero month, before it ever produces", kept.shutInMonth === parseMonth("2026-01-01") && kept.rows.length === 0 && v.perWellPv[0] > 0);

  // ---- archive: chunked to fit the db ----
  const big: PdpSetup = { ...defaultPdp(), name: "FRIO", oilDiff: -7.25, fixedLoe: 2100, selectedRate: 12, wells: Array.from({ length: 71 }, (_, i) => {
    const n = 364 + ((i * 7) % 113);
    const q = (k: number) => Math.round(9000 * Math.pow(0.985, k) * 10 + i) / 10;
    return { id: `pdp-${i + 1}`, name: `WELL ${i + 1}`, wi: 0.01 + i / 10000, nri: 0.008 + i / 12500, start: "2026-11-01", oil: Array.from({ length: n }, (_, k) => q(k)), gas: Array.from({ length: n }, (_, k) => q(k) * 13.7) };
  }) };
  const whole = new TextEncoder().encode(JSON.stringify(big.wells)).length;
  check("a FRIO-sized package cannot be one db document (why it is chunked)", whole > DOC_CAP, `${Math.round(whole / 1024)} KiB`);
  const db = fakeDb();
  const store = dbPdpArchiveStore(db);
  let list: ArchivedPdpSummary[] = [];
  store.subscribe((x) => { list = x; }, () => undefined);
  await store.save("FRIO", big, new Date("2026-12-14T10:00:00Z"));
  const vols = [...db.docs.keys()].filter((k) => k.startsWith(`${PDP_ARCHIVE_COLLECTION}/frio/volumes/`));
  check("saved: one header at archived_pdp/frio and its volumes in chunks under it, every document inside 256 KiB", db.docs.has(`${PDP_ARCHIVE_COLLECTION}/frio`) && vols.length >= 3 && [...db.docs.values()].every((b) => JSON.stringify(b).length <= DOC_CAP), `${vols.length} chunks`);
  check("the list carries headers only: name, wells by well name, no volumes", list.length === 1 && list[0].name === "FRIO" && list[0].wells.length === 71 && list[0].wells[0].name === "WELL 1" && !JSON.stringify(list[0]).includes("\"oil\""));
  const back = await store.open(list[0]);
  check("opened: every well, WI, NRI, start and month of volume comes back exactly, with the tab's assumptions", JSON.stringify(back) === JSON.stringify(big), `${back.wells.length} wells`);

  await store.save("FRIO", { ...big, wells: big.wells.slice(0, 5) }, new Date("2026-12-14T11:00:00Z"));
  const after = [...db.docs.keys()].filter((k) => k.startsWith(`${PDP_ARCHIVE_COLLECTION}/frio/volumes/`));
  check("archiving the same name again replaces it, and the larger save's leftover chunks are deleted", after.length === 1 && list.length === 1 && (await store.open(list[0])).wells.length === 5, `${after.length} chunk(s)`);

  const chunk0 = `${PDP_ARCHIVE_COLLECTION}/frio/volumes/0`;
  db.docs.set(chunk0, { ...db.docs.get(chunk0)!, saveId: "older-save" });
  let refused = "";
  try { await store.open(list[0]); } catch (e: any) { refused = e?.code; }
  check("volumes that don't carry the header's save stamp are refused, not loaded half old and half new", refused === "incomplete");

  await store.save("Ohio PDP", { ...big, name: "Ohio PDP", wells: big.wells.slice(0, 2) }, new Date("2026-12-14T12:00:00Z"));
  check("packages list newest first", list.map((x) => x.name).join() === "Ohio PDP,FRIO");
  await store.remove(list[1]);
  check("deleting a package removes its header and all of its volume chunks", !db.docs.has(`${PDP_ARCHIVE_COLLECTION}/frio`) && ![...db.docs.keys()].some((k) => k.includes("/frio/")) && list.length === 1);
  let tooBig = "";
  try { packPdp("X", { ...big, wells: [{ ...big.wells[0], oil: Array(20000).fill(12345.6), gas: Array(20000).fill(12345.6) }] }, "s", new Date()); } catch (e: any) { tooBig = e?.message ?? ""; }
  check("a well too long for any chunk is refused by name, in plain words", /WELL 1 has too many months to archive/.test(tooBig), tooBig);
  const withProf = packPdp("P", { ...big, wells: big.wells.slice(0, 1), nglProfileId: "lean" }, "s", new Date());
  const { nglProfileId: _drop, ...olderSetup } = withProf.header.setup;
  check("the package keeps its NGL profile; one archived before the choice existed opens on Default",
    unpackPdp({ ...withProf.header, id: "p" }, withProf.chunks).nglProfileId === "lean" && unpackPdp({ ...withProf.header, id: "p", setup: olderSetup }, withProf.chunks).nglProfileId === null);
  const feeP = { id: "fee-1", name: "High G&P", oilDiff: -8, gasDiff: -0.9, nglYield: 5, oilOpexBbl: 2, gasOpexMcf: 0.1, nglOpex: 7, upstreamGpFee: 2.5, gasTransportFee: 0.6, fixedLoe: 4000 };
  const perWell = packPdp("Q", { ...big, feeProfiles: [feeP], wells: big.wells.slice(0, 3).map((w, i) => (i === 0 ? { ...w, feeProfileId: "fee-1", nglProfileId: "lean" } : i === 1 ? { ...w, nglProfileId: "deal-default" } : w)) }, "s", new Date());
  const backQ = unpackPdp({ ...perWell.header, id: "q" }, perWell.chunks);
  check("fee profiles and each well's fee and NGL profile survive archiving; wells without them stay on the package's",
    JSON.stringify(backQ.feeProfiles) === JSON.stringify([feeP]) && backQ.wells[0].feeProfileId === "fee-1" && backQ.wells[0].nglProfileId === "lean"
    && (backQ.wells[1].feeProfileId ?? null) === null && backQ.wells[1].nglProfileId === "deal-default" && (backQ.wells[2].feeProfileId ?? null) === null && (backQ.wells[2].nglProfileId ?? null) === null);
  const { feeProfiles: _f, ...noFees } = perWell.header.setup;
  check("a package archived before fee profiles opens with none", (unpackPdp({ ...perWell.header, id: "q", setup: noFees, wells: perWell.header.wells.map(({ feeProfileId: _a, nglProfileId: _b, ...m }) => m) }, perWell.chunks).feeProfiles ?? []).length === 0);

  // ---- the tab ----
  const ui = fakeDb();
  const st = { ...st0, inputs: { ...st0.inputs, deal: { ...st0.inputs.deal, effectiveDate: "2027-01-01" } } };
  render(<App data={data} initial={st} restoreDraft={false} pdpArchiveStore={dbPdpArchiveStore(ui)} />);
  navTab("PDP Valuation").click();
  await waitFor(() => screen.getByTestId("pdp-archive"));
  fireEvent.click(screen.getByTestId("pdp-archive"));
  await waitFor(() => screen.getByTestId("pdp-archive-status"));
  check("Archive Package asks for a name first", /Name the package first/.test(screen.getByTestId("pdp-archive-status").textContent ?? ""));
  fireEvent.change(screen.getByPlaceholderText("e.g. FRIO"), { target: { value: "FRIO" } });
  fireEvent.change(screen.getByTestId("pdp-paste"), { target: { value: ariesCsv([
    { name: "COBALT CBR 1A", api: "3401900001", firstProd: 3, months: 60, wi: 0.0238544, nri: 0.019, q0: 7000 },
    { name: "ALPHA 2H", api: "3401900002", firstProd: 0, months: 48, wi: 0.0444, nri: 0.0355, q0: 5000 }]) } });
  fireEvent.click(screen.getByTestId("pdp-read-paste"));
  fireEvent.click(screen.getByTestId("pdp-replace"));
  await waitFor(() => screen.getByTestId("pdp-pv-selected"));
  const names = [...document.querySelectorAll("[data-pdp-well]")].map((e) => e.getAttribute("data-pdp-well"));
  check("loaded wells are listed by well name", names.join() === "ALPHA 2H,COBALT CBR 1A", names.join());
  const pv = screen.getByTestId("pdp-pv-selected").textContent;
  await act(async () => { fireEvent.click(screen.getByTestId("pdp-archive")); });
  await waitFor(() => screen.getByTestId("pdp-archive-table"));
  check("archived under its name, and listed with its well count", /Archived "FRIO": 2 wells/.test(screen.getByTestId("pdp-archive-status").textContent ?? "") && !!document.querySelector('[data-pdp-archive-row="frio"]'));

  confirm("pdp-clear");
  fireEvent.change(screen.getByPlaceholderText("e.g. FRIO"), { target: { value: "scratch" } });
  await waitFor(() => screen.getByTestId("pdp-empty"));
  fireEvent.click(document.querySelector('[data-pdp-archive-row="frio"]') as HTMLElement);
  fireEvent.click(screen.getByTestId("pdp-open"));
  await act(async () => { fireEvent.click(screen.getByTestId("pdp-open-confirm")); });
  await waitFor(() => screen.getByTestId("pdp-pv-selected"));
  check("Open Package brings back the name, the wells and the same value", (screen.getByPlaceholderText("e.g. FRIO") as HTMLInputElement).value === "FRIO" && document.querySelectorAll("[data-pdp-well]").length === 2 && screen.getByTestId("pdp-pv-selected").textContent === pv, `${pv} vs ${screen.getByTestId("pdp-pv-selected").textContent}`);
  fireEvent.click(document.querySelector('[data-pdp-archive-row="frio"]') as HTMLElement);
  fireEvent.click(screen.getByTestId("pdp-delete"));
  await act(async () => { fireEvent.click(screen.getByTestId("pdp-delete-confirm")); });
  await waitFor(() => !document.querySelector('[data-pdp-archive-row="frio"]'));
  check("Delete removes it from the archive", !document.querySelector('[data-pdp-archive-row="frio"]') && ui.docs.size === 0);

  console.log(failures ? `\n${failures} PDP package check(s) FAILED` : "\nPDP packages: all checks passed");
  process.exit(failures ? 1 : 0);
}
main().catch((e) => { console.error(e); process.exit(1); });
