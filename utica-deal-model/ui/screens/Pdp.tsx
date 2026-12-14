import React from "react";
import { useApp } from "../state/context";
import { NumberField, TextField, MonthField, Toggle, Section, Row, Banner, ConfirmButton } from "../components/fields";
import { ExportButtons } from "../components/ExportButtons";
import type { PdpSetup, PdpWellRow } from "../state/types";
import { parsePdpVolumes, type PdpUploadResult } from "../adapters/pdpUpload";
import { valuePdp, pdpAnnual, pdpEffectiveDate, wellsFromUpload, pdpGridCsv, pdpMonthlyCsv, pdpAnnualCsv, pdpWellsCsv } from "../adapters/pdp";
import { fmtNumber, fmtPct, fmtThousands, fmtMonth, fmtMultiple, fmtTimestamp } from "../format/format";
import { safeFileStem } from "../format/csv";
import { monthToIso } from "../../engine/index";
import { usePdpArchive } from "../state/pdpArchiveContext";
import { archiveId } from "../adapters/archive";
import type { ArchivedPdpSummary } from "../adapters/pdpArchive";

const EXAMPLE = "Well,Month,Oil,Gas,WI,NRI\nSmith 1H,2027-01-01,4200,61000,0.5,0.4\nSmith 1H,2027-02-01,3900,57500,,\nJones 2H,2027-01-01,2800,48000,,";
const k = (x: number) => fmtThousands(x, 0);
const vol = (x: number) => fmtNumber(x, 0);

/**
 * PDP valuation: producing wells from uploaded monthly gross volumes, valued
 * with the deal's pricing, NGL and taxes plus the cost assumptions here.
 */
export function Pdp() {
  const { state, dispatch, data } = useApp();
  const setup = state.ui.pdp;
  const deal = state.inputs.deal;
  const set = (patch: Partial<PdpSetup>) => dispatch({ type: "SET_PDP", patch });
  const stem = safeFileStem(setup.name.trim() || state.ui.opportunityName);
  const split = deal.gasCostMethod === "split_fees";

  const [paste, setPaste] = React.useState("");
  const [parsed, setParsed] = React.useState<(PdpUploadResult & { source: string }) | null>(null);
  const read = (text: string, source: string) => setParsed({ ...parsePdpVolumes(text), source });
  const onFile = (f: File | undefined) => { if (f) f.text().then((t) => read(t, f.name)); };
  const load = (mode: "replace" | "add") => {
    if (!parsed || parsed.errors.length || !parsed.wells.length) return;
    const keep = mode === "add" ? setup.wells : [];
    set({ wells: [...keep, ...wellsFromUpload(parsed.wells, setup, keep)] });
    setParsed(null); setPaste("");
  };
  const setWell = (id: string, patch: Partial<PdpWellRow>) => set({ wells: setup.wells.map((w) => (w.id === id ? { ...w, ...patch } : w)) });

  const val = React.useMemo(() => {
    if (!setup.wells.length) return null;
    try { return { ok: valuePdp(setup, deal, data.priceDeck) }; } catch (e) { return { error: e instanceof Error ? e.message : String(e) }; }
  }, [setup, deal, data.priceDeck]);
  const v = val && "ok" in val ? val.ok : null;
  const annual = React.useMemo(() => (v ? pdpAnnual(v.base, v.rate) : []), [v]);
  const rateLabel = `PV-${setup.selectedRate}`;
  const [ratesText, setRatesText] = React.useState(setup.rates.join(", "));
  const commitRates = (t: string) => {
    setRatesText(t);
    const r = t.split(/[,\s]+/).map(Number).filter((x) => t.trim() !== "" && Number.isFinite(x) && x >= 0 && x <= 100);
    if (r.length) set({ rates: r });
  };

  return (
    <>
      <PdpPackage setup={setup} onLoad={(s) => set(s)} onName={(name) => set({ name })} />
      <Section title="Wells and volumes"
        note="Upload a CSV, or copy the rows from Excel and paste them below. One row per well per month, with a header row: Well, Month, Oil (bbl), Gas (Mcf), and optionally WI and NRI (an ARIES export with Well, Prod_Mth, Gross_Oil_Bbls, Gross_Gas_Mcf, GR_TOTAL_WI and GR_TOTAL_NRI reads as is). Volumes are gross 8/8ths; gas is raw wellhead gas, as in the type-curve library. Wells are listed by well name and run from first production through the last month of the forecast, with no 360-month cutoff. Wells without WI or NRI in the file take the defaults here.">
        <Row>
          <label className="btn secondary file-pick">Choose CSV file<input type="file" accept=".csv,.txt,.tsv,text/csv,text/plain" data-testid="pdp-file" onChange={(e) => { onFile(e.target.files?.[0]); e.target.value = ""; }} /></label>
          <NumberField label="Default WI" value={setup.defaultWi * 100} onChange={(x) => set({ defaultWi: x / 100 })} min={0} max={100} step={1} decimals={2} suffix="%" width={130} />
          <NumberField label="Default NRI" value={setup.defaultNri * 100} onChange={(x) => set({ defaultNri: x / 100 })} min={0} max={100} step={1} decimals={2} suffix="%" width={130} />
        </Row>
        <textarea className="pdp-paste" data-testid="pdp-paste" rows={5} value={paste} placeholder={EXAMPLE} onChange={(e) => setPaste(e.target.value)} spellCheck={false} />
        <Row><button className="btn secondary" data-testid="pdp-read-paste" disabled={!paste.trim()} onClick={() => read(paste, "pasted rows")}>Read pasted rows</button></Row>
        {parsed && (parsed.errors.length
          ? <Banner kind="error"><b>Couldn't read {parsed.source}.</b><ul className="pdp-msgs" data-testid="pdp-errors">{parsed.errors.map((e, i) => <li key={i}>{e}</li>)}</ul></Banner>
          : <Banner kind="info">
              <span data-testid="pdp-parsed">Read {parsed.source}: {parsed.wells.length} well{parsed.wells.length === 1 ? "" : "s"}, {parsed.rows.toLocaleString()} monthly rows.</span>
              {parsed.warnings.length > 0 && <ul className="pdp-msgs">{parsed.warnings.slice(0, 8).map((w, i) => <li key={i}>{w}</li>)}</ul>}
              <span className="row">
                <button className="btn primary" data-testid="pdp-replace" onClick={() => load("replace")}>{setup.wells.length ? "Replace the wells" : "Load these wells"}</button>
                {setup.wells.length > 0 && <button className="btn secondary" data-testid="pdp-add" onClick={() => load("add")}>Add to the {setup.wells.length} loaded</button>}
                <button className="link" onClick={() => setParsed(null)}>Cancel</button>
              </span>
            </Banner>)}
        {setup.wells.length > 0 && (
          <>
            <div className="table-wrap"><table className="mini" data-testid="pdp-wells">
              <thead><tr><th>Well</th><th className="num">WI</th><th className="num">NRI</th><th>Volumes from</th><th className="num">Months</th><th className="num">Gross oil (bbl)</th><th className="num">Gross gas (Mcf)</th>
                <th className="num">Net BOE to limit</th><th>Economic limit</th><th className="num">{rateLabel}</th><th /></tr></thead>
              <tbody>
                {setup.wells.map((w, i) => {
                  const r = v?.base.wells[i];
                  return (
                    <tr key={w.id} data-pdp-well={w.name}>
                      <td>{w.name}</td>
                      <td className="num"><NumberField value={w.wi * 100} onChange={(x) => setWell(w.id, { wi: x / 100 })} min={0} max={100} step={1} decimals={2} suffix="%" width={110} /></td>
                      <td className="num"><NumberField value={w.nri * 100} onChange={(x) => setWell(w.id, { nri: x / 100 })} min={0} max={100} step={1} decimals={2} suffix="%" width={110} /></td>
                      <td>{fmtMonth(w.start)}</td><td className="num">{w.oil.length}</td>
                      <td className="num">{vol(w.oil.reduce((s, x) => s + x, 0))}</td><td className="num">{vol(w.gas.reduce((s, x) => s + x, 0))}</td>
                      <td className="num">{r ? vol(r.totals.netBoe) : ""}</td>
                      <td>{r ? (r.shutInMonth === null ? "end of volumes" : fmtMonth(monthToIso(r.shutInMonth))) : ""}</td>
                      <td className="num" data-pdp-well-pv={w.name}>{v ? k(v.perWellPv[i]) : ""}</td>
                      <td><button className="link" title="Remove this well" onClick={() => set({ wells: setup.wells.filter((x) => x.id !== w.id) })}>Remove</button></td>
                    </tr>
                  );
                })}
              </tbody>
            </table></div>
            <Row>
              {v && <ExportButtons filename={`${stem}_PDP_Wells.csv`} label="wells" csv={() => pdpWellsCsv(v, setup.selectedRate)} />}
              <ConfirmButton label="Remove all wells" confirmLabel={`Remove all ${setup.wells.length}`} onConfirm={() => set({ wells: [] })} testId="pdp-clear" />
            </Row>
          </>
        )}
      </Section>

      <Section title="Cost assumptions"
        note={`These apply to every well. Prices, the NGL profile, severance and ad valorem, and the gas and NGL cost method come from the Pricing & NGL and Costs & Taxes tabs, so PDP and development use one deck and one fee structure. Revenue and taxes are at each well's NRI; costs are at its WI: ${split ? "upstream G&P and gas LOE on wellhead gas, gas transport on residue gas, NGL T&F on recovered NGL barrels, the gas diff on price only" : "the gas diff includes GP&T, gas opex on residue gas, NGL opex on pre-recovery NGL barrels"}; fixed LOE per gross well per month. No capex.`}>
        <Row>
          <Toggle label="Value as of the deal's effective date" checked={setup.effectiveDate === null} onChange={(on) => set({ effectiveDate: on ? null : deal.effectiveDate })} />
          <MonthField label="Effective date" value={pdpEffectiveDate(setup, deal)} disabled={setup.effectiveDate === null} onChange={(iso) => set({ effectiveDate: iso })} help="Volumes before this month are history and not valued; cash flows are discounted to it." />
          <Toggle label="Economic limit" checked={setup.applyEconomicLimit} onChange={(x) => set({ applyEconomicLimit: x })} help="On: each well stops at its first month of negative net operating cash flow, as in the development model." />
        </Row>
        <Row>
          <NumberField label="Oil differential ($/bbl)" value={setup.oilDiff} onChange={(x) => set({ oilDiff: x })} step={0.25} decimals={2} prefix="$" />
          <NumberField label={split ? "Gas diff to HH ($/Mcf)" : "Gas differential ($/residue Mcf, incl. GP&T)"} value={setup.gasDiff} onChange={(x) => set({ gasDiff: x })} step={0.05} decimals={2} prefix="$" />
          <NumberField label="NGL yield (GPM, raw gas)" value={setup.nglYield} onChange={(x) => set({ nglYield: x })} step={0.1} min={0} decimals={2} />
        </Row>
        <Row>
          <NumberField label="Oil opex ($/bbl)" value={setup.oilOpexBbl} onChange={(x) => set({ oilOpexBbl: x })} step={0.05} min={0} decimals={2} prefix="$" />
          {split && <NumberField label="Upstream G&P ($/WI wellhead Mcf)" value={setup.upstreamGpFee ?? 0} onChange={(x) => set({ upstreamGpFee: x })} step={0.05} min={0} decimals={2} prefix="$" />}
          <NumberField label={split ? "Gas opex ($/WI wellhead Mcf)" : "Gas opex ($/residue Mcf)"} value={setup.gasOpexMcf} onChange={(x) => set({ gasOpexMcf: x })} step={0.01} min={0} decimals={2} prefix="$" />
          {split && <NumberField label="Gas transport ($/WI residue Mcf)" value={setup.gasTransportFee ?? 0} onChange={(x) => set({ gasTransportFee: x })} step={0.05} min={0} decimals={2} prefix="$" />}
          <NumberField label={split ? "NGL T&F ($/WI recovered bbl)" : "NGL opex ($/bbl, pre-recovery)"} value={setup.nglOpex} onChange={(x) => set({ nglOpex: x })} step={0.25} min={0} decimals={2} prefix="$" />
          <NumberField label="Fixed LOE ($/well/mo)" value={setup.fixedLoe} onChange={(x) => set({ fixedLoe: x })} step={50} min={0} decimals={0} prefix="$" />
        </Row>
        <p className="muted" data-testid="pdp-pricing-source">
          Pricing: {deal.pricingMode === "file" ? `price deck, flat $${deal.oilPrice.toFixed(2)} oil / $${deal.gasPrice.toFixed(2)} gas from ${fmtMonth(deal.oilFlatStartDate ?? "")} (oil) and ${fmtMonth(deal.gasFlatStartDate ?? "")} (gas)` : `flat $${deal.oilPrice.toFixed(2)} oil / $${deal.gasPrice.toFixed(2)} gas`}.
          {" "}Severance: {deal.useSevTaxPct ? `${deal.oilSevTax}% oil, ${deal.gasSevTax}% gas revenue` : `$${deal.oilSevTax}/bbl oil, $${deal.gasSevTax}/wellhead Mcf gas`}; ad valorem {fmtPct(deal.adValTax, 2)}.
        </p>
      </Section>

      {!setup.wells.length && <div className="empty" data-testid="pdp-empty"><h3>No PDP wells loaded</h3><p>Load monthly volumes above to value the wells. The PV table, offer test and annual cash flow appear here once wells are loaded.</p></div>}
      {val && "error" in val && <Banner kind="error"><span data-testid="pdp-error">{val.error}</span></Banner>}

      {v && (
        <>
          <div className="band">
            <div className="band-returns">
              <div className="kpi"><div className="kpi-label">{rateLabel}</div><div className="kpi-value" data-testid="pdp-pv-selected">{fmtThousands(v.pvSelected, 0)}</div></div>
              <div className="kpi"><div className="kpi-label">Undiscounted cash flow</div><div className="kpi-value">{fmtThousands(v.pv0, 0)}</div></div>
            </div>
            <div className="band-stats">
              <div className="stat"><span>Wells</span><b>{v.base.wells.length}</b><em>{v.base.wells.filter((w) => w.rows.length === 0).length} with no value after the effective date</em></div>
              <div className="stat"><span>Net reserves</span><b>{fmtNumber(v.base.totals.netBoe / 1000, 1)} MBOE</b><em>{fmtNumber(v.base.totals.netOil / 1000, 1)} MBO, {fmtNumber(v.base.totals.netGas / 1000, 0)} MMcf, {fmtNumber(v.base.totals.netNgl / 1000, 1)} MBbl NGL</em></div>
              <div className="stat"><span>First-month net rate</span><b>{fmtNumber(v.firstMonthBoePerDay, 0)} BOE/d</b><em>{v.firstMonthBoePerDay > 0 ? `${fmtNumber(v.pvSelected / v.firstMonthBoePerDay, 0, "$")} per flowing BOE/d at ${rateLabel}` : "no volumes in the effective month"}</em></div>
              <div className="stat"><span>{rateLabel} per net BOE</span><b>{v.base.totals.netBoe > 0 ? fmtNumber(v.pvSelected / v.base.totals.netBoe, 2, "$") : "N/A"}</b><em>through the economic limit</em></div>
            </div>
          </div>

          <Section title="PV sensitivity: discount rate and price"
            note="Present value of net operating cash flow at each rate (down the side) and price case (across the top). Each price case moves oil and gas together across the whole strip and the flat price after it, as the Sensitivities tab does. Each month's cash flow is dated the first of the month and discounted by (1 + r)^(days / 365) to the effective date, the model's XNPV convention."
            right={<ExportButtons filename={`${stem}_PDP_PV_Sensitivity.csv`} csv={() => pdpGridCsv(v)} />}>
            <Row>
              <TextField label="Discount rates (%)" value={ratesText} onChange={commitRates} width={220} />
              <NumberField label="Oil step ($/bbl)" value={setup.oilStep} onChange={(x) => set({ oilStep: x })} step={1} min={0} decimals={2} prefix="$" width={140} />
              <NumberField label="Gas step ($/Mcf)" value={setup.gasStep} onChange={(x) => set({ gasStep: x })} step={0.05} min={0} decimals={2} prefix="$" width={140} />
              <NumberField label="Headline rate (%)" value={setup.selectedRate} onChange={(x) => set({ selectedRate: x })} step={1} min={0} max={100} decimals={1} suffix="%" width={140} />
            </Row>
            <div className="table-wrap"><table className="mini trade-grid" data-testid="pdp-grid">
              <thead><tr><th>Rate</th>{v.cases.map((c) => <th key={c.label} className="num">{c.label}</th>)}</tr></thead>
              <tbody>{v.rates.map((r, i) => (
                <tr key={r} data-pdp-rate={r}><td className="sticky c1">PV-{r}</td>
                  {v.grid[i].map((x, j) => <td key={j} className={`num${v.cases[j].base && r === setup.selectedRate ? " trade-current" : ""}`}>{k(x)}</td>)}</tr>
              ))}</tbody>
            </table></div>
          </Section>

          <Section title="Test a purchase price" note="The IRR of paying this price in the effective month for the cash flows above (base pricing), and the price as a multiple of each value.">
            <Row>
              <NumberField label="Purchase price ($)" value={setup.offerPrice ?? 0} onChange={(x) => set({ offerPrice: x > 0 ? x : null })} step={100000} min={0} decimals={0} prefix="$" width={200} />
              <span className="stat pdp-offer"><span>IRR at this price</span><b data-testid="pdp-offer-irr">{setup.offerPrice ? fmtPct(v.irrAtOffer, 1) : "-"}</b></span>
              <span className="stat pdp-offer"><span>Price / {rateLabel}</span><b>{setup.offerPrice && v.pvSelected > 0 ? fmtMultiple(setup.offerPrice / v.pvSelected) : "-"}</b></span>
              <span className="stat pdp-offer"><span>Undiscounted cash flow / price</span><b>{setup.offerPrice ? fmtMultiple(v.pv0 / setup.offerPrice) : "-"}</b></span>
            </Row>
          </Section>

          <Section title={`Annual cash flow, net to our interest (discounted at ${setup.selectedRate}%)`}
            right={<span className="export"><ExportButtons filename={`${stem}_PDP_Annual.csv`} label="annual" csv={() => pdpAnnualCsv(annual, setup.selectedRate)} /><ExportButtons filename={`${stem}_PDP_Monthly.csv`} label="monthly by well" csv={() => pdpMonthlyCsv(v)} /></span>}>
            <div className="table-wrap"><table className="mini" data-testid="pdp-annual">
              <thead><tr><th>Year</th><th className="num">Net oil (bbl)</th><th className="num">Net gas (Mcf)</th><th className="num">Net NGL (bbl)</th><th className="num">Revenue</th><th className="num">LOE</th><th className="num">Taxes</th><th className="num">Operating CF</th><th className="num">Discounted</th><th className="num">Cumulative</th></tr></thead>
              <tbody>
                {annual.map((y) => (
                  <tr key={y.year}><td>{y.year}</td><td className="num">{vol(y.m.netOil)}</td><td className="num">{vol(y.m.netGas)}</td><td className="num">{vol(y.m.netNgl)}</td>
                    <td className="num">{k(y.m.revenue)}</td><td className="num">{k(y.m.loe)}</td><td className="num">{k(y.m.taxes)}</td><td className="num">{k(y.m.operatingCf)}</td><td className="num">{k(y.discounted)}</td><td className="num">{k(y.cumulative)}</td></tr>
                ))}
                <tr className="total"><td>Total</td><td className="num">{vol(v.base.totals.netOil)}</td><td className="num">{vol(v.base.totals.netGas)}</td><td className="num">{vol(v.base.totals.netNgl)}</td>
                  <td className="num">{k(v.base.totals.revenue)}</td><td className="num">{k(v.base.totals.loe)}</td><td className="num">{k(v.base.totals.taxes)}</td><td className="num">{k(v.base.totals.operatingCf)}</td><td className="num">{k(v.pvSelected)}</td><td /></tr>
              </tbody>
            </table></div>
          </Section>
        </>
      )}
    </>
  );
}

/**
 * The package on screen: its name, Archive Package, and the archived packages
 * to open or delete. Opening replaces the wells and every PDP assumption on
 * screen with the saved ones; pricing, NGL and taxes still come from the deal.
 */
function PdpPackage({ setup, onLoad, onName }: { setup: PdpSetup; onLoad: (s: PdpSetup) => void; onName: (name: string) => void }) {
  const archive = usePdpArchive();
  const [selected, setSelected] = React.useState<string | null>(null);
  const [busy, setBusy] = React.useState<string | null>(null);
  const [notice, setNotice] = React.useState<{ text: string; ok: boolean } | null>(null);
  const name = setup.name.trim();
  const existing = archive.packages.find((p) => p.id === archiveId(name));
  const sel = archive.packages.find((p) => p.id === selected) ?? null;
  const months = (p: ArchivedPdpSummary) => p.wells.reduce((m, w) => Math.max(m, w.months), 0);

  const save = async () => {
    if (!archiveId(name)) { setNotice({ text: "Name the package first; it is archived under that name.", ok: false }); return; }
    if (!setup.wells.length) { setNotice({ text: "Load wells first; there is nothing to archive.", ok: false }); return; }
    setBusy("save");
    const err = await archive.save(name, setup);
    setBusy(null);
    setNotice(err ? { text: err, ok: false } : { text: `Archived "${name}": ${setup.wells.length} wells, every month of their volumes, and the assumptions on this tab.`, ok: true });
  };
  const open = async (p: ArchivedPdpSummary) => {
    setBusy("open");
    const r = await archive.open(p);
    setBusy(null);
    if ("error" in r) { setNotice({ text: r.error, ok: false }); return; }
    onLoad(r.setup);
    setNotice({ text: `Opened "${p.name}": ${r.setup.wells.length} wells.`, ok: true });
  };
  const remove = async (p: ArchivedPdpSummary) => {
    const err = await archive.remove(p);
    if (!err && selected === p.id) setSelected(null);
    setNotice(err ? { text: err, ok: false } : { text: `Deleted "${p.name}" from the archive.`, ok: true });
  };

  return (
    <Section title="PDP package" note="Name the package (e.g. FRIO); the wells loaded below are that package. Archive Package saves the wells with every month of their volumes and the assumptions on this tab, for everyone who can open this page. Pricing, NGL and taxes are not saved with it: they come from the deal on screen.">
      <Row>
        <TextField label="Package name" value={setup.name} onChange={onName} placeholder="e.g. FRIO" width={260} />
        {archive.available === true && (existing
          ? <ConfirmButton label="Archive Package" confirmLabel={`Replace the archived "${existing.name}"`} testId="pdp-archive" onConfirm={save} />
          : <button className="btn secondary" data-testid="pdp-archive" disabled={busy !== null} onClick={save}>{busy === "save" ? "Archiving..." : "Archive Package"}</button>)}
      </Row>
      {notice && <Banner kind={notice.ok ? "info" : "error"}><span data-testid="pdp-archive-status">{notice.text}</span></Banner>}
      {archive.available === false && <p className="muted" data-testid="pdp-archive-off">The PDP archive works on the published page, where packages are kept with the page through updates.</p>}
      {archive.listError && <Banner kind="error">{archive.listError}</Banner>}
      {archive.available === true && archive.packages.length > 0 && (
        <>
          <div className="table-wrap"><table className="mini" data-testid="pdp-archive-table">
            <thead><tr><th></th><th>Package</th><th>Archived</th><th className="num">Wells</th><th>First volumes</th><th className="num">Longest forecast (months)</th></tr></thead>
            <tbody>{archive.packages.map((p) => (
              <tr key={p.id} data-pdp-archive-row={p.id} onClick={() => setSelected(p.id)} style={{ cursor: "pointer" }}>
                <td><input type="radio" name="archived-pdp" aria-label={`Select ${p.name}`} checked={selected === p.id} onChange={() => setSelected(p.id)} /></td>
                <td>{p.name}</td>
                <td>{p.savedAt ? fmtTimestamp(new Date(p.savedAt)) : "-"}</td>
                <td className="num">{p.wells.length}</td>
                <td>{p.wells.length ? fmtMonth(p.wells.reduce((a, w) => (w.start < a ? w.start : a), p.wells[0].start)) : "-"}</td>
                <td className="num">{months(p)}</td>
              </tr>))}
            </tbody>
          </table></div>
          <Row>
            {sel
              ? <ConfirmButton key={`open-${sel.id}`} label={busy === "open" ? "Opening..." : "Open Package"} className="btn primary" confirmLabel={`Open "${sel.name}" (replaces the wells and assumptions on this tab)`} testId="pdp-open" onConfirm={() => open(sel)} />
              : <button className="btn primary" data-testid="pdp-open" disabled>Open Package</button>}
            {sel && <ConfirmButton key={`del-${sel.id}`} label="Delete" confirmLabel={`Delete "${sel.name}" from the archive`} testId="pdp-delete" onConfirm={() => remove(sel)} />}
          </Row>
        </>
      )}
    </Section>
  );
}
