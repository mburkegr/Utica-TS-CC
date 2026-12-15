import React from "react";
import { useApp } from "../state/context";
import { NumberField, TextField, MonthField, Toggle, Select, Section, Row, Banner, ConfirmButton } from "../components/fields";
import { ExportButtons } from "../components/ExportButtons";
import { PDP_NGL_DEAL_DEFAULT, type PdpSetup, type PdpFeeProfile } from "../state/types";
import { parsePdpVolumes, type PdpUploadResult } from "../adapters/pdpUpload";
import { valuePdp, pdpAnnual, pdpEffectiveDate, pdpNglProfileId, pdpWellsMissingNgl, uploadFeeProfiles, uploadNglProfiles, wellsFromUpload, pdpGridCsv, pdpMonthlyCsv, pdpAnnualCsv, pdpWellsCsv } from "../adapters/pdp";
import { fmtNumber, fmtPct, fmtThousands, fmtMonth, fmtMultiple, fmtTimestamp } from "../format/format";
import { safeFileStem } from "../format/csv";
import { monthToIso } from "../../engine/index";
import { usePdpArchive } from "../state/pdpArchiveContext";
import { archiveId } from "../adapters/archive";
import type { ArchivedPdpSummary } from "../adapters/pdpArchive";

const EXAMPLE = "Well,Month,Oil,Gas,WI,NRI\nSmith 1H,2027-01-01,4200,61000,0.5,0.4\nSmith 1H,2027-02-01,3900,57500,,\nJones 2H,2027-01-01,2800,48000,,";
const k = (x: number) => fmtThousands(x, 0);
const vol = (x: number) => fmtNumber(x, 0);
/** An interest as the file gave it: a percent to 4 decimals (0.01469757 -> 1.4698%). */
const pct = (x: number) => `${fmtNumber(x * 100, 4)}%`;

/**
 * PDP valuation: producing wells from uploaded monthly gross volumes, valued
 * with the deal's pricing and taxes, one of its NGL profiles, and the cost
 * assumptions here.
 */
export function Pdp() {
  const { state, dispatch, data } = useApp();
  const setup = state.ui.pdp;
  const deal = state.inputs.deal;
  const set = (patch: Partial<PdpSetup>) => dispatch({ type: "SET_PDP", patch });
  const nglProfiles = deal.nglProfiles ?? [];
  const nglProfileId = pdpNglProfileId(setup, deal);
  const nglProfileMissing = (setup.nglProfileId ?? null) !== null && nglProfileId === null;
  const wellsMissingNgl = pdpWellsMissingNgl(setup, deal);
  const feeProfiles = setup.feeProfiles ?? [];
  const packageNglName = nglProfiles.find((p) => p.id === nglProfileId)?.name ?? "Default";
  const feeOptions = [{ value: "", label: "Default" }, ...feeProfiles.map((p) => ({ value: p.id, label: p.name }))];
  const wellNglOptions = [{ value: "", label: `Package (${packageNglName})` }, { value: PDP_NGL_DEAL_DEFAULT, label: "Default" }, ...nglProfiles.map((p) => ({ value: p.id, label: p.name }))];
  const [picked, setPicked] = React.useState<Set<string>>(() => new Set());
  const [bulkFee, setBulkFee] = React.useState("keep");
  const [bulkNgl, setBulkNgl] = React.useState("keep");
  const pickedWells = setup.wells.filter((w) => picked.has(w.id));
  const togglePick = (id: string) => setPicked((cur) => { const next = new Set(cur); next.has(id) ? next.delete(id) : next.add(id); return next; });
  const applyBulk = () => {
    if (!pickedWells.length || (bulkFee === "keep" && bulkNgl === "keep")) return;
    set({ wells: setup.wells.map((w) => (picked.has(w.id) ? { ...w, ...(bulkFee === "keep" ? {} : { feeProfileId: bulkFee || null }), ...(bulkNgl === "keep" ? {} : { nglProfileId: bulkNgl || null }) } : w)) });
    setPicked(new Set());
  };
  const setWell = (id: string, patch: { feeProfileId?: string | null; nglProfileId?: string | null }) => set({ wells: setup.wells.map((w) => (w.id === id ? { ...w, ...patch } : w)) });
  const addFeeProfile = () => {
    const n = feeProfiles.length + 1;
    let id = `fee-${Date.now().toString(36)}-${n}`;
    while (feeProfiles.some((p) => p.id === id) || setup.wells.some((w) => w.feeProfileId === id)) id += "x";
    const fp: PdpFeeProfile = { id, name: `Fee profile ${n}`, oilDiff: setup.oilDiff, gasDiff: setup.gasDiff, nglYield: setup.nglYield, oilOpexBbl: setup.oilOpexBbl, gasOpexMcf: setup.gasOpexMcf,
      nglOpex: setup.nglOpex, upstreamGpFee: setup.upstreamGpFee ?? 0, gasTransportFee: setup.gasTransportFee ?? 0, fixedLoe: setup.fixedLoe };
    set({ feeProfiles: [...feeProfiles, fp] });
  };
  const setFee = (id: string, patch: Partial<PdpFeeProfile>) => set({ feeProfiles: feeProfiles.map((p) => (p.id === id ? { ...p, ...patch } : p)) });
  const removeFee = (id: string) => set({ feeProfiles: feeProfiles.filter((p) => p.id !== id), wells: setup.wells.map((w) => (w.feeProfileId === id ? { ...w, feeProfileId: null } : w)) });
  const stem = safeFileStem(setup.name.trim() || state.ui.opportunityName);

  const [paste, setPaste] = React.useState("");
  const [parsed, setParsed] = React.useState<(PdpUploadResult & { source: string }) | null>(null);
  const read = (text: string, source: string) => setParsed({ ...parsePdpVolumes(text), source });
  const onFile = (f: File | undefined) => { if (f) f.text().then((t) => read(t, f.name)); };
  const load = (mode: "replace" | "add") => {
    if (!parsed || parsed.errors.length || !parsed.wells.length) return;
    const keep = mode === "add" ? setup.wells : [];
    const fees = uploadFeeProfiles(parsed.wells, { ...setup, wells: keep });
    set({ wells: [...keep, ...wellsFromUpload(parsed.wells, keep, fees.idOf, uploadNglProfiles(parsed.wells, deal).idOf)], feeProfiles: fees.feeProfiles });
    setParsed(null); setPaste("");
  };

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
        note="Upload a CSV, or copy the rows from Excel and paste them below. One row per well per month, with a header row: Well, Month, Oil (bbl), Gas (Mcf), WI and NRI (an ARIES export with Well, Prod_Mth, Gross_Oil_Bbls, Gross_Gas_Mcf, GR_TOTAL_WI and GR_TOTAL_NRI reads as is). Volumes are gross 8/8ths; gas is raw wellhead gas, as in the type-curve library. Wells are listed by well name and run from first production through the last month of the forecast, with no 360-month cutoff. Each well's WI and NRI are the file's: there are no default interests, and a well without them is refused by name. To change an interest, change the file and load it again. An optional Fee profile column puts each well on a fee profile by name (blank or Default for the Default costs; one row per well is enough). A name the package doesn't have yet is added as a new fee profile, a copy of the Default costs, for you to fill in under Cost assumptions. An optional NGL Profile column does the same for NGL profiles: one of the deal's by name (built on Pricing & NGL), Default for the deal's Default, blank or Package for the package's. A name the deal doesn't have is not created: those wells use the package's NGL profile until you add it on Pricing & NGL and read the file again.">
        <Row>
          <label className="btn secondary file-pick">Choose CSV file<input type="file" accept=".csv,.txt,.tsv,text/csv,text/plain" data-testid="pdp-file" onChange={(e) => { onFile(e.target.files?.[0]); e.target.value = ""; }} /></label>
        </Row>
        <textarea className="pdp-paste" data-testid="pdp-paste" rows={5} value={paste} placeholder={EXAMPLE} onChange={(e) => setPaste(e.target.value)} spellCheck={false} />
        <Row><button className="btn secondary" data-testid="pdp-read-paste" disabled={!paste.trim()} onClick={() => read(paste, "pasted rows")}>Read pasted rows</button></Row>
        {parsed && (parsed.errors.length
          ? <Banner kind="error"><b>Couldn't read {parsed.source}.</b><ul className="pdp-msgs" data-testid="pdp-errors">{parsed.errors.map((e, i) => <li key={i}>{e}</li>)}</ul></Banner>
          : <Banner kind="info">
              <span data-testid="pdp-parsed">Read {parsed.source}: {parsed.wells.length} well{parsed.wells.length === 1 ? "" : "s"}, {parsed.rows.toLocaleString()} monthly rows.</span>
              {(() => { const f = uploadFeeProfiles(parsed.wells, setup).summary; return f.length > 0 && <span data-testid="pdp-parsed-fees">Fee profiles: {f.map((x) => `${x.name} (${x.wells} well${x.wells === 1 ? "" : "s"}${x.isNew ? ", new: a copy of Default to fill in" : ""})`).join("; ")}; any other well on Default.</span>; })()}
              {(() => { const g = uploadNglProfiles(parsed.wells, deal).summary; const miss = g.filter((x) => !x.found); return g.length > 0 && <span data-testid="pdp-parsed-ngl">NGL profiles: {g.filter((x) => x.found).map((x) => `${x.name} (${x.wells} well${x.wells === 1 ? "" : "s"})`).join("; ") || "none in this deal"}{miss.length > 0 && `. Not in this deal, so on the package's NGL profile: ${miss.map((x) => `${x.name} (${x.wells} well${x.wells === 1 ? "" : "s"})`).join("; ")}; add ${miss.length === 1 ? "it" : "them"} on Pricing & NGL and read the file again`}; any other well on the package's.</span>; })()}
              {parsed.warnings.length > 0 && <ul className="pdp-msgs">{parsed.warnings.slice(0, 8).map((w, i) => <li key={i}>{w}</li>)}</ul>}
              <span className="row">
                <button className="btn primary" data-testid="pdp-replace" onClick={() => load("replace")}>{setup.wells.length ? "Replace the wells" : "Load these wells"}</button>
                {setup.wells.length > 0 && <button className="btn secondary" data-testid="pdp-add" onClick={() => load("add")}>Add to the {setup.wells.length} loaded</button>}
                <button className="link" onClick={() => setParsed(null)}>Cancel</button>
              </span>
            </Banner>)}
        {setup.wells.length > 0 && (
          <>
            <Row>
              <Select label="Set fee profile" value={bulkFee} options={[{ value: "keep", label: "Keep each well's" }, ...feeOptions]} onChange={setBulkFee} width={200} />
              <Select label="Set NGL profile" value={bulkNgl} options={[{ value: "keep", label: "Keep each well's" }, ...wellNglOptions]} onChange={setBulkNgl} width={200} />
              <button className="btn secondary" data-testid="pdp-bulk-apply" disabled={!pickedWells.length || (bulkFee === "keep" && bulkNgl === "keep")} onClick={applyBulk}>
                {pickedWells.length ? `Apply to ${pickedWells.length} selected well${pickedWells.length === 1 ? "" : "s"}` : "Select wells below to apply"}</button>
            </Row>
            {wellsMissingNgl.length > 0 && <Banner kind="warn"><span data-testid="pdp-well-ngl-missing">{wellsMissingNgl.map((w) => w.name).join(", ")}: the NGL profile saved for {wellsMissingNgl.length === 1 ? "this well" : "these wells"} is not in this deal, so {wellsMissingNgl.length === 1 ? "it uses" : "they use"} the package's NGL profile.</span></Banner>}
            <div className="table-wrap"><table className="mini" data-testid="pdp-wells">
              <thead><tr><th><input type="checkbox" aria-label="Select all wells" data-testid="pdp-pick-all" checked={pickedWells.length === setup.wells.length} onChange={(e) => setPicked(e.target.checked ? new Set(setup.wells.map((w) => w.id)) : new Set())} /></th>
                <th>Well</th><th className="num">WI</th><th className="num">NRI</th><th>Fee profile</th><th>NGL profile</th><th>Volumes from</th><th className="num">Months</th><th className="num">Gross oil (bbl)</th><th className="num">Gross gas (Mcf)</th>
                <th className="num">Net BOE to limit</th><th>Economic limit</th><th className="num">{rateLabel}</th><th /></tr></thead>
              <tbody>
                {setup.wells.map((w, i) => {
                  const r = v?.base.wells[i];
                  return (
                    <tr key={w.id} data-pdp-well={w.name}>
                      <td><input type="checkbox" aria-label={`Select ${w.name}`} data-pdp-pick={w.name} checked={picked.has(w.id)} onChange={() => togglePick(w.id)} /></td>
                      <td>{w.name}</td>
                      <td className="num" data-pdp-wi>{pct(w.wi)}</td>
                      <td className="num" data-pdp-nri>{pct(w.nri)}</td>
                      <td><select data-pdp-fee={w.name} value={w.feeProfileId && feeProfiles.some((p) => p.id === w.feeProfileId) ? w.feeProfileId : ""} onChange={(e) => setWell(w.id, { feeProfileId: e.target.value || null })}>{feeOptions.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}</select></td>
                      <td><select data-pdp-ngl={w.name} value={w.nglProfileId && wellNglOptions.some((o) => o.value === w.nglProfileId) ? w.nglProfileId : ""} onChange={(e) => setWell(w.id, { nglProfileId: e.target.value || null })}>{wellNglOptions.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}</select></td>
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
              {v && <ExportButtons filename={`${stem}_PDP_Wells.csv`} label="wells" csv={() => pdpWellsCsv(v, setup.selectedRate, setup, deal)} />}
              <ConfirmButton label="Remove all wells" confirmLabel={`Remove all ${setup.wells.length}`} onConfirm={() => set({ wells: [] })} testId="pdp-clear" />
            </Row>
          </>
        )}
      </Section>

      <Section title="Cost assumptions"
        note={`The fields here are the package's Default fee profile and NGL profile, used by every well not put on another. Add fee profiles below for wells with different diffs, NGL yield, LOE or fees, and choose each well's fee and NGL profile in the wells table. Prices, severance and ad valorem come from the Pricing & NGL and Costs & Taxes tabs, so PDP and development use one deck. The NGL profile is chosen here from the deal's profiles (Pricing & NGL tab), with the deal's ethane recover/reject switch: its component recoveries set the residue gas shrink and the recovered (sales) NGL barrels, which carry the NGL revenue at the recovered components' price, NGL T&F, and the NGL in every BOE figure on this tab. PDP always uses split fees, whatever gas cost method the deal uses: upstream G&P and gas LOE on wellhead gas, gas transport on residue gas, NGL T&F on recovered NGL barrels, the gas diff on price only. Revenue and taxes are at each well's NRI; costs are at its WI; fixed LOE per gross well per month. No capex.`}>
        <Row>
          <Toggle label="Value as of the deal's effective date" checked={setup.effectiveDate === null} onChange={(on) => set({ effectiveDate: on ? null : deal.effectiveDate })} />
          <MonthField label="Effective date" value={pdpEffectiveDate(setup, deal)} disabled={setup.effectiveDate === null} onChange={(iso) => set({ effectiveDate: iso })} help="Volumes before this month are history and not valued; cash flows are discounted to it." />
          <Toggle label="Economic limit" checked={setup.applyEconomicLimit} onChange={(x) => set({ applyEconomicLimit: x })} help="On: each well stops at its first month of negative net operating cash flow, as in the development model." />
        </Row>
        <Row>
          <NumberField label="Oil differential ($/bbl)" value={setup.oilDiff} onChange={(x) => set({ oilDiff: x })} step={0.25} decimals={2} prefix="$" />
          <NumberField label="Gas diff to HH ($/Mcf)" value={setup.gasDiff} onChange={(x) => set({ gasDiff: x })} step={0.05} decimals={2} prefix="$" />
          <NumberField label="NGL yield (GPM, raw gas)" value={setup.nglYield} onChange={(x) => set({ nglYield: x })} step={0.1} min={0} decimals={2} />
          <Select label="NGL profile" value={nglProfileId ?? ""} options={[{ value: "", label: "Default" }, ...nglProfiles.map((p) => ({ value: p.id, label: p.name }))]} onChange={(id) => set({ nglProfileId: id || null })} width={200} />
        </Row>
        {nglProfileMissing && <Banner kind="warn"><span data-testid="pdp-ngl-missing">The NGL profile this package was saved with is not in this deal, so it is valued on the Default profile. Choose a profile above to replace it.</span></Banner>}
        <Row>
          <NumberField label="Oil opex ($/bbl)" value={setup.oilOpexBbl} onChange={(x) => set({ oilOpexBbl: x })} step={0.05} min={0} decimals={2} prefix="$" />
          <NumberField label="Upstream G&P ($/WI wellhead Mcf)" value={setup.upstreamGpFee ?? 0} onChange={(x) => set({ upstreamGpFee: x })} step={0.05} min={0} decimals={2} prefix="$" />
          <NumberField label="Gas opex ($/WI wellhead Mcf)" value={setup.gasOpexMcf} onChange={(x) => set({ gasOpexMcf: x })} step={0.01} min={0} decimals={2} prefix="$" />
          <NumberField label="Gas transport ($/WI residue Mcf)" value={setup.gasTransportFee ?? 0} onChange={(x) => set({ gasTransportFee: x })} step={0.05} min={0} decimals={2} prefix="$" />
          <NumberField label="NGL T&F ($/WI recovered bbl)" value={setup.nglOpex} onChange={(x) => set({ nglOpex: x })} step={0.25} min={0} decimals={2} prefix="$" />
          <NumberField label="Fixed LOE ($/well/mo)" value={setup.fixedLoe} onChange={(x) => set({ fixedLoe: x })} step={50} min={0} decimals={0} prefix="$" />
        </Row>
        <p className="muted" data-testid="pdp-pricing-source">
          Pricing: {deal.pricingMode === "file" ? `price deck, flat $${deal.oilPrice.toFixed(2)} oil / $${deal.gasPrice.toFixed(2)} gas from ${fmtMonth(deal.oilFlatStartDate ?? "")} (oil) and ${fmtMonth(deal.gasFlatStartDate ?? "")} (gas)` : `flat $${deal.oilPrice.toFixed(2)} oil / $${deal.gasPrice.toFixed(2)} gas`}.
          {" "}Severance: {deal.useSevTaxPct ? `${deal.oilSevTax}% oil, ${deal.gasSevTax}% gas revenue` : `$${deal.oilSevTax}/bbl oil, $${deal.gasSevTax}/wellhead Mcf gas`}; ad valorem {fmtPct(deal.adValTax, 2)}.
        </p>
        {v && <p className="muted" data-testid="pdp-ngl-basis">
          NGL: {v.base.ngl.profileName} profile, ethane {v.base.ngl.recoveryCase === "recover" ? "recovered" : "rejected"} (deal setting). At {fmtNumber(setup.nglYield, 2)} GPM: {fmtNumber(v.base.ngl.recoveredGpm, 2)} GPM recovered, residue gas shrink {fmtPct(v.base.ngl.shrink, 2)}. NGL volumes are the recovered (sales) barrels, priced at {fmtPct(v.base.ngl.salesPctOfWti, 1)} of WTI per barrel.
        </p>}
        <h4 className="subhead">Fee profiles for individual wells</h4>
        {feeProfiles.length > 0 && <div className="table-wrap"><table className="mini pdp-fee-table" data-testid="pdp-fee-profiles">
          <thead><tr><th>Name</th><th>Oil diff<br />$/bbl</th><th>Gas diff to HH<br />$/Mcf</th><th>NGL yield<br />GPM</th><th>Oil opex<br />$/bbl</th>
            <th>G&amp;P<br />$/wellhead Mcf</th><th>Gas opex<br />$/wellhead Mcf</th><th>Transport<br />$/residue Mcf</th><th>NGL T&amp;F<br />$/recov. bbl</th><th>Fixed LOE<br />$/well/mo</th><th className="num">Wells</th><th /></tr></thead>
          <tbody>
            {feeProfiles.map((p) => (
              <tr key={p.id} data-pdp-fee-profile={p.name}>
                <td><TextField value={p.name} onChange={(name) => setFee(p.id, { name })} width={130} /></td>
                <td><NumberField value={p.oilDiff} onChange={(x) => setFee(p.id, { oilDiff: x })} step={0.25} decimals={2} prefix="$" width={96} /></td>
                <td><NumberField value={p.gasDiff} onChange={(x) => setFee(p.id, { gasDiff: x })} step={0.05} decimals={2} prefix="$" width={96} /></td>
                <td><NumberField value={p.nglYield} onChange={(x) => setFee(p.id, { nglYield: x })} step={0.1} min={0} decimals={2} width={64} /></td>
                <td><NumberField value={p.oilOpexBbl} onChange={(x) => setFee(p.id, { oilOpexBbl: x })} step={0.05} min={0} decimals={2} prefix="$" width={78} /></td>
                <td><NumberField value={p.upstreamGpFee} onChange={(x) => setFee(p.id, { upstreamGpFee: x })} step={0.05} min={0} decimals={2} prefix="$" width={78} /></td>
                <td><NumberField value={p.gasOpexMcf} onChange={(x) => setFee(p.id, { gasOpexMcf: x })} step={0.01} min={0} decimals={2} prefix="$" width={78} /></td>
                <td><NumberField value={p.gasTransportFee} onChange={(x) => setFee(p.id, { gasTransportFee: x })} step={0.05} min={0} decimals={2} prefix="$" width={78} /></td>
                <td><NumberField value={p.nglOpex} onChange={(x) => setFee(p.id, { nglOpex: x })} step={0.25} min={0} decimals={2} prefix="$" width={78} /></td>
                <td><NumberField value={p.fixedLoe} onChange={(x) => setFee(p.id, { fixedLoe: x })} step={50} min={0} decimals={0} prefix="$" width={86} /></td>
                <td className="num">{setup.wells.filter((w) => w.feeProfileId === p.id).length}</td>
                <td><button className="link" onClick={() => removeFee(p.id)}>Remove</button></td>
              </tr>
            ))}
          </tbody>
        </table></div>}
        <Row><button className="btn secondary" data-testid="pdp-add-fee-profile" onClick={addFeeProfile}>Add fee profile</button>
          <span className="muted">{feeProfiles.length ? "Removing a profile puts its wells back on Default." : "Every well uses the Default costs above. A new profile starts as a copy of them."}</span></Row>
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
 * screen with the saved ones; pricing, taxes and the NGL profiles still come from the deal.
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
    <Section title="PDP package" note="Name the package (e.g. FRIO); the wells loaded below are that package. Archive Package saves the wells with every month of their volumes and the assumptions on this tab, for everyone who can open this page. Pricing, taxes and the NGL profiles themselves are not saved with it: they come from the deal on screen. The package keeps which NGL profile it uses.">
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
