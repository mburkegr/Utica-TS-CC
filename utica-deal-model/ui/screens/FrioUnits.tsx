import React from "react";
import { useApp } from "../state/context";
import { Section, Select, NumberField, Banner, ConfirmButton } from "../components/fields";
import { ExportButtons } from "../components/ExportButtons";
import { frioUnitTypeLabel } from "../../gis/index";
import { FRIO_STATUS_ORDER, FRIO_STATUS_LABELS, FRIO_STATUS_HELP, frioRows, frioSummary, type FrioRow } from "../adapters/frioUnits";
import type { FrioStatus } from "../state/types";
import { fmtNumber, fmtPct } from "../format/format";
import { frioUnitsCsv, safeFileStem } from "../format/csv";
import { RISK_COLORS, RISK_COLOR_LABELS } from "../adapters/frioRisk";

const STATUS_OPTIONS = FRIO_STATUS_ORDER.map((s) => ({ value: s, label: FRIO_STATUS_LABELS[s] }));
const wellMix = (r: FrioRow) => {
  const w = r.info.wellsByCategory;
  const parts: [number, string][] = [[w.pdp, "PDP"], [w.duc, "DUC"], [w.perm, "permitted"], [w.preperm, "not yet permitted"], [w.loc, "upside"]];
  return parts.filter(([n]) => n > 0).map(([n, l]) => `${n} ${l}`).join(", ") || "none";
};

/**
 * Frio units tagged on the GIS map, each one a slot in the model. The status
 * column sets how many of the unit's wells its slot drills; every other slot
 * input is edited on the Development and later tabs like any slot.
 */
export function FrioUnits() {
  const { state, dispatch, tcOptions } = useApp();
  const [bulkTc, setBulkTc] = React.useState("");
  const rows = frioRows(state.inputs.slots, state.ui.frio);
  const factor = state.ui.frio.riskedFactor;
  if (rows.length === 0) return (
    <div className="empty" data-testid="frio-empty">
      <h3>No Frio units in the model</h3>
      <p>Tag Frio units on the map to add each one to this deal as a slot, then give each a status here.</p>
      <ol><li>Switch to GIS in the left rail.</li><li>Turn on <b>Tag Frio units</b> in the map toolbar.</li><li>Click Frio units to add them; click again to remove. Then press <b>Open Frio units</b>.</li></ol>
    </div>
  );
  const sum = frioSummary(rows, state.ui.includeSlot);
  const isOut = (slotId: number) => state.ui.includeSlot[slotId] === false;
  const noCurve = rows.filter((r) => !r.slot.tcName);
  const pdpOnly = rows.filter((r) => r.info.wells > 0 && r.info.wellsToDrill === 0);
  const curveOptions = [{ value: "", label: "No type curve" }, ...tcOptions];
  const setCurve = (slotId: number, tcName: string) => dispatch({ type: "SET_SLOT", slotId, patch: { tcName } });
  return (
    <>
      {noCurve.length > 0 && <Banner kind="warn">
        <span data-testid="frio-no-curve">{noCurve.length} unit{noCurve.length === 1 ? "" : "s"} without a type curve ({noCurve.map((r) => r.info.id).join(", ")}): the map's Type Curve Areas do not cover {noCurve.length === 1 ? "its" : "their"} label point. The model will not run until each has one. Set them here, one at a time in the Type curve column or all at once:</span>
        <span className="row"><Select value={bulkTc} options={[{ value: "", label: "Choose a type curve" }, ...tcOptions]} onChange={setBulkTc} width={320} />
          <button className="btn secondary" disabled={!bulkTc} onClick={() => noCurve.forEach((r) => setCurve(r.slot.slotId, bulkTc))} data-testid="frio-bulk-tc">Set for {noCurve.length === 1 ? "this unit" : `all ${noCurve.length}`}</button></span>
      </Banner>}
      {pdpOnly.length > 0 && <Banner kind="info" >{pdpOnly.map((r) => r.info.id).join(", ")}: every well TenOaks files {pdpOnly.length === 1 ? "is" : "are"} already producing (PDP). The model drills new wells only, so {pdpOnly.length === 1 ? "this unit has" : "these units have"} no wells to drill: the acres are in the deal at their bid with no production.</Banner>}
      <Section title="Status"
        note="Status sets the wells each unit's slot drills. Standard: every well still to drill (TenOaks' wells and locations, less the producing ones). Risked: those wells times the risked factor, so capital, production and costs scale together, like a chance of development. No value: no wells; the acres stay in the deal at their bid, so put a low $/acre on the slot for minimal value. Changing a status or the factor rewrites only the slot's gross wells. A unit whose Include box is off on Development is out of the run, so it is left out of these totals and shown on its own Not included line.">
        <div className="row">
          <NumberField label="Risked factor" value={Math.round(factor * 1000) / 10} onChange={(v) => dispatch({ type: "FRIO_SET_RISKED_FACTOR", factor: v / 100 })} min={0} max={100} step={5} suffix="%" width={140} help="Share of a Risked unit's wells to drill that its slot drills" />
        </div>
        <div className="table-wrap"><table className="mini" data-testid="frio-summary">
          <thead><tr><th>Status</th><th className="num">Units</th><th className="num">Gross acres</th><th className="num">Net acres</th><th className="num">Wells to drill</th><th className="num">Wells modeled</th><th className="num">Net wells</th></tr></thead>
          <tbody>
            {sum.byStatus.map((s) => (
              <tr key={s.status} data-frio-summary={s.status} title={FRIO_STATUS_HELP[s.status]}>
                <td>{FRIO_STATUS_LABELS[s.status]}</td><td className="num">{s.units}</td><td className="num">{fmtNumber(s.grossAcres, 0)}</td><td className="num">{fmtNumber(s.netAcres, 2)}</td>
                <td className="num">{fmtNumber(s.wellsToDrill, 0)}</td><td className="num">{fmtNumber(s.wellsModeled, 1)}</td><td className="num">{fmtNumber(s.netWells, 3)}</td>
              </tr>
            ))}
            <tr className="total" data-testid="frio-summary-total">
              <td>{sum.excluded.units ? "Units in the run" : "All units"}</td><td className="num">{sum.total.units}</td><td className="num">{fmtNumber(sum.total.grossAcres, 0)}</td><td className="num">{fmtNumber(sum.total.netAcres, 2)}</td>
              <td className="num">{fmtNumber(sum.total.wellsToDrill, 0)}</td><td className="num">{fmtNumber(sum.total.wellsModeled, 1)}</td><td className="num">{fmtNumber(sum.total.netWells, 3)}</td>
            </tr>
            {sum.excluded.units > 0 && <tr className="muted" data-testid="frio-summary-excluded" title="Units whose slot's Include box is off on Development: the run leaves them out.">
              <td>Not included</td><td className="num">{sum.excluded.units}</td><td className="num">{fmtNumber(sum.excluded.grossAcres, 0)}</td><td className="num">{fmtNumber(sum.excluded.netAcres, 2)}</td>
              <td className="num">{fmtNumber(sum.excluded.wellsToDrill, 0)}</td><td className="num">{fmtNumber(sum.excluded.wellsModeled, 1)}</td><td className="num">{fmtNumber(sum.excluded.netWells, 3)}</td>
            </tr>}
          </tbody>
        </table></div>
      </Section>
      <Section title="Risk colors"
        note="Color Frio units green, yellow or red on the GIS map: select a unit, then pick its color in the selection panel. Each tagged unit with a color runs at that color's TC risk, a multiplier on its type curve (100% is the curve as is). The factor goes into the slot's TC Risk input, so it scales the slot's production like any TC risk; it does not change the wells drilled, which the status sets. A colored unit's TC risk follows its color: clear the color on the map to set the slot's TC risk by hand. A unit whose color is cleared goes back to 100%. Colors are kept with the page, so everyone who opens it sees the same map; the factors are saved with this deal.">
        <div className="row" data-testid="frio-risk-factors">
          {RISK_COLORS.map((c) => (
            <div key={c} className={`frio-risk-factor ${c}`} data-frio-risk-factor={c}>
              <NumberField label={`${RISK_COLOR_LABELS[c]} TC risk`} value={Math.round(state.ui.frio.riskFactors[c] * 1000) / 10}
                onChange={(v) => dispatch({ type: "FRIO_SET_RISK_FACTOR", color: c, factor: v / 100 })} min={0} step={5} suffix="%" width={150} help={`TC risk for units colored ${c} on the map`} />
            </div>
          ))}
        </div>
        <div className="muted" data-testid="frio-risk-count">{RISK_COLORS.map((c) => `${rows.filter((r) => state.ui.frio.riskColors[r.info.id] === c).length} ${c}`).join(" · ")} · {rows.filter((r) => !state.ui.frio.riskColors[r.info.id]).length} without a color</div>
      </Section>
      <Section title="Frio units in the model"
        note="One slot per unit, made from TenOaks' figures when the unit was tagged: gross acres as the unit acres and Point Pleasant net acres at 100% unitized (so WI is TenOaks' pooled WI), lease NRI (unit NRI over WI), the average lateral TenOaks files for the unit's undeveloped wells, and the type curve of the Type Curve Area under the unit's label point (none where no area covers it). Bid, costs, spud date and every other input start at the slot defaults; edit them on Development and the later tabs. Removing a unit here removes its slot. The CSV adds the unit's county, its well counts by category and the Frio lease net acres in it."
        right={<span className="row"><ExportButtons filename={`${safeFileStem(state.ui.opportunityName)}_Frio_Units.csv`} csv={() => frioUnitsCsv(rows)} /><ConfirmButton label="Remove all" confirmLabel="Remove all Frio slots" onConfirm={() => dispatch({ type: "FRIO_CLEAR" })} testId="frio-clear" /></span>}>
        <div className="table-wrap"><table className="mini" data-testid="frio-table">
          <thead><tr><th>Slot</th><th>Unit</th><th>Status</th><th>Risk color</th><th className="num">TC risk</th><th className="num">Gross acres</th><th className="num">Net acres</th><th className="num">WI</th><th className="num">Lease NRI</th><th>TenOaks wells</th><th className="num">Wells modeled</th><th className="num">Lateral (ft)</th><th>Type curve</th><th></th></tr></thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.info.id} data-frio-unit={r.info.id} className={isOut(r.slot.slotId) ? "excluded" : undefined}>
                <td className="num">{r.slot.slotId}</td><td>{r.info.id}<div className="muted">{frioUnitTypeLabel(r.info.unitType)} · {r.info.operator || "operator not filed"}{isOut(r.slot.slotId) && <> · <b data-frio-excluded={r.info.id}>not included</b></>}</div></td>
                <td data-frio-status={r.info.id}><Select value={r.status} options={STATUS_OPTIONS} onChange={(v: FrioStatus) => dispatch({ type: "FRIO_SET_STATUS", unitId: r.info.id, status: v })} width={118} /></td>
                <td data-frio-color={r.info.id}>{(() => { const c = state.ui.frio.riskColors[r.info.id]; return c ? <><span className={`risk-swatch ${c}`} aria-hidden="true" />{RISK_COLOR_LABELS[c]}</> : <span className="muted">none</span>; })()}</td>
                <td className="num" data-frio-tcrisk={r.info.id}>{fmtPct(r.slot.tcRisk, 0)}</td>
                <td className="num">{fmtNumber(r.slot.unitAcres, 2)}</td><td className="num">{fmtNumber(r.slot.netAcres, 4)}</td>
                <td className="num">{fmtPct(r.wi, 3)}</td><td className="num">{fmtPct(r.slot.netRevenueInterest, 2)}</td>
                <td className="muted">{wellMix(r)}</td>
                <td className="num" data-frio-wells={r.info.id}>{fmtNumber(r.slot.grossWells, 1, "", "", false)}</td>
                <td className="num">{fmtNumber(r.slot.lateralLength, 0)}</td>
                <td data-frio-tc={r.info.id}><Select value={r.slot.tcName} options={curveOptions} onChange={(v) => setCurve(r.slot.slotId, v)} width={190} /></td>
                <td><button className="link" onClick={() => dispatch({ type: "FRIO_REMOVE", unitId: r.info.id })} aria-label={`Remove ${r.info.id}`}>Remove</button></td>
              </tr>
            ))}
          </tbody>
        </table></div>
      </Section>
    </>
  );
}
