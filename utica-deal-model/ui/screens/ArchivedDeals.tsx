/**
 * Archived Deals tab: pick a saved deal and load it back into the model, or
 * archive the deal on screen. Loading replaces the inputs on screen with the
 * saved ones (results clear until the model is run again).
 */
import React from "react";
import { useApp } from "../state/context";
import { useArchive } from "../state/archiveContext";
import { archiveId, makeArchivedDeal, inputsFromArchive, tradeFromArchive, frioFromArchive, type ArchivedDeal } from "../adapters/archive";
import { Section, Row, Banner, ConfirmButton } from "../components/fields";
import { fmtTimestamp, fmtMonth } from "../format/format";

/** Archive the deal on screen under its opportunity name; asks before replacing a deal already archived under that name. */
export function ArchiveDealButton({ onDone }: { onDone?: (msg: string, ok: boolean) => void }) {
  const { state } = useApp();
  const archive = useArchive();
  const name = state.ui.opportunityName.trim();
  const id = archiveId(name);
  const existing = archive.deals.find((d) => d.id === id);
  const [busy, setBusy] = React.useState(false);
  const [msg, setMsg] = React.useState<{ text: string; ok: boolean } | null>(null);
  const report = (text: string, ok: boolean) => { setMsg({ text, ok }); onDone?.(text, ok); };
  const doSave = async () => {
    if (!id) { report("Type an opportunity name on the Development tab first; the deal is archived under that name.", false); return; }
    setBusy(true);
    const err = await archive.save(makeArchivedDeal(name, state.inputs, state.ui));
    setBusy(false);
    report(err ?? `Archived "${name}". Load it any time from the Archived Deals tab.`, !err);
  };
  if (archive.available !== true) return null;
  return (
    <span className="export">
      {existing
        ? <ConfirmButton label="Archive Deal" confirmLabel={`Replace the archived "${existing.name}"`} testId="archive-deal" onConfirm={doSave} />
        : <button className="btn secondary" data-testid="archive-deal" disabled={busy} onClick={doSave}>{busy ? "Archiving..." : "Archive Deal"}</button>}
      {msg && !onDone && <span className={msg.ok ? "muted" : "warn-text"} data-testid="archive-status">{msg.text}</span>}
    </span>
  );
}

export function ArchivedDeals() {
  const { state, dispatch, data } = useApp();
  const archive = useArchive();
  const [selected, setSelected] = React.useState<string | null>(null);
  const [notice, setNotice] = React.useState<{ text: string; ok: boolean } | null>(null);
  const sel = archive.deals.find((d) => d.id === selected) ?? null;

  const load = (d: ArchivedDeal) => {
    dispatch({ type: "LOAD_INPUTS", inputs: inputsFromArchive(d, data.priceDeck), ui: { opportunityName: d.name, includeSlot: d.ui.includeSlot, chartWindow: d.ui.chartWindow, trade: tradeFromArchive(d), frio: frioFromArchive(d) } });
    setNotice({ text: `Loaded "${d.name}". Press Run Model to see its results.`, ok: true });
  };
  const remove = async (d: ArchivedDeal) => {
    const err = await archive.remove(d.id);
    if (!err && selected === d.id) setSelected(null);
    setNotice(err ? { text: err, ok: false } : { text: `Deleted "${d.name}" from the archive.`, ok: true });
  };

  if (archive.available === null) return <Section title="Archived deals"><p className="muted">Opening the archive...</p></Section>;
  if (!archive.available) return (
    <Section title="Archived deals">
      <Banner kind="info">The deal archive is not available in this view. It works on the published page, where archived deals are kept with the page and stay there through updates.</Banner>
    </Section>
  );
  return (
    <>
      <Section title="Archive the deal on screen" note="Saves every input on the model tabs under the opportunity name typed on the Development tab. Archiving a name that is already in the archive replaces it, after you confirm.">
        <Row>
          <span className="muted">Opportunity name: <b data-testid="archive-name">{state.ui.opportunityName.trim() || "not entered"}</b></span>
          <ArchiveDealButton onDone={(text, ok) => setNotice({ text, ok })} />
        </Row>
      </Section>
      <Section title="Archived deals" note="Select a deal, then Load Deal to bring its inputs back into the model. Loading replaces the inputs on screen; archive the current deal first if you want to keep it. Everyone who can open this page sees the same archive.">
        {notice && <Banner kind={notice.ok ? "info" : "error"}>{notice.text}</Banner>}
        {archive.listError && <Banner kind="error">{archive.listError}</Banner>}
        {archive.deals.length === 0
          ? <p className="muted" data-testid="archive-empty">No archived deals yet. Use Archive Deal to save the deal on screen.</p>
          : <>
            <div className="table-wrap"><table className="mini" data-testid="archive-table">
              <thead><tr><th></th><th>Deal</th><th>Archived</th><th>Effective date</th><th className="num">Slots</th></tr></thead>
              <tbody>{archive.deals.map((d) => (
                <tr key={d.id} data-archive-row={d.id} onClick={() => setSelected(d.id)} style={{ cursor: "pointer" }}>
                  <td><input type="radio" name="archived-deal" aria-label={`Select ${d.name}`} checked={selected === d.id} onChange={() => setSelected(d.id)} /></td>
                  <td>{d.name}</td>
                  <td>{d.savedAt ? fmtTimestamp(new Date(d.savedAt)) : "-"}</td>
                  <td>{fmtMonth(d.inputs.deal.effectiveDate)}</td>
                  <td className="num">{d.inputs.slots.length}</td>
                </tr>))}
              </tbody>
            </table></div>
            <Row>
              {sel
                ? <ConfirmButton key={`load-${sel.id}`} label="Load Deal" className="btn primary" confirmLabel={`Load "${sel.name}" (replaces the inputs on screen)`} testId="load-deal" onConfirm={() => load(sel)} />
                : <button className="btn primary" data-testid="load-deal" disabled>Load Deal</button>}
              {sel && <ConfirmButton key={`del-${sel.id}`} label="Delete" confirmLabel={`Delete "${sel.name}" from the archive`} testId="delete-deal" onConfirm={() => remove(sel)} />}
            </Row>
          </>}
      </Section>
    </>
  );
}
