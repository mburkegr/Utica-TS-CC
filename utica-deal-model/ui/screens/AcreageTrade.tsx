import React from "react";
import { useApp } from "../state/context";
import { Section, Row, NumberField, Banner, ConfirmButton } from "../components/fields";
import { ExportButtons } from "../components/ExportButtons";
import type { TradeSetup, TradeBasis, TradeValueMode, TradeOurRow, TradeValuation, AppState } from "../state/types";
import type { FullCycleSummary } from "../../engine/index";
import { valuePackages, tradeSignature, tradeRows, ratioGrid, fullTradeGrid, tradeSummary, type SummaryLine, basisLabel, basisAcres, fmtRatio, ratio2, signedMoney, bootPhrase, nextId, nextPackageName, movePackage, OUR_PACKAGE_ID, OUR_PACKAGE_NAME, packageName, rowPct, modeledPct, effectivePct } from "../adapters/acreageTrade";
import { slotLabel } from "../format/slotName";
import { fmtNumber, fmtPct, fmtMultiple, fmtThousands } from "../format/format";
import { tradeCsv, safeFileStem } from "../format/csv";
import { inputSignature } from "../state/signature";

/**
 * Acreage trade: group the slots being analyzed (the other company's acreage)
 * into packages, enter the acreage we would trade and what it is worth per
 * acre, and read the trade ratio, the balancing figures and each package's
 * returns. Packages are valued by engine runs (Value packages); everything else
 * updates as you type.
 */
export function AcreageTrade() {
  const { state, dispatch, data, busy, setBusy, runModel } = useApp();
  const t = state.ui.trade;
  const set = (patch: Partial<TradeSetup>) => dispatch({ type: "SET_TRADE", patch });
  const valuation = state.results.trade ?? null;
  const sig = tradeSignature(state.inputs, state.ui);
  const stale = valuation !== null && valuation.signature !== sig;
  const [error, setError] = React.useState<string | null>(null);
  const per = basisLabel(t.basis, t.refNri).split(" (")[0].replace("acres", "acre");
  const tr = tradeRows(t, valuation, state.inputs.slots);
  const { ours, oursBid, oursTarget, modeled, rows, total } = tr;
  const stem = safeFileStem(state.ui.opportunityName);
  const inTrade = (id: string | undefined) => !!id && (id === OUR_PACKAGE_ID || t.packages.some((p) => p.id === id));
  const assigned = state.inputs.slots.filter((s) => inTrade(s.tradePackageId));
  const ourSlots = assigned.filter((s) => s.tradePackageId === OUR_PACKAGE_ID && state.ui.includeSlot[s.slotId] !== false);
  const tgtLabel = `${fmtPct(valuation?.targetIrr ?? t.targetIrr, 0)} IRR`;
  const effectiveBid = (bid: number) => (state.inputs.deal.useBidOverride ? state.inputs.deal.bidOverride : bid);
  // Slot returns come from the model run (one standalone run per slot). Editing a bid here changes the inputs,
  // so the returns shown are the last run's until the model runs again.
  const fullCycle = state.results.fullCycle;
  const modelCurrent = state.results.signature !== null && state.results.signature === inputSignature(state.inputs, state.ui.includeSlot);
  const modelRunning = busy === "base";
  // "Value packages" with an out-of-date model run first re-runs the model, then values the packages once it lands.
  const [valueAfterRun, setValueAfterRun] = React.useState(false);

  const runValuation = () => {
    if (busy) return;
    setError(null);
    setBusy("Valuing packages");
    setTimeout(() => {
      try {
        const v = valuePackages(state.inputs, state.ui, data);
        if ("error" in v) setError(v.error); else dispatch({ type: "SET_TRADE_RESULT", result: v });
      } catch (e) { setError(e instanceof Error ? e.message : String(e)); }
      finally { setBusy(null); }
    }, 10);
  };

  React.useEffect(() => {
    if (valueAfterRun && modelCurrent && busy === null) { setValueAfterRun(false); runValuation(); }
    else if (valueAfterRun && busy === null && state.results.error) setValueAfterRun(false);
  });
  const valueAll = () => {
    if (busy) return;
    if (modelCurrent) runValuation();
    else { setValueAfterRun(true); runModel({ stay: true }); }
  };

  const setOur = (id: string, patch: Partial<TradeOurRow>) => set({ ours: t.ours.map((r) => (r.id === id ? { ...r, ...patch } : r)) });

  return (
    <div data-testid="acreage-trade">
      <div className="ngl-toolbar">
        <div className="ethane-switch">
          <span className="switch-label">Acre basis</span>
          <div className="segmented" role="group" aria-label="Acre basis">
            {(["net", "nri"] as TradeBasis[]).map((b) => (
              <button key={b} type="button" className={`seg${t.basis === b ? " active" : ""}`} aria-pressed={t.basis === b} data-testid={`trade-basis-${b}`} onClick={() => set({ basis: b })}>{b === "net" ? "Net acres" : "NRI acres"}</button>
            ))}
          </div>
        </div>
        {t.basis === "nri" && <NumberField label="Normalize to NRI" value={round(t.refNri * 100, 4)} onChange={(v) => set({ refNri: v / 100 })} min={1} max={100} step={0.5} suffix="%" width={130} help="NRI acres = net acres x NRI / this NRI. At this NRI an acre counts the same on either basis." />}
        <NumberField label="Target IRR" value={round(t.targetIrr * 100, 4)} onChange={(v) => set({ targetIrr: v / 100 })} min={0} max={500} step={1} suffix="%" width={110} help="The 'at target IRR' value is the flat $/net acre bid at which each package earns this IRR." />
        <span className="grow" />
        <span className="status">{modelRunning ? "Running model..." : busy === "Valuing packages" ? "Valuing..." : valuation ? (stale ? <span className="warn-text">Inputs changed since packages were valued</span> : `Valued ${new Date(valuation.ranAt).toLocaleTimeString()}`) : "Not valued yet"}</span>
        <button className="btn primary" data-testid="trade-value" onClick={valueAll} disabled={busy !== null || assigned.length === 0} title={modelCurrent ? undefined : "Re-runs the model for the slot returns, then values the packages"}>Value packages</button>
      </div>
      {error && <Banner kind="error">{error}</Banner>}

      <Section title="Trade packages" note={`Put each slot you are analyzing into a package; a package is valued as its own deal, like the standalone slot runs. Choose "${OUR_PACKAGE_NAME}" for slots that are ours: they are valued the same way and counted on our side. Slots left out of every package, and slots not included in the model, are not part of the trade. The numbers are the fill order: in the trade summary our value buys package 1 until it is used up, then 2, and so on; the arrows change it.`}
        right={<button className="btn secondary" data-testid="trade-add-package" onClick={() => set({ packages: [...t.packages, { id: nextId("pkg", t.packages), name: nextPackageName(t.packages) }] })}>Add package</button>}>
        <Row>
          {t.packages.map((p, i) => (
            <span key={p.id} className="trade-pkg" data-package={p.id}>
              {t.packages.length > 1 && <span className="trade-pkg-order" title="Fill order: our value buys this package after the ones before it" data-testid={`trade-order-${p.id}`}>{i + 1}</span>}
              <input className="trade-pkg-name" aria-label="Package name" value={p.name} onChange={(e) => set({ packages: t.packages.map((x) => (x.id === p.id ? { ...x, name: e.target.value } : x)) })} />
              <span className="muted">{assigned.filter((s) => s.tradePackageId === p.id).length} slots</span>
              {t.packages.length > 1 && <>
                <button type="button" className="link trade-pkg-move" aria-label={`Fill ${p.name} earlier`} title="Fill earlier" disabled={i === 0} data-testid={`trade-earlier-${p.id}`} onClick={() => set({ packages: movePackage(t.packages, i, -1) })}>&larr;</button>
                <button type="button" className="link trade-pkg-move" aria-label={`Fill ${p.name} later`} title="Fill later" disabled={i === t.packages.length - 1} data-testid={`trade-later-${p.id}`} onClick={() => set({ packages: movePackage(t.packages, i, 1) })}>&rarr;</button>
              </>}
              {t.packages.length > 1 && <ConfirmButton label="Remove" confirmLabel="Remove package" className="link" onConfirm={() => dispatch({ type: "REMOVE_TRADE_PACKAGE", id: p.id })} testId={`trade-remove-${p.id}`} />}
            </span>
          ))}
          {assigned.some((s) => s.tradePackageId === OUR_PACKAGE_ID) && <span className="trade-pkg trade-pkg-ours" data-package={OUR_PACKAGE_ID}><b>{OUR_PACKAGE_NAME}</b><span className="muted">{assigned.filter((s) => s.tradePackageId === OUR_PACKAGE_ID).length} slots, valued under Our acreage offered</span></span>}
        </Row>
        <div className="table-wrap"><table className="mini trade-slots" data-testid="trade-slots">
          <thead><tr><th>Slot</th><th>Unit</th><th>Type curve</th><th className="num">Net acres</th><th className="num">NRI</th>{t.basis === "nri" && <th className="num">NRI acres</th>}<th className="num">Bid ($/net acre)</th><th className="num split">Full-cycle IRR</th><th className="num">MOIC</th><th className="num">Net cash flow</th><th className="num">Payback</th><th>Package</th></tr></thead>
          <tbody>
            {state.inputs.slots.map((s) => {
              const excluded = state.ui.includeSlot[s.slotId] === false;
              return (
                <tr key={s.slotId} className={excluded ? "excluded" : undefined}>
                  <td>{s.slotId}</td><td>{slotLabel(s)}{excluded ? <span className="muted"> (not included)</span> : null}</td><td>{s.tcName || "-"}</td>
                  <td className="num">{fmtNumber(s.netAcres, 2)}</td><td className="num">{fmtPct(s.netRevenueInterest, 2)}</td>
                  {t.basis === "nri" && <td className="num">{fmtNumber(basisAcres(s.netAcres, s.netRevenueInterest, t.basis, t.refNri), 2)}</td>}
                  <td className="num" data-trade-bid={s.slotId}>{state.inputs.deal.useBidOverride
                    ? <span title="The deal's bid override applies to every slot; turn it off on Development to bid by slot">{fmtNumber(effectiveBid(s.bidPerAcre), 0, "$")}</span>
                    : <NumberField value={s.bidPerAcre} onChange={(v) => dispatch({ type: "SET_SLOT", slotId: s.slotId, patch: { bidPerAcre: v } })} min={1} step={250} decimals={0} prefix="$" width={120} />}</td>
                  <SlotReturns f={excluded ? undefined : fullCycle?.[s.slotId]} current={modelCurrent} slotId={s.slotId} />
                  <td><select aria-label={`Package for slot ${s.slotId}`} data-trade-slot={s.slotId} value={inTrade(s.tradePackageId) ? s.tradePackageId : ""}
                    onChange={(e) => dispatch({ type: "SET_SLOT", slotId: s.slotId, patch: { tradePackageId: e.target.value || undefined } })}>
                    <option value="">Not in the trade</option>
                    {t.packages.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
                    <option value={OUR_PACKAGE_ID}>{OUR_PACKAGE_NAME}</option>
                  </select></td>
                </tr>
              );
            })}
          </tbody>
        </table></div>
        {state.inputs.deal.useBidOverride && <p className="note">The deal's bid override ({fmtNumber(state.inputs.deal.bidOverride, 0, "$")}/acre) applies to every slot, so the "at bid" values use it. Turn it off on Development to edit bids by slot here.</p>}
        <p className="note" data-testid="trade-slot-returns-note">
          Bids edit the slot's $/acre bid, the same input as on Development. Returns are each slot's individual full-cycle returns (as in Full-cycle returns by slot on Results){" "}
          {modelRunning ? "and are being recalculated." : modelCurrent ? "from the current run." : fullCycle ? <><span className="warn-text">from the last run; inputs have changed since.</span> </> : "once the model has run. "}
          {!modelCurrent && !modelRunning && <button type="button" className="link" data-testid="trade-run-model" disabled={busy !== null} onClick={() => runModel({ stay: true })}>Recalculate slot returns</button>}
        </p>
      </Section>

      <Section title="Our acreage offered" note={`What we would trade and what it is worth, in $ per ${per}. Type acreage in below with a $/acre, or put our own slots in the "${OUR_PACKAGE_NAME}" package on the table above to value them with the model at bid and at the target IRR; both count. Typed acreage keeps its $/acre under either valuation. % to trade is the share of each row we would put in the trade (the workbook's "% of acreage traded", row by row); the ratios and balancing use the acreage traded, at its blended $/acre.`}
        right={<button className="btn secondary" data-testid="trade-add-ours" onClick={() => set({ ours: [...t.ours, { id: nextId("our", t.ours), name: `Our acreage ${t.ours.length + 1}`, netAcres: 0, nri: t.refNri, pricePerAcre: t.ours[t.ours.length - 1]?.pricePerAcre ?? 12000, pctTraded: 1 }] })}>Add acreage</button>}>
        <div className="table-wrap"><table className="mini trade-ours" data-testid="trade-ours">
          <thead><tr><th>Asset</th><th className="num">Net acres</th><th className="num">NRI</th>{t.basis === "nri" && <th className="num">NRI acres</th>}<th className="num">$ / {per}</th><th className="num">Value</th><th className="num">% to trade</th><th></th></tr></thead>
          <tbody>
            {t.ours.map((r) => {
              const a = basisAcres(r.netAcres, r.nri, t.basis, t.refNri);
              return (
                <tr key={r.id} data-our={r.id}>
                  <td><input type="text" className="trade-text" aria-label="Asset name" value={r.name} onChange={(e) => setOur(r.id, { name: e.target.value })} /></td>
                  <td className="num"><NumberField value={r.netAcres} onChange={(v) => setOur(r.id, { netAcres: v })} min={0} step={1} width={110} /></td>
                  <td className="num"><NumberField value={round(r.nri * 100, 4)} onChange={(v) => setOur(r.id, { nri: v / 100 })} min={0} max={100} step={0.5} suffix="%" width={100} /></td>
                  {t.basis === "nri" && <td className="num">{fmtNumber(a, 2)}</td>}
                  <td className="num"><NumberField value={r.pricePerAcre} onChange={(v) => setOur(r.id, { pricePerAcre: v })} min={0} step={100} prefix="$" width={130} /></td>
                  <td className="num">{fmtNumber(a * r.pricePerAcre, 0, "$")}</td>
                  <td className="num" data-our-pct={r.id}><NumberField value={round(rowPct(r, t.pctTraded) * 100, 4)} onChange={(v) => setOur(r.id, { pctTraded: v / 100 })} min={0} max={100} step={5} suffix="%" width={100} /></td>
                  <td>{t.ours.length > 1 && <button className="link" onClick={() => set({ ours: t.ours.filter((x) => x.id !== r.id) })} aria-label={`Remove ${r.name}`}>Remove</button>}</td>
                </tr>
              );
            })}
            {ourSlots.length > 0 && (modeled && !stale ? <>
              <tr className="trade-modeled" data-our="modeled-bid"><td>{OUR_PACKAGE_NAME} (modeled, {modeled.slotIds.length} slot{modeled.slotIds.length === 1 ? "" : "s"}) at bid</td>
                <td className="num">{fmtNumber(modeled.netAcres, 2)}</td><td className="num">{fmtPct(modeled.nri, 2)}</td>{t.basis === "nri" && <td className="num">{fmtNumber(modeled.acres, 2)}</td>}
                <td className="num" data-modeled-per="bid">{fmtNumber(modeled.bidValue === null || modeled.acres <= 0 ? null : modeled.bidValue / modeled.acres, 0, "$")}</td><td className="num">{fmtNumber(modeled.bidValue, 0, "$")}</td>
                <td className="num" data-our-pct="modeled"><NumberField value={round(modeledPct(t) * 100, 4)} onChange={(v) => set({ modeledPctTraded: v / 100 })} min={0} max={100} step={5} suffix="%" width={100} /></td><td></td></tr>
              <tr className="trade-modeled" data-our="modeled-target"><td>{OUR_PACKAGE_NAME} (modeled) at {tgtLabel}</td><td></td><td></td>{t.basis === "nri" && <td></td>}
                <td className="num" data-modeled-per="target" title={modeled.note}>{modeled.targetValue === null ? "not reached" : fmtNumber(modeled.acres > 0 ? modeled.targetValue / modeled.acres : null, 0, "$")}</td><td className="num">{fmtNumber(modeled.targetValue, 0, "$")}</td><td className="num muted">{fmtPct(modeledPct(t), 0)}</td><td></td></tr>
            </> : <tr className="trade-modeled" data-our="modeled-pending"><td colSpan={t.basis === "nri" ? 8 : 7} className="muted">{OUR_PACKAGE_NAME} (modeled): {ourSlots.length} slot{ourSlots.length === 1 ? "" : "s"}. Press Value packages to value {ourSlots.length === 1 ? "it" : "them"} at bid and at the {tgtLabel}.</td></tr>)}
            {modeled && !stale ? <>
              <tr className="total"><td>Total offered at bid</td><td className="num">{fmtNumber(t.ours.reduce((a, r) => a + r.netAcres, 0) + modeled.netAcres, 2)}</td><td></td>{t.basis === "nri" && <td className="num">{fmtNumber(oursBid?.acres ?? null, 2)}</td>}
                <td className="num">{fmtNumber(oursBid?.pricePerAcre ?? null, 0, "$")}</td><td className="num" data-testid="trade-ours-value">{fmtNumber(oursBid?.value ?? null, 0, "$")}</td><td className="num">{oursBid ? fmtPct(effectivePct(oursBid), 0) : "n/a"}</td><td></td></tr>
              <tr className="total"><td>Total offered at {tgtLabel}</td><td></td><td></td>{t.basis === "nri" && <td></td>}
                <td className="num">{fmtNumber(oursTarget?.pricePerAcre ?? null, 0, "$")}</td><td className="num" data-testid="trade-ours-value-target">{oursTarget ? fmtNumber(oursTarget.value, 0, "$") : "n/a"}</td><td className="num">{oursTarget ? fmtPct(effectivePct(oursTarget), 0) : "n/a"}</td><td></td></tr>
            </> : <tr className="total"><td>Total offered{ourSlots.length > 0 ? " (typed rows)" : ""}</td><td className="num">{fmtNumber(t.ours.reduce((a, r) => a + r.netAcres, 0), 2)}</td><td></td>{t.basis === "nri" && <td className="num">{fmtNumber(ours.acres, 2)}</td>}
              <td className="num">{fmtNumber(ours.pricePerAcre, 0, "$")}</td><td className="num" data-testid="trade-ours-value">{fmtNumber(ours.value, 0, "$")}</td><td className="num" data-testid="trade-ours-pct">{fmtPct(effectivePct(ours), 0)}</td><td></td></tr>}
          </tbody>
        </table></div>
        <Row>
          <span className="muted trade-kv">{modeled && !stale ? (t.valueMode === "bid" ? "At bid: traded " : `At ${tgtLabel}: traded `) : "Traded "}<b>{fmtNumber(ours.tradedAcres, 2)}</b> {basisLabel(t.basis, t.refNri).split(" (")[0]} worth <b data-testid="trade-ours-traded">{fmtNumber(ours.tradedValue, 0, "$")}</b> (<b>{fmtNumber(ours.tradedPricePerAcre, 0, "$")}</b> per {per} blended); remaining <b>{fmtNumber(ours.remainingAcres, 2)}</b> worth <b>{fmtNumber(ours.remainingValue, 0, "$")}</b></span>
        </Row>
      </Section>

      {!valuation ? (
        <Banner kind="info">{assigned.length === 0 ? "Put at least one slot in a package, then press Value packages." : "Press Value packages to value each package and see the trade ratios."}</Banner>
      ) : (
        <>
          {stale && <Banner kind="warn">Slots, packages or the target IRR changed since the packages were valued. These figures are from the previous valuation; press Value packages to refresh them.</Banner>}
          <TradeSummaryView setup={t} tr={tr} valuation={valuation} slots={state.inputs.slots} per={per} />
          <Section title="Trade ratios" note={`Their ${basisLabel(t.basis, t.refNri)} per one of ours at equal value: our $/acre over theirs. "At bid" values their acreage at the bids on its slots (the acquisition cost); "at ${fmtPct(valuation.targetIrr, 0)} IRR" at the flat $/net acre bid that earns that IRR.`}
            right={<ExportButtons filename={`${stem}_Acreage_Trade.csv`} csv={() => tradeCsv(t, tr, valuation, state.inputs.slots)} />}>
            <div className="table-wrap"><table className="mini" data-testid="trade-ratios">
              <thead><tr><th>Package</th><th className="num">Their acres</th><th className="num">Value at bid</th><th className="num">$ / {per}</th><th className="num">Ratio at bid</th>
                <th className="num split">Value at {fmtPct(valuation.targetIrr, 0)} IRR</th><th className="num">$ / {per}</th><th className="num">Ratio at {fmtPct(valuation.targetIrr, 0)} IRR</th></tr></thead>
              <tbody>
                {[...rows, ...(total ? [total] : [])].map((r) => {
                  const v = valuation.packages.find((p) => p.id === r.id);
                  return (
                    <tr key={r.id} data-trade-row={r.id} className={r.id === "all" ? "total" : undefined}>
                      <td>{r.name}</td><td className="num">{fmtNumber(r.acres, 2)}</td>
                      <td className="num">{fmtNumber(r.bidValue, 0, "$")}</td><td className="num">{fmtNumber(r.bidPerAcre, 0, "$")}</td><td className="num" data-ratio="bid">{fmtRatio(r.bidRatio)}</td>
                      <td className="num split" title={v?.targetNote}>{r.targetValue === null ? (v?.targetNote ? "not reached" : "n/a") : fmtNumber(r.targetValue, 0, "$")}</td>
                      <td className="num">{fmtNumber(r.targetPerAcre, 0, "$")}</td><td className="num" data-ratio="target">{fmtRatio(r.targetRatio)}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table></div>
            {valuation.packages.filter((p) => p.targetNote || p.error).map((p) => <p key={p.id} className="note">{packageName(t.packages, p.id)}: {p.error ?? p.targetNote}</p>)}
            {rows[0] && ours.tradedPricePerAcre !== null && <p className="trade-headline" data-testid="trade-headline">
              {fmtNumber((total ?? rows[0]).theirAcresAtParity, 2)} of their {basisLabel(t.basis, t.refNri).split(" (")[0]} for our {fmtNumber(ours.tradedAcres, 2)} traded{bootPhrase(t.cashBoot ?? 0)}: <b>{fmtRatio(t.valueMode === "bid" ? (total ?? rows[0]).bidRatio : (total ?? rows[0]).targetRatio)}</b> (valuing theirs {t.valueMode === "bid" ? "at bid" : `at ${fmtPct(valuation.targetIrr, 0)} IRR`}){t.cashBoot ? <>; effective <b data-testid="trade-effective">{fmtRatio((total ?? rows[0]).effectiveRatio)}</b> counting the cash</> : null}.
            </p>}
          </Section>

          <Section title="Balancing" note="Their package value against what we trade, with any cash boot on our side. Cash to balance is the boot that would even the trade on its own: positive means we would pay them, negative that they would pay us.">
            <Row>
              <div className="ethane-switch">
                <span className="switch-label">Value their acreage</span>
                <div className="segmented" role="group" aria-label="Value their acreage">
                  {(["bid", "target"] as TradeValueMode[]).map((m) => (
                    <button key={m} type="button" className={`seg${t.valueMode === m ? " active" : ""}`} aria-pressed={t.valueMode === m} data-testid={`trade-mode-${m}`} onClick={() => set({ valueMode: m })}>{m === "bid" ? "At bid" : `At ${fmtPct(valuation.targetIrr, 0)} IRR`}</button>
                  ))}
                </div>
              </div>
              <CashBoot setup={t} set={set} balance={(total ?? rows[0])?.cashToBalance ?? null} />
            </Row>
            <div className="table-wrap"><table className="mini" data-testid="trade-balance">
              <thead><tr><th>Package</th><th className="num">Their value</th><th className="num">Our traded value</th><th className="num">Cash to balance</th><th className="num">Gap after cash</th><th className="num">Our acres to balance</th><th className="num">Their acres at parity</th><th className="num">Effective ratio</th></tr></thead>
              <tbody>
                {[...rows, ...(total ? [total] : [])].map((r) => (
                  <tr key={r.id} data-balance-row={r.id} className={r.id === "all" ? "total" : undefined}>
                    <td>{r.name}</td><td className="num">{fmtNumber(r.value, 0, "$")}</td><td className="num">{fmtNumber(ours.tradedValue, 0, "$")}</td>
                    <td className="num" data-cash={r.id}>{signedMoney(r.cashToBalance)}</td><td className="num" data-gap={r.id}>{signedMoney(r.gap)}</td>
                    <td className="num">{fmtNumber(r.ourAcresToBalance, 2)}</td><td className="num" data-parity={r.id}>{fmtNumber(r.theirAcresAtParity, 2)}</td><td className="num" data-effective={r.id}>{fmtRatio(r.effectiveRatio)}</td>
                  </tr>
                ))}
              </tbody>
            </table></div>
            <p className="note">Our acres to balance: how many of our {basisLabel(t.basis, t.refNri).split(" (")[0]} at our blended $/acre, with the cash, equal their package. Their acres at parity: how many of theirs our traded acreage plus the cash buys at their $/acre (the workbook's "Total Acreage Acquired"). Effective ratio: their acres at parity per our acre traded; it equals the price ratio when there is no cash.</p>
          </Section>

          <PackageReturns valuation={valuation} />
          <RatioTable setup={t} set={set} theirPer={(total ?? rows[0])?.[t.valueMode === "bid" ? "bidPerAcre" : "targetPerAcre"] ?? null} ourPer={ours.tradedPricePerAcre} per={per} />
          <FullTradeTable setup={t} theirPer={(total ?? rows[0])?.[t.valueMode === "bid" ? "bidPerAcre" : "targetPerAcre"] ?? null} ourPer={ours.tradedPricePerAcre} ourAcres={ours.tradedAcres} ourValue={ours.tradedValue} per={per} />
        </>
      )}
    </div>
  );
}

/** One slot's individual full-cycle returns from the model run; greyed when the run predates the current inputs. */
function SlotReturns({ f, current, slotId }: { f: FullCycleSummary | null | undefined; current: boolean; slotId: number }) {
  const cls = current ? "num" : "num ro";
  if (f === undefined) return <><td className="num split">-</td><td className="num">-</td><td className="num">-</td><td className="num">-</td></>;
  if (f === null) return <td colSpan={4} className="muted split">Run failed for this slot</td>;
  return (
    <>
      <td className={`${cls} split`} data-slot-irr={slotId}>{fmtPct(f.irr, 1)}</td>
      <td className={cls} data-slot-moic={slotId}>{fmtMultiple(f.moic)}</td>
      <td className={cls}>{fmtThousands(f.netCashFlow, 0)}</td>
      <td className={cls}>{f.paybackYears === null ? "N/A" : `${f.paybackYears.toFixed(1)} yrs`}</td>
    </>
  );
}

function PackageReturns({ valuation }: { valuation: TradeValuation }) {
  const { state } = useApp();
  const name = (id: string) => packageName(state.ui.trade.packages, id);
  const valued = valuation.packages.filter((p) => p.slotIds.length > 0);
  return (
    <Section title="Package returns" note="Each package run as its own deal, full cycle, acquisition included. At the target IRR the bid is solved, so its IRR is the target by construction.">
      <div className="table-wrap"><table className="mini" data-testid="trade-returns">
        <thead><tr><th>Package</th><th className="num">Net acres</th><th className="num">Bid ($/net acre)</th><th className="num">IRR</th><th className="num">MOIC</th>
          <th className="num split">Bid at {fmtPct(valuation.targetIrr, 0)} IRR</th><th className="num">IRR</th><th className="num">MOIC</th></tr></thead>
        <tbody>
          {valued.map((p) => (
            <tr key={p.id} data-returns-row={p.id}>
              <td>{name(p.id)}</td><td className="num">{fmtNumber(p.netAcres, 2)}</td>
              <td className="num">{p.atBid ? fmtNumber(p.atBid.value / p.netAcres, 0, "$") : "n/a"}</td><td className="num">{fmtPct(p.atBid?.irr, 1)}</td><td className="num">{fmtMultiple(p.atBid?.moic)}</td>
              <td className="num split" data-solved-bid={p.id}>{p.atTarget ? fmtNumber(p.atTarget.bid, 0, "$") : "not reached"}</td><td className="num">{fmtPct(p.atTarget?.irr, 1)}</td><td className="num">{fmtMultiple(p.atTarget?.moic)}</td>
            </tr>
          ))}
        </tbody>
      </table></div>
    </Section>
  );
}

function RatioTable({ setup, set, theirPer, ourPer, per }: { setup: TradeSetup; set: (p: Partial<TradeSetup>) => void; theirPer: number | null; ourPer: number | null; per: string }) {
  const g = ratioGrid(setup, theirPer, ourPer);
  const near = (axis: number[], v: number | null) => (v === null ? -1 : axis.reduce((bi, x, i) => (Math.abs(x - v) < Math.abs(axis[bi] - v) ? i : bi), 0));
  const ti = near(g.their, theirPer), oi = near(g.our, ourPer);
  return (
    <Section title="Ratio vs. price" note={`Each cell is how many of their ${per}s we get for 1 of our ${per}s, at equal value: our $/${per} (across the top) over theirs (down the side). The highlighted cell is nearest the current values.`}>
      <Row>
        <NumberField label={`Their $/${per} from`} value={g.their[0]} onChange={(v) => set({ gridTheirStart: v })} min={1} step={100} prefix="$" width={140} />
        <NumberField label="Step" value={setup.gridTheirStep} onChange={(v) => set({ gridTheirStep: v })} min={1} step={100} prefix="$" width={110} />
        <NumberField label={`Our $/${per} from`} value={g.our[0]} onChange={(v) => set({ gridOurStart: v })} min={1} step={100} prefix="$" width={140} />
        <NumberField label="Step" value={setup.gridOurStep} onChange={(v) => set({ gridOurStep: v })} min={1} step={100} prefix="$" width={110} />
        <button className="link" onClick={() => set({ gridTheirStart: null, gridOurStart: null })}>Centre on current</button>
      </Row>
      <div className="table-wrap"><table className="mini trade-grid" data-testid="trade-grid">
        <thead>
          <tr><th colSpan={g.our.length + 1} className="trade-grid-title" data-testid="trade-grid-title">Their {per}s for 1 of our {per}s</th></tr>
          <tr><th>Their $/{per} &darr; &nbsp; Our $/{per} &rarr;</th>{g.our.map((o) => <th key={o} className="num">{fmtNumber(o, 0, "$")}</th>)}</tr>
        </thead>
        <tbody>
          {g.their.map((th, i) => (
            <tr key={th}><td className="sticky c1">{fmtNumber(th, 0, "$")}</td>
              {g.cells[i].map((c, j) => <td key={j} className={`num${i === ti && j === oi ? " trade-current" : ""}`}>{ratio2(c)}</td>)}
            </tr>
          ))}
        </tbody>
      </table></div>
    </Section>
  );
}

/** The workbook's two-sided trade summary: what we trade (and keep), and what that buys of theirs. */
function TradeSummaryView({ setup, tr, valuation, slots, per }: { setup: TradeSetup; tr: ReturnType<typeof tradeRows>; valuation: TradeValuation; slots: AppState["inputs"]["slots"]; per: string }) {
  const sm = tradeSummary(setup, tr, valuation, slots);
  const head = (first: string) => <tr><th>{first}</th><th className="num">Net acres</th><th className="num">NRI acres</th><th className="num">$ / {per}</th><th className="num">Total value</th></tr>;
  const cells = (l: SummaryLine) => <><td className="num">{fmtNumber(l.net, 1)}</td><td className="num">{fmtNumber(l.nri, 1)}</td><td className="num">{l.perAcre === null ? "n/a" : fmtNumber(l.perAcre, 0, "$")}</td><td className="num">{l.value === null ? "n/a" : fmtNumber(l.value, 0, "$")}</td></>;
  const theirs = sm.receiving.rows.map((r) => r.name).join(" + ") || "Their packages";
  const ratio = sm.ratio === null ? "n/a" : ratio2(sm.ratio);
  const mode = setup.valueMode === "bid" ? "at bid" : `at ${fmtPct(valuation.targetIrr, 0)} IRR`;
  return (
    <Section title="Trade summary" note={`Values ${mode}, the balancing valuation. NRI acres are net acres x NRI; $/acre is per ${per} on the selected basis. Our traded value${setup.cashBoot ? " with the cash" : ""} buys their packages in the order listed, each at its own $/acre, filling one before the next.`}>
      <div className="trade-summary" data-testid="trade-summary">
        <div className="table-wrap"><table className="mini trade-sum" data-testid="trade-sum-trading">
          <thead><tr><th colSpan={5} className="trade-grid-title">Trading: our acreage</th></tr>{head("Asset")}</thead>
          <tbody>
            {sm.trading.rows.map((r, i) => <tr key={i}><td>{r.name}</td>{cells(r)}</tr>)}
            <tr className="trade-sum-sub"><td>{sm.trading.available.name}</td>{cells(sm.trading.available)}</tr>
            <tr><td>% of our acreage traded</td><td colSpan={3} /><td className="num" data-testid="trade-sum-pct">{fmtPct(sm.trading.pct, 0)}</td></tr>
            <tr className="trade-sum-total" data-sum="traded"><td>{sm.trading.traded.name}</td>{cells(sm.trading.traded)}</tr>
            <tr className="trade-sum-ratio"><td>Trade ratio</td><td className="num" colSpan={2} data-testid="trade-sum-ratio">{ratio} : 1.00</td><td colSpan={2} className="num">{ratio} of their {per}s for 1.0 of ours</td></tr>
            <tr className="trade-sum-gap"><td colSpan={5} /></tr>
            <tr data-sum="remaining"><td>Remaining acreage</td>{cells(sm.trading.remaining)}</tr>
          </tbody>
        </table></div>
        <div className="table-wrap"><table className="mini trade-sum" data-testid="trade-sum-receiving">
          <thead><tr><th colSpan={5} className="trade-grid-title">Receiving: {theirs}</th></tr>{head("Asset")}</thead>
          <tbody>
            {sm.receiving.rows.map((r, i) => <tr key={i} data-sum-pkg={i}><td>{r.name}</td>{cells(r)}</tr>)}
            <tr className="trade-sum-total" data-sum="acquired"><td>{sm.receiving.acquired.name}</td>{cells(sm.receiving.acquired)}</tr>
            {sm.receiving.cash !== 0 && <tr><td>{sm.receiving.cash > 0 ? "Includes cash we pay" : "Less cash they pay"}</td><td colSpan={3} /><td className="num">{fmtNumber(Math.abs(sm.receiving.cash), 0, "$")}</td></tr>}
            {sm.receiving.unspent > 0.5 && <tr data-sum="unspent"><td>Not covered by their packages</td><td colSpan={3} /><td className="num">{fmtNumber(sm.receiving.unspent, 0, "$")}</td></tr>}
          </tbody>
        </table></div>
      </div>
    </Section>
  );
}

/** Full trade: what all of our traded acreage buys of theirs, no cash, on the ratio table's price axes. */
function FullTradeTable({ setup, theirPer, ourPer, ourAcres, ourValue, per }: { setup: TradeSetup; theirPer: number | null; ourPer: number | null; ourAcres: number; ourValue: number; per: string }) {
  const g = fullTradeGrid(setup, theirPer, ourPer, ourAcres);
  const near = (axis: number[], v: number | null) => (v === null ? -1 : axis.reduce((bi, x, i) => (Math.abs(x - v) < Math.abs(axis[bi] - v) ? i : bi), 0));
  const ti = near(g.their, theirPer), oi = near(g.our, ourPer);
  const now = theirPer && theirPer > 0 ? ourValue / theirPer : null;
  return (
    <Section title="Full trade" note={`No cash: we trade all ${fmtNumber(ourAcres, 2)} of the ${per}s we offer and take their acreage until our value runs out. Each cell is how many of their ${per}s that gets, at our $/${per} (across the top) and theirs (down the side). Same price axes as the table above.`}>
      <p className="trade-headline" data-testid="trade-full-now">
        {now === null ? "Value their packages to see what our acreage buys." : <>At current values, all <b>{fmtNumber(ourAcres, 2)}</b> of our {per}s (worth <b>{fmtNumber(ourValue, 0, "$")}</b>) get <b>{fmtNumber(now, 2)}</b> of their {per}s at <b>{fmtNumber(theirPer!, 0, "$")}</b> per {per}.</>}
      </p>
      <div className="table-wrap"><table className="mini trade-grid" data-testid="trade-full-grid">
        <thead>
          <tr><th colSpan={g.our.length + 1} className="trade-grid-title" data-testid="trade-full-title">Their {per}s for all {fmtNumber(ourAcres, 2)} of our {per}s</th></tr>
          <tr><th>Their $/{per} &darr; &nbsp; Our $/{per} &rarr;</th>{g.our.map((o) => <th key={o} className="num">{fmtNumber(o, 0, "$")}</th>)}</tr>
        </thead>
        <tbody>
          {g.their.map((th, i) => (
            <tr key={th}><td className="sticky c1">{fmtNumber(th, 0, "$")}</td>
              {g.cells[i].map((c, j) => <td key={j} className={`num${i === ti && j === oi ? " trade-current" : ""}`}>{fmtNumber(c, 2)}</td>)}
            </tr>
          ))}
        </tbody>
      </table></div>
    </Section>
  );
}

const round = (x: number, d: number) => Math.round(x * 10 ** d) / 10 ** d;
/** Cash boot: who pays, how much, and a button that sets it to the amount that evens the headline row. */
function CashBoot({ setup, set, balance }: { setup: TradeSetup; set: (p: Partial<TradeSetup>) => void; balance: number | null }) {
  const boot = setup.cashBoot ?? 0, theyPay = boot < 0;
  const [dir, setDir] = React.useState<"we" | "they">(theyPay ? "they" : "we");
  React.useEffect(() => { if (boot !== 0) setDir(boot < 0 ? "they" : "we"); }, [boot]);
  const sign = dir === "they" ? -1 : 1;
  return (
    <>
      <div className="ethane-switch">
        <span className="switch-label">Cash boot</span>
        <div className="segmented" role="group" aria-label="Who pays the cash boot">
          {(["we", "they"] as const).map((d) => (
            <button key={d} type="button" className={`seg${dir === d ? " active" : ""}`} aria-pressed={dir === d} data-testid={`trade-boot-${d}`}
              onClick={() => { setDir(d); if (boot !== 0) set({ cashBoot: (d === "they" ? -1 : 1) * Math.abs(boot) }); }}>{d === "we" ? "We pay" : "They pay"}</button>
          ))}
        </div>
      </div>
      <span data-testid="trade-boot"><NumberField label="Amount" value={Math.abs(boot)} onChange={(v) => set({ cashBoot: sign * Math.abs(v) })} min={0} step={10000} prefix="$" width={160} /></span>
      <button type="button" className="btn secondary" data-testid="trade-boot-balance" disabled={balance === null || !Number.isFinite(balance)}
        title="Set the cash to the amount that evens the trade with our traded acreage as entered"
        onClick={() => balance !== null && set({ cashBoot: Math.round(balance) })}>Balance with cash</button>
      {boot !== 0 && <button type="button" className="link" data-testid="trade-boot-clear" onClick={() => set({ cashBoot: 0 })}>Clear</button>}
    </>
  );
}
