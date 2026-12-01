import React from "react";
import { useApp } from "../state/context";
import { NumberField, Section, Row, Toggle, Banner } from "../components/fields";
import { SlotTable, type SlotColumn } from "../components/SlotTable";
import { prepareRun } from "../adapters/prepareRun";
import { fmtMonth, fmtPct } from "../format/format";
import { monthToIso } from "../../engine/index";

export function CarryDale() {
  const { state, dispatch, tcOptions } = useApp();
  const d = state.inputs.deal;
  const set = (patch: Partial<typeof d>) => dispatch({ type: "SET_DEAL", patch });
  const cols: SlotColumn[] = [
    { key: "tcName", label: "Type Curve", kind: "select", options: tcOptions, readOnly: true },
    { key: "carryEnabled", label: "Carry", kind: "bool", help: "This slot has a carry; choose its structure in Carry type" },
    { key: "carryType", label: "Carry type", kind: "select", placeholder: null, fallback: "wi_given_up",
      options: [{ value: "cost", label: "Cost carry: keep WI, pay seller's D&C" }, { value: "wi_given_up", label: "WI given up (earning / farmout)" }],
      help: "Cost carry (the usual structure): we keep our full WI and also pay the carry % of the seller's D&C share. WI given up: we pay D&C at our full WI and give up the carry % of our WI from first production." },
    { key: "carryWiReversionPct", label: "Carry %", kind: "number", step: 1, min: 0, max: 100, decimals: 1, suffix: "%",
      help: "Cost carry: the share of the seller's D&C we pay (100 = all of it). WI given up: the share of our post-Dale WI given to the carried party (20 keeps 80% of our WI)." },
    { key: "sellerNetAcres", label: "Seller net acres (cost carry)", kind: "number", step: 1, min: 0, decimals: 2, fallback: 0,
      help: "The seller's retained net acres in the unit. Its WI is these acres / unit acres x % unitized; the carry % of that WI's D&C is ours to pay." },
    { key: "dalePromote", label: "Dale", kind: "bool", help: "Include this slot in its Dale payout group" },
    { key: "daleUnitId", label: "Dale Unit", kind: "text", help: "Physical unit id; only one first-well flag per unit" },
    { key: "dalePayoutGroup", label: "Payout Group", kind: "text", help: "Pool id when several units share one payout test" },
    { key: "daleFirstWellCarry", label: "Dale 1st Well", kind: "bool", help: "Adds D&C for Dale's initial interest on one gross well in this unit" },
  ];
  const errors = prepareRun(state.inputs, state.ui).errors.filter((e) => /Dale|carry/i.test(e));
  const promote = state.results.base?.promote;
  return (
    <>
      <Section title="Carry and Dale eligibility (per slot)" note="Two carry structures. Cost carry (the usual one): we keep the full WI from our net acres and also pay the carry % of the seller's D&C share, so our D&C share is our WI plus that part of the seller's WI, while revenue, LOE and taxes stay at our WI x lease NRI. Example: 80 of 640 acres is 12.5% WI; carrying 50% of a seller keeping 80 acres means paying 18.75% of D&C for 12.5% WI. WI given up (earning / farmout): we pay D&C at our full WI and give up the carry % of our WI from first production. Both are straight carries on D&C for every well in the slot. Dale's initial interest comes off our WI first; the Dale first-well carry and back-in are separate.">
        <SlotTable slots={state.inputs.slots} columns={cols} include={state.ui.includeSlot} onChange={(id, patch) => dispatch({ type: "SET_SLOT", slotId: id, patch })} />
        {errors.map((e, i) => <Banner key={i} kind="warn">{e}</Banner>)}
      </Section>
      <Section title="Deal-level carry and Dale settings" note="Dale eligibility and the first-well carry are set per slot in the table above; there is no deal-level eligibility override, so a slot is only Dale-eligible when its row says so.">
        <Row>
          <Toggle label="Carry override: same carry % on every slot" checked={d.useCarryOverride} onChange={(v) => set({ useCarryOverride: v })} />
          <NumberField label="Carry override (%)" value={d.carryOverridePct} step={1} min={0} max={100} decimals={1} suffix="%" disabled={!d.useCarryOverride} onChange={(v) => set({ carryOverridePct: v })} />
        </Row>
        <Row>
          <NumberField label="Initial Dale lease interest (% of WI)" value={d.daleInitialInterestPct} step={0.25} min={0} max={99} decimals={2} suffix="%" onChange={(v) => set({ daleInitialInterestPct: v })} />
          <NumberField label="Additional WI given up at payout (%)" value={d.promoteWiReversionPct} step={0.25} min={0} max={100} decimals={2} suffix="%" onChange={(v) => set({ promoteWiReversionPct: v })} />
          <NumberField label="Dale payout multiple" value={d.promoteMultiple} step={0.05} min={0.01} decimals={2} suffix="x" onChange={(v) => set({ promoteMultiple: v })} help="Cumulative positive OCF / (acquisition + funded D&C incl. first-well carry), per payout group" />
        </Row>
      </Section>
      {promote?.enabled && (
        <Section title="Payout groups (last run)">
          <div className="table-wrap"><table className="mini"><thead><tr><th>Group</th><th>Hurdle reached</th><th>Back-in effective</th><th>Final multiple</th></tr></thead>
            <tbody>{[...new Set(promote.schedule.map((r) => r.payoutGroup))].map((g) => { const rows = promote.schedule.filter((r) => r.payoutGroup === g); const last = rows[rows.length - 1]; return <tr key={g}><td>{g}</td><td>{last.hurdleDate === null ? "never" : fmtMonth(monthToIso(last.hurdleDate))}</td><td>{last.effectiveDate === null ? "never" : fmtMonth(monthToIso(last.effectiveDate))}</td><td className="num">{last.runningMultiple.toFixed(2)}x</td></tr>; })}</tbody></table></div>
          <p className="muted">Back-in transfers {fmtPct(state.results.base!.settings.promoteWiReversionPct, 2)} of each party's then-current WI the month after the hurdle month, permanently.</p>
        </Section>
      )}
    </>
  );
}
