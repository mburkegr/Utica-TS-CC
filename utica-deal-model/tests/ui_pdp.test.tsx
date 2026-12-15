/**
 * PDP Valuation tab: reading uploaded volumes, and the tab end to end. The
 * calculation itself is checked in tests/pdp.test.ts; here the page must show
 * the engine's numbers for what was loaded, react to edits, keep its setup in
 * the working draft, and leave the development run's signature alone.
 */
import "global-jsdom/register";
import React from "react";
import { render, screen, fireEvent, waitFor, cleanup } from "@testing-library/react";
import { App } from "../ui/App";
import { initialState, defaultPdp } from "../ui/state/defaults";
import { inputSignature } from "../ui/state/signature";
import { reducer } from "../ui/state/reducer";
import { DRAFT_KEY, saveDraft } from "../ui/state/draft";
import { parsePdpVolumes, parseUploadMonth } from "../ui/adapters/pdpUpload";
import { valuePdp, wellsFromUpload, pdpWellsCsv, uploadFeeProfiles, uploadNglProfiles } from "../ui/adapters/pdp";
import { fmtThousands } from "../ui/format/format";
import { deck, lib } from "./adapters";

const data = { typeCurves: lib, priceDeck: deck };
let failures = 0;
const check = (n: string, ok: boolean, d = "") => { console.log(`  ${ok ? "PASS" : "FAIL"}  ${n}${d ? "  (" + d + ")" : ""}`); if (!ok) failures++; };
const navTab = (label: string) => [...document.querySelectorAll(".rail nav .tab")].find((b) => b.textContent === label) as HTMLElement;

async function main() {
  console.log("\nPDP Valuation tab");

  // ---- reading volumes ----
  const ym = (y: number, m: number) => y * 12 + m - 1;
  check("months in the usual spellings", parseUploadMonth("2027-03-01") === ym(2027, 3) && parseUploadMonth("2027-03") === ym(2027, 3) && parseUploadMonth("3/1/2027") === ym(2027, 3)
    && parseUploadMonth("3/2027") === ym(2027, 3) && parseUploadMonth("Mar-27") === ym(2027, 3) && parseUploadMonth("March 2027") === ym(2027, 3) && parseUploadMonth("13/2027") === null && parseUploadMonth("soon") === null);
  const csv = 'Well Name,Prod Date,Gross Oil (bbl),Gross Gas (Mcf),WI,NRI\n"Smith, 1H",2027-01-01,"1,200",30000,50%,0.4\n"Smith, 1H",2027-02-01,1100,28000,,\nJones 2H,2027-03-01,900,0,1,0.8\n';
  const p = parsePdpVolumes(csv);
  const smith = p.wells.find((w) => w.name === "Smith, 1H");
  check("CSV: quoted names and thousands commas, header aliases, WI in percent", p.errors.length === 0 && p.wells.length === 2 && !!smith && smith.oil[0] === 1200 && smith.wi === 0.5 && smith.nri === 0.4 && smith.start === "2027-01-01", JSON.stringify(p.errors));
  const tsv = parsePdpVolumes("Well\tMonth\tOil\tGas\tWI\tNRI\nA\t1/2027\t10\t20\t0.5\t0.4\nA\t3/2027\t8\t16\t\t\n");
  check("pasted from Excel (tabs); a missing month is zero, with a warning", tsv.errors.length === 0 && tsv.wells[0].oil.join() === "10,0,8" && tsv.warnings.some((w) => /1 month missing/.test(w)), tsv.warnings.join(" | "));
  const noCols = parsePdpVolumes("Well,Month,Oil,Gas\nA,2027-01,10,20\n");
  check("a file without WI and NRI columns is refused, naming both: there are no default interests", noCols.wells.length === 0 && /No WI column/.test(noCols.errors.join()) && /No NRI column/.test(noCols.errors.join()), noCols.errors.join(" | "));
  const blank = parsePdpVolumes("Well,Month,Oil,Gas,WI,NRI\nA,2027-01,10,20,0.5,0.4\nB,2027-01,10,20,,0.4\nC,2027-01,10,20,,\n");
  check("a well with no WI or NRI on any row is refused by name", blank.wells.length === 0 && blank.errors.length === 2 && /^B: no WI on any row/.test(blank.errors[0]) && /^C: no WI or NRI on any row/.test(blank.errors[1]), blank.errors.join(" | "));
  check("a file without a month column is refused, saying what to name it", /No month column/.test(parsePdpVolumes("Well,Oil,Gas\nA,1,2\n").errors.join()));
  const bad = parsePdpVolumes("Well,Month,Oil,Gas,WI,NRI\nA,2027-01,5,5,1,0.8\nA,2027-01,6,6,1,0.8\nB,someday,1,1,1,0.8\nC,2027-01,-4,0,1,0.8\n");
  check("duplicate months, unreadable months and negative volumes are each refused by row", bad.wells.length === 0 && bad.errors.length === 3 && /Row 3/.test(bad.errors[0]) && /Row 4/.test(bad.errors[1]) && /Row 5/.test(bad.errors[2]), bad.errors.join(" | "));
  const rows = wellsFromUpload(tsv.wells);
  check("loaded wells carry the file's WI and NRI (a blank row takes the well's value from its other rows)", rows[0].wi === 0.5 && rows[0].nri === 0.4);

  // ---- fee profile column ----
  const feeCsv = "Well,Month,Oil,Gas,WI,NRI,Fee Profile\nA,2027-01,10,20,0.5,0.4,High G&P\nA,2027-02,9,18,,,\nB,2027-01,10,20,0.5,0.4,  high  g&p \nC,2027-01,10,20,0.5,0.4,Default\nD,2027-01,10,20,0.5,0.4,\nE,2027-01,10,20,0.5,0.4,Lean Gas\nE,2027-02,9,18,,,Rich\nE,2027-03,8,16,,,Rich\n";
  const fr = parsePdpVolumes(feeCsv);
  const feeOf = (n: string) => fr.wells.find((w) => w.name === n)?.feeProfile;
  check("Fee Profile column: read once per well, blank rows take it from the well's other rows; blank or Default means none",
    fr.errors.length === 0 && feeOf("A") === "High G&P" && feeOf("B") === "high g&p" && feeOf("C") === undefined && feeOf("D") === undefined && feeOf("E") === "Lean Gas", JSON.stringify(fr.wells.map((w) => w.feeProfile)));
  check("a well naming two fee profiles keeps the first, with one warning", fr.warnings.filter((w) => /^E: fee profile differs/.test(w)).length === 1, fr.warnings.join(" | "));
  check("the column is optional, and 'Fee' or 'Cost profile' also name it", parsePdpVolumes("Well,Month,Oil,Gas,WI,NRI\nA,2027-01,1,1,1,0.8\n").wells[0].feeProfile === undefined
    && parsePdpVolumes("Well,Month,Oil,Gas,WI,NRI,Cost Profile\nA,2027-01,1,1,1,0.8,X\n").wells[0].feeProfile === "X" && parsePdpVolumes("Well,Month,Oil,Gas,WI,NRI,Fee\nA,2027-01,1,1,1,0.8,Y\n").wells[0].feeProfile === "Y");
  const have = { ...defaultPdp(), upstreamGpFee: 1.6, feeProfiles: [{ id: "fee-up-1", name: "High G&P", oilDiff: -9, gasDiff: -0.8, nglYield: 5, oilOpexBbl: 2, gasOpexMcf: 0.1, nglOpex: 7, upstreamGpFee: 2.75, gasTransportFee: 0.6, fixedLoe: 4000 }] };
  const uf = uploadFeeProfiles(fr.wells, have);
  const leanFee = uf.feeProfiles.find((p) => p.name === "Lean Gas");
  check("names match the package's profiles ignoring case and spacing; a new name becomes a copy of the Default costs, with an id of its own",
    uf.idOf("high g&p") === "fee-up-1" && uf.feeProfiles.length === 2 && !!leanFee && leanFee.id !== "fee-up-1" && leanFee.upstreamGpFee === 1.6 && leanFee.fixedLoe === have.fixedLoe && uf.idOf(undefined) === null,
    JSON.stringify(uf.summary));
  check("the summary counts wells per profile and marks the new ones", JSON.stringify(uf.summary) === JSON.stringify([{ name: "High G&P", wells: 2, isNew: false }, { name: "Lean Gas", wells: 1, isNew: true }]));
  const ur = wellsFromUpload(fr.wells, [], uf.idOf);
  check("loaded wells carry the profile's id; the others none", ur.find((w) => w.name === "B")?.feeProfileId === "fee-up-1" && ur.find((w) => w.name === "E")?.feeProfileId === leanFee?.id && !("feeProfileId" in ur.find((w) => w.name === "C")!));

  // ---- NGL profile column ----
  const nglCsv = "Well,Month,Oil,Gas,NGL,WI,NRI,NGL Profile\nA,2027-01,10,20,5,0.5,0.4,Rich Gas\nA,2027-02,9,18,4,,,\nB,2027-01,10,20,5,0.5,0.4, rich  GAS\nC,2027-01,10,20,5,0.5,0.4,Default\nD,2027-01,10,20,5,0.5,0.4,\nE,2027-01,10,20,5,0.5,0.4,Unknown Plant\nF,2027-01,10,20,5,0.5,0.4,Rich Gas\nF,2027-02,9,18,4,,,Lean\n";
  const nr = parsePdpVolumes(nglCsv);
  const nglOf = (n: string) => nr.wells.find((w) => w.name === n)?.nglProfile;
  check("NGL Profile column: once per well, blank rows inherit, Default kept (it means the deal Default), blank means none; an 'NGL' volume column is not taken for it",
    nr.errors.length === 0 && nglOf("A") === "Rich Gas" && nglOf("B") === "rich GAS" && nglOf("C") === "Default" && nglOf("D") === undefined && nglOf("E") === "Unknown Plant"
    && parsePdpVolumes("Well,Month,Oil,Gas,NGL,WI,NRI\nA,2027-01,1,1,1,1,0.8\n").wells[0].nglProfile === undefined, JSON.stringify(nr.wells.map((w) => w.nglProfile)));
  check("a well naming two NGL profiles keeps the first, with one warning", nr.warnings.filter((w) => /^F: NGL profile differs/.test(w)).length === 1, nr.warnings.join(" | "));
  const deal0 = initialState(deck).inputs.deal;
  const nglDeal = { ...deal0, nglProfiles: [{ id: "ngl-rich", name: "Rich Gas", content: deal0.content, recoverEthane: deal0.recoverEthane, rejectEthane: deal0.rejectEthane, nglShrink: deal0.nglShrink, nglPrices: deal0.nglPrices }] };
  const un = uploadNglProfiles(nr.wells, nglDeal);
  check("names match the deal's NGL profiles ignoring case and spacing; Default is the deal Default; an unknown name is reported, not created",
    un.idOf("RICH gas") === "ngl-rich" && un.idOf("Default") === "deal-default" && un.idOf("Unknown Plant") === null && un.idOf(undefined) === null
    && JSON.stringify(un.summary) === JSON.stringify([{ name: "Rich Gas", wells: 3, found: true }, { name: "Default", wells: 1, found: true }, { name: "Unknown Plant", wells: 1, found: false }]), JSON.stringify(un.summary));
  const nw = wellsFromUpload(nr.wells, [], undefined, un.idOf);
  check("loaded wells carry the deal profile's id, deal-default for Default, and none for blank or unknown names",
    nw.find((w) => w.name === "B")?.nglProfileId === "ngl-rich" && nw.find((w) => w.name === "C")?.nglProfileId === "deal-default" && !("nglProfileId" in nw.find((w) => w.name === "D")!) && !("nglProfileId" in nw.find((w) => w.name === "E")!));

  // ---- the tab ----
  const st0 = initialState(deck);
  const st = { ...st0, inputs: { ...st0.inputs, deal: { ...st0.inputs.deal, effectiveDate: "2027-01-01" } } };
  const sig0 = inputSignature(st.inputs, st.ui.includeSlot);
  globalThis.localStorage?.removeItem(DRAFT_KEY);
  render(<App data={data} initial={st} restoreDraft={false} />);
  navTab("PDP Valuation").click();
  await waitFor(() => screen.getByTestId("pdp-empty"));
  check("an empty tab says how to start", !!screen.getByTestId("pdp-empty"));

  const decline = (q0: number, d: number, n: number) => Array.from({ length: n }, (_, i) => q0 * Math.pow(1 - d, i));
  const lines = ["Well\tMonth\tOil\tGas\tWI\tNRI"];
  const a = decline(3000, 0.04, 120), b = decline(1500, 0.03, 120);
  a.forEach((x, i) => lines.push(`Alpha 1H\t${2026 + Math.floor((i + 10) / 12)}-${String(((i + 10) % 12) + 1).padStart(2, "0")}\t${x.toFixed(2)}\t${(x * 12).toFixed(2)}\t0.5\t0.4`));
  b.forEach((x, i) => lines.push(`Beta 2H\t${2027 + Math.floor(i / 12)}-${String((i % 12) + 1).padStart(2, "0")}\t${x.toFixed(2)}\t${(x * 20).toFixed(2)}\t75%\t60%`));
  fireEvent.change(screen.getByTestId("pdp-paste"), { target: { value: lines.join("\n") } });
  fireEvent.click(screen.getByTestId("pdp-read-paste"));
  await waitFor(() => screen.getByTestId("pdp-parsed"));
  check("pasted rows are read and summarised before loading", /2 wells, 240 monthly rows/.test(screen.getByTestId("pdp-parsed").textContent ?? ""), screen.getByTestId("pdp-parsed").textContent ?? "");
  fireEvent.click(screen.getByTestId("pdp-replace"));
  await waitFor(() => screen.getByTestId("pdp-grid"));
  check("loading lists each well", document.querySelectorAll("[data-pdp-well]").length === 2);
  const labels = () => [...document.querySelectorAll("label.field .field-label")].map((l) => l.textContent ?? "");
  check("a new deal's PDP costs are the split fees: G&P, gas opex and transport by volume, NGL T&F, basis-only diff",
    ["Upstream G&P ($/WI wellhead Mcf)", "Gas opex ($/WI wellhead Mcf)", "Gas transport ($/WI residue Mcf)", "NGL T&F ($/WI recovered bbl)", "Gas diff to HH ($/Mcf)"].every((l) => labels().includes(l)), labels().filter((l) => /Gas|NGL|G&P/.test(l)).join(" | "));

  // The page's figures are the engine's, for the same setup.
  const loaded = { ...defaultPdp(), wells: wellsFromUpload(parsePdpVolumes(lines.join("\n")).wells) };
  const expected = valuePdp(loaded, st.inputs.deal, deck);
  const pv10 = screen.getByTestId("pdp-pv-selected").textContent;
  check("the headline PV-10 is the engine's", pv10 === fmtThousands(expected.pvSelected, 0) && expected.pvSelected > 0, `${pv10} vs ${fmtThousands(expected.pvSelected, 0)}`);
  const gridRow = (r: number) => [...document.querySelectorAll(`[data-pdp-rate='${r}'] td.num`)].map((td) => td.textContent);
  const i12 = expected.rates.indexOf(12);
  check("the PV-12 row shows the engine's grid, five price cases", gridRow(12).length === 5 && gridRow(12).join("|") === expected.grid[i12].map((x) => fmtThousands(x, 0)).join("|"), gridRow(12).join(" | "));
  check("history before the effective date is not valued: Alpha starts 2026-11, valued from 2027-01", expected.base.wells[0].rows[0].month === ym(2027, 1));
  const beta = expected.base.wells[1];
  const betaRow = document.querySelector("[data-pdp-well='Beta 2H']")!;
  check("each well's WI and NRI are the file's, shown read-only (no input to override them)", beta.wi === 0.75 && beta.nri === 0.6
    && betaRow.querySelector("[data-pdp-wi]")?.textContent === "75.0000%" && betaRow.querySelector("[data-pdp-nri]")?.textContent === "60.0000%" && !betaRow.querySelector("[data-pdp-wi] input"),
    `${betaRow.querySelector("[data-pdp-wi]")?.textContent} / ${betaRow.querySelector("[data-pdp-nri]")?.textContent}`);
  check("no default WI or NRI fields on the tab", ![...document.querySelectorAll("label.field .field-label")].some((l) => /Default (WI|NRI)/.test(l.textContent ?? "")));

  // Edits move the value.
  const loeBox = [...document.querySelectorAll("label.field")].find((l) => /Fixed LOE/.test(l.textContent ?? ""))!.querySelector("input")!;
  fireEvent.focus(loeBox); fireEvent.change(loeBox, { target: { value: "6000" } }); fireEvent.blur(loeBox);
  await waitFor(() => { if (screen.getByTestId("pdp-pv-selected").textContent === pv10) throw new Error("not yet"); });
  const afterWi = valuePdp({ ...loaded, fixedLoe: 6000 }, st.inputs.deal, deck);
  check("raising fixed LOE lowers the PV to the engine's figure", screen.getByTestId("pdp-pv-selected").textContent === fmtThousands(afterWi.pvSelected, 0) && afterWi.pvSelected < expected.pvSelected);
  const offer = [...document.querySelectorAll("label.field")].find((l) => /Purchase price/.test(l.textContent ?? ""))!.querySelector("input")!;
  fireEvent.focus(offer); fireEvent.change(offer, { target: { value: String(Math.round(afterWi.pvSelected)) } }); fireEvent.blur(offer);
  await waitFor(() => { if (screen.getByTestId("pdp-offer-irr").textContent === "-") throw new Error("not yet"); });
  check("paying PV-10 for the wells returns about 10%", screen.getByTestId("pdp-offer-irr").textContent === "10.0%", screen.getByTestId("pdp-offer-irr").textContent ?? "");

  // State: the development run is untouched; the setup survives a reload.
  let s = reducer(st, { type: "SET_PDP", patch: { wells: loaded.wells, oilDiff: -7 } });
  check("PDP changes never mark the development run stale", inputSignature(s.inputs, s.ui.includeSlot) === sig0);
  saveDraft(s);
  const saved = JSON.parse(globalThis.localStorage?.getItem(DRAFT_KEY) ?? "{}");
  check("the working draft keeps the PDP wells and assumptions", saved.ui?.pdp?.wells?.length === 2 && saved.ui.pdp.oilDiff === -7);
  s = reducer(s, { type: "RESET_MODEL", deck });
  check("Reset model clears the PDP setup with everything else", s.ui.pdp.wells.length === 0);
  globalThis.localStorage?.removeItem(DRAFT_KEY);

  // A deal on the combined diff (every deal archived before the fee split opens that way): PDP still uses split fees.
  cleanup();
  const comb = { ...st, inputs: { ...st.inputs, deal: { ...st.inputs.deal, gasCostMethod: "combined_diff" as const } }, ui: { ...st.ui, tab: "pdp" as const, pdp: loaded } };
  render(<App data={data} initial={comb} restoreDraft={false} />);
  await waitFor(() => screen.getByTestId("pdp-grid"));
  const combPv = screen.getByTestId("pdp-pv-selected").textContent;
  check("on a combined-diff deal the PDP tab still shows the split-fee fields",
    ["Upstream G&P ($/WI wellhead Mcf)", "Gas opex ($/WI wellhead Mcf)", "Gas transport ($/WI residue Mcf)", "NGL T&F ($/WI recovered bbl)", "Gas diff to HH ($/Mcf)"].every((l) => labels().includes(l)), labels().filter((l) => /Gas|NGL|G&P/.test(l)).join(" | "));
  check("and the same PV-10 as on a split-fee deal", combPv === pv10 && valuePdp(loaded, comb.inputs.deal, deck).pvSelected === expected.pvSelected, `${combPv} vs ${pv10}`);

  // NGL profile: chosen on the tab from the deal's profiles; the basis line says what was used.
  cleanup();
  const d0 = st.inputs.deal;
  const lean = { id: "lean", name: "Lean", content: { ...d0.content }, recoverEthane: { ...d0.recoverEthane, propane: d0.recoverEthane.propane * 0.5 }, rejectEthane: { ...d0.rejectEthane, propane: d0.rejectEthane.propane * 0.5 },
    nglShrink: { ...d0.nglShrink }, nglPrices: { ...d0.nglPrices } };
  const profSt = { ...st, inputs: { ...st.inputs, deal: { ...d0, nglProfiles: [lean] } }, ui: { ...st.ui, tab: "pdp" as const, pdp: loaded } };
  render(<App data={data} initial={profSt} restoreDraft={false} />);
  await waitFor(() => screen.getByTestId("pdp-grid"));
  const basis = () => screen.getByTestId("pdp-ngl-basis").textContent ?? "";
  check("the NGL basis line names the Default profile and the deal's ethane case", /^NGL: Default profile, ethane rejected \(deal setting\)/.test(basis()) && screen.getByTestId("pdp-pv-selected").textContent === pv10, basis());
  const b0 = expected.base.ngl;
  check("the basis line quotes the recovered barrels' price per barrel", basis().includes(`NGL volumes are the recovered (sales) barrels, priced at ${(b0.salesPctOfWti * 100).toFixed(1)}% of WTI per barrel.`) && b0.salesPctOfWti > b0.nglPctOfWti, basis());
  const alphaGas = loaded.wells[0].gas.slice(2).reduce((t, x, i) => (i < expected.base.wells[0].rows.length ? t + x : t), 0);
  check("net NGL barrels are recovered barrels: Alpha's total is its valued raw gas x recovered GPM / 42 x NRI",
    Math.abs(expected.base.wells[0].totals.netNgl - alphaGas * b0.recoveredGpm / 42 * 0.4) < 1e-6 * expected.base.wells[0].totals.netNgl, `${expected.base.wells[0].totals.netNgl.toFixed(1)} vs ${(alphaGas * b0.recoveredGpm / 42 * 0.4).toFixed(1)}`);
  const profSelect = [...document.querySelectorAll("label.field")].find((l) => l.querySelector(".field-label")?.textContent === "NGL profile")!.querySelector("select")!;
  check("the NGL profile list is Default plus the deal's profiles", [...profSelect.options].map((o) => o.textContent).join("|") === "Default|Lean");
  fireEvent.change(profSelect, { target: { value: "lean" } });
  await waitFor(() => { if (!/^NGL: Lean profile/.test(basis())) throw new Error("not yet"); });
  const onLean = valuePdp({ ...loaded, nglProfileId: "lean" }, profSt.inputs.deal, deck);
  check("choosing a profile revalues on its recoveries: the engine's PV-10, below the Default's", screen.getByTestId("pdp-pv-selected").textContent === fmtThousands(onLean.pvSelected, 0) && onLean.pvSelected < expected.pvSelected && onLean.base.ngl.recoveredGpm < expected.base.ngl.recoveredGpm,
    `${screen.getByTestId("pdp-pv-selected").textContent} vs Default ${pv10}`);
  let ps = reducer(profSt, { type: "SET_PDP", patch: { nglProfileId: "lean" } });
  ps = reducer(ps, { type: "REMOVE_NGL_PROFILE", id: "lean" });
  check("deleting the profile puts the package back on Default", ps.ui.pdp.nglProfileId === null);
  cleanup();
  render(<App data={data} initial={{ ...st, ui: { ...st.ui, tab: "pdp" as const, pdp: { ...loaded, nglProfileId: "lean" } } }} restoreDraft={false} />);
  await waitFor(() => screen.getByTestId("pdp-grid"));
  check("a package saved on a profile this deal lacks says so, and is valued on Default", !!screen.queryByTestId("pdp-ngl-missing") && /^NGL: Default profile/.test(basis()) && screen.getByTestId("pdp-pv-selected").textContent === pv10);

  // Fee profiles and per-well profiles.
  cleanup();
  render(<App data={data} initial={profSt} restoreDraft={false} />);
  await waitFor(() => screen.getByTestId("pdp-grid"));
  const wellPv = (n: string) => document.querySelector(`[data-pdp-well-pv='${n}']`)?.textContent ?? "";
  const alphaPv0 = wellPv("Alpha 1H"), pv0 = screen.getByTestId("pdp-pv-selected").textContent;
  fireEvent.click(screen.getByTestId("pdp-add-fee-profile"));
  await waitFor(() => document.querySelector("[data-pdp-fee-profile='Fee profile 1']") ?? (() => { throw new Error("not yet"); })());
  const feeRow = document.querySelector("[data-pdp-fee-profile='Fee profile 1']")!;
  const gpBox = feeRow.querySelectorAll("input")[5] as HTMLInputElement;
  check("a new fee profile starts as a copy of the Default costs", gpBox.value.replace(/[^0-9.]/g, "") === "1.40", gpBox.value);
  fireEvent.focus(gpBox); fireEvent.change(gpBox, { target: { value: "3" } }); fireEvent.blur(gpBox);
  const betaFee = document.querySelector("select[data-pdp-fee='Beta 2H']") as HTMLSelectElement;
  const feeId = [...betaFee.options].find((o) => o.textContent === "Fee profile 1")!.value;
  check("each well's fee profile list is Default plus the package's profiles", [...betaFee.options].map((o) => o.textContent).join("|") === "Default|Fee profile 1");
  fireEvent.change(betaFee, { target: { value: feeId } });
  await waitFor(() => { if (screen.getByTestId("pdp-pv-selected").textContent === pv0) throw new Error("not yet"); });
  const fp = { ...defaultPdp(), id: feeId, name: "Fee profile 1", upstreamGpFee: 3 };
  const feeSetup = { ...loaded, feeProfiles: [{ id: feeId, name: "Fee profile 1", oilDiff: fp.oilDiff, gasDiff: fp.gasDiff, nglYield: fp.nglYield, oilOpexBbl: fp.oilOpexBbl, gasOpexMcf: fp.gasOpexMcf, nglOpex: fp.nglOpex, upstreamGpFee: 3, gasTransportFee: fp.gasTransportFee, fixedLoe: fp.fixedLoe }],
    wells: loaded.wells.map((w) => (w.name === "Beta 2H" ? { ...w, feeProfileId: feeId } : w)) };
  const onFee = valuePdp(feeSetup, profSt.inputs.deal, deck);
  check("putting Beta on a $3.00 G&P profile lowers the package to the engine's PV-10; Alpha's own value is unchanged",
    screen.getByTestId("pdp-pv-selected").textContent === fmtThousands(onFee.pvSelected, 0) && onFee.pvSelected < expected.pvSelected && wellPv("Alpha 1H") === alphaPv0,
    `${screen.getByTestId("pdp-pv-selected").textContent} vs ${pv0}`);
  check("the profile row counts its wells", feeRow.querySelectorAll("td.num")[0]?.textContent === "1");
  const alphaNgl = document.querySelector("select[data-pdp-ngl='Alpha 1H']") as HTMLSelectElement;
  check("each well's NGL list is the package's, the deal Default, and the deal's profiles", [...alphaNgl.options].map((o) => o.textContent).join("|") === "Package (Default)|Default|Lean");
  fireEvent.change(alphaNgl, { target: { value: "lean" } });
  const both = { ...feeSetup, wells: feeSetup.wells.map((w) => (w.name === "Alpha 1H" ? { ...w, nglProfileId: "lean" } : w)) };
  const onBoth = valuePdp(both, profSt.inputs.deal, deck);
  await waitFor(() => { if (screen.getByTestId("pdp-pv-selected").textContent !== fmtThousands(onBoth.pvSelected, 0)) throw new Error("not yet"); });
  check("putting Alpha on the Lean NGL profile revalues only Alpha", wellPv("Alpha 1H") !== alphaPv0 && onBoth.base.wells[0].ngl.profileName === "Lean" && onBoth.base.wells[1].ngl.profileName === "Default");
  const csvText = pdpWellsCsv(onBoth, 10, both, profSt.inputs.deal);
  const csvDeal = pdpWellsCsv(onBoth, 10, both, profSt.inputs.deal);
  const pkgSetup = { ...both, wells: [...both.wells, { ...both.wells[1], id: "w3", name: "Gamma 3H", nglProfileId: "deal-default" }, { ...both.wells[1], id: "w4", name: "Delta 4H", nglProfileId: "gone" }] };
  const csvPkg = pdpWellsCsv(valuePdp(pkgSetup, profSt.inputs.deal, deck), 10, pkgSetup, profSt.inputs.deal);
  check("with the deal, a well on the package's NGL profile (or on one that is gone) exports as Package; a named profile and the deal Default by name",
    /\nAlpha 1H,0\.5,0\.4,Default,Lean,/.test(csvDeal) && /\nBeta 2H,0\.75,0\.6,Fee profile 1,Package,/.test(csvDeal) && /\nGamma 3H,[^,]*,[^,]*,Fee profile 1,Default,/.test(csvPkg) && /\nDelta 4H,[^,]*,[^,]*,Fee profile 1,Package,/.test(csvPkg),
    csvPkg.split("\n").map((l) => l.split(",").slice(0, 5).join(",")).join(" / "));
  const backIn = uploadNglProfiles([{ name: "x", wi: 1, nri: 1, start: "2027-01-01", oil: [1], gas: [1], nglProfile: "Package" }, { name: "y", wi: 1, nri: 1, start: "2027-01-01", oil: [1], gas: [1], nglProfile: "PACKAGE " }], profSt.inputs.deal);
  check("and Package reads back in as the package's NGL profile, not as a missing name", backIn.idOf("Package") === null && backIn.summary.length === 0);
  const pkgNamed = uploadNglProfiles([{ name: "x", wi: 1, nri: 1, start: "2027-01-01", oil: [1], gas: [1], nglProfile: "Package" }], { ...profSt.inputs.deal, nglProfiles: [{ ...lean, id: "pk", name: "Package" }] });
  check("unless the deal has a profile named Package", pkgNamed.idOf("package") === "pk" && pkgNamed.summary[0]?.found === true);
  check("the wells CSV names each well's fee and NGL profile", /^Well,WI,NRI,Fee profile,NGL profile,/.test(csvText) && /Alpha 1H,0\.5,0\.4,Default,Lean,/.test(csvText) && /Beta 2H,0\.75,0\.6,Fee profile 1,Package,/.test(csvText), csvText.split("\n").slice(0, 3).join(" / "));
  // Bulk: select every well, set the NGL profile, keep fee profiles.
  fireEvent.click(screen.getByTestId("pdp-pick-all"));
  const bulkNgl = [...document.querySelectorAll("label.field")].find((l) => l.querySelector(".field-label")?.textContent === "Set NGL profile")!.querySelector("select")!;
  fireEvent.change(bulkNgl, { target: { value: "deal-default" } });
  check("the apply button counts the selected wells", screen.getByTestId("pdp-bulk-apply").textContent === "Apply to 2 selected wells");
  fireEvent.click(screen.getByTestId("pdp-bulk-apply"));
  await waitFor(() => { if (alphaNgl.value !== "deal-default") throw new Error("not yet"); });
  check("apply sets the NGL profile on every selected well and keeps their fee profiles", (document.querySelector("select[data-pdp-ngl='Beta 2H']") as HTMLSelectElement).value === "deal-default" && betaFee.value === feeId);
  fireEvent.click(feeRow.querySelector("button.link")!);
  await waitFor(() => { if (betaFee.value !== "") throw new Error("not yet"); });
  check("removing a fee profile puts its wells back on Default", !document.querySelector("[data-pdp-fee-profile]") && betaFee.value === "");
  let rs = reducer(profSt, { type: "SET_PDP", patch: { wells: loaded.wells.map((w) => ({ ...w, nglProfileId: "lean" })) } });
  rs = reducer(rs, { type: "REMOVE_NGL_PROFILE", id: "lean" });
  check("deleting an NGL profile puts wells on it back on the package's", rs.ui.pdp.wells.every((w) => w.nglProfileId === null));
  cleanup();
  render(<App data={data} initial={{ ...st, ui: { ...st.ui, tab: "pdp" as const, pdp: { ...loaded, wells: loaded.wells.map((w, i) => (i === 0 ? { ...w, nglProfileId: "gone" } : w)) } } }} restoreDraft={false} />);
  await waitFor(() => screen.getByTestId("pdp-grid"));
  check("a well saved on an NGL profile this deal lacks is named in a warning and valued on the package's", /^Alpha 1H: the NGL profile/.test(screen.queryByTestId("pdp-well-ngl-missing")?.textContent ?? "") && screen.getByTestId("pdp-pv-selected").textContent === pv10);

  // Pasting a file with a Fee Profile column: the banner lists the profiles, loading puts each well on its own.
  cleanup();
  render(<App data={data} initial={{ ...st, ui: { ...st.ui, tab: "pdp" as const } }} restoreDraft={false} />);
  await waitFor(() => screen.getByTestId("pdp-empty"));
  fireEvent.change(screen.getByTestId("pdp-paste"), { target: { value: lines.map((l, i) => l + (i === 0 ? "\tFee Profile" : l.startsWith("Beta") && i % 7 === 0 ? "\tHigh G&P" : "\t")).join("\n") } });
  fireEvent.click(screen.getByTestId("pdp-read-paste"));
  await waitFor(() => screen.getByTestId("pdp-parsed-fees"));
  check("the read banner lists the file's fee profiles before loading", screen.getByTestId("pdp-parsed-fees").textContent === "Fee profiles: High G&P (1 well, new: a copy of Default to fill in); any other well on Default.", screen.getByTestId("pdp-parsed-fees").textContent ?? "");
  fireEvent.click(screen.getByTestId("pdp-replace"));
  await waitFor(() => screen.getByTestId("pdp-grid"));
  const betaSel = document.querySelector("select[data-pdp-fee='Beta 2H']") as HTMLSelectElement, alphaSel = document.querySelector("select[data-pdp-fee='Alpha 1H']") as HTMLSelectElement;
  check("loading adds the profile and puts Beta on it; Alpha stays on Default; the value is unchanged until the profile's costs change",
    betaSel.selectedOptions[0]?.textContent === "High G&P" && alphaSel.value === "" && !!document.querySelector("[data-pdp-fee-profile='High G&P']") && screen.getByTestId("pdp-pv-selected").textContent === pv10);

  // Pasting a file with an NGL Profile column on a deal with a Lean profile.
  cleanup();
  render(<App data={data} initial={{ ...profSt, ui: { ...profSt.ui, pdp: defaultPdp() } }} restoreDraft={false} />);
  await waitFor(() => screen.getByTestId("pdp-empty"));
  fireEvent.change(screen.getByTestId("pdp-paste"), { target: { value: lines.map((l, i) => l + (i === 0 ? "\tNGL Profile" : i === 1 ? "\tlean" : i === 130 ? "\tMystery" : "\t")).join("\n") } });
  fireEvent.click(screen.getByTestId("pdp-read-paste"));
  await waitFor(() => screen.getByTestId("pdp-parsed-ngl"));
  check("the read banner lists the NGL profiles found and the ones the deal lacks", screen.getByTestId("pdp-parsed-ngl").textContent
    === "NGL profiles: Lean (1 well). Not in this deal, so on the package's NGL profile: Mystery (1 well); add it on Pricing & NGL and read the file again; any other well on the package's.", screen.getByTestId("pdp-parsed-ngl").textContent ?? "");
  fireEvent.click(screen.getByTestId("pdp-replace"));
  await waitFor(() => screen.getByTestId("pdp-grid"));
  const leanOnAlpha = valuePdp({ ...loaded, wells: loaded.wells.map((w) => (w.name === "Alpha 1H" ? { ...w, nglProfileId: "lean" } : w)) }, profSt.inputs.deal, deck);
  check("loading puts Alpha on Lean and Beta on the package's, at the engine's PV-10", (document.querySelector("select[data-pdp-ngl='Alpha 1H']") as HTMLSelectElement).value === "lean"
    && (document.querySelector("select[data-pdp-ngl='Beta 2H']") as HTMLSelectElement).value === "" && screen.getByTestId("pdp-pv-selected").textContent === fmtThousands(leanOnAlpha.pvSelected, 0) && leanOnAlpha.pvSelected !== expected.pvSelected);

  if (failures) { console.log(`\n${failures} check(s) failed.`); process.exit(1); }
  console.log("\nPDP Valuation tab: all checks passed.");
}
main().then(() => process.exit(failures ? 1 : 0), (e) => { console.error(e); process.exit(1); });
