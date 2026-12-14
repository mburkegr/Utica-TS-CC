import React from "react";
import { useApp } from "../state/context";
import { NumberField, Section, Row, Toggle } from "../components/fields";
import { SlotTable, type SlotColumn } from "../components/SlotTable";
import { PCT_MODE_SEV_DEFAULTS, UNIT_MODE_SEV_DEFAULTS } from "../state/defaults";

export function CostsTaxes() {
  const { state, dispatch, tcOptions } = useApp();
  const d = state.inputs.deal;
  const set = (patch: Partial<typeof d>) => dispatch({ type: "SET_DEAL", patch });
  // Both severance entry sets are kept in UI state so toggling never loses values; only the active set reaches the engine.
  const [stash, setStash] = React.useState<{ unit: { oil: number; gas: number }; pct: { oil: number; gas: number } }>({ unit: UNIT_MODE_SEV_DEFAULTS, pct: PCT_MODE_SEV_DEFAULTS });
  const switchMode = (pct: boolean) => {
    const cur = { oil: d.oilSevTax, gas: d.gasSevTax };
    const next = pct ? { ...stash, unit: cur } : { ...stash, pct: cur };
    setStash(next);
    const use = pct ? next.pct : next.unit;
    set({ useSevTaxPct: pct, oilSevTax: use.oil, gasSevTax: use.gas });
  };
  const split = d.gasCostMethod === "split_fees";
  // Switching method: slots saved before the fee fields existed get zero fees, so every column shows a number.
  const setMethod = (on: boolean) => {
    set({ gasCostMethod: on ? "split_fees" : "combined_diff" });
    if (on) for (const s of state.inputs.slots) if (s.upstreamGpFee === undefined || s.gasTransportFee === undefined)
      dispatch({ type: "SET_SLOT", slotId: s.slotId, patch: { upstreamGpFee: s.upstreamGpFee ?? 0, gasTransportFee: s.gasTransportFee ?? 0 } });
  };
  const gasCols: SlotColumn[] = split ? [
    { key: "upstreamGpFee", label: "Upstream G&P ($/WI wellhead Mcf)", kind: "number", step: 0.05, min: 0, decimals: 2, prefix: "$", help: "Gathering and processing, on WI pre-shrink gas" },
    { key: "gasOpexMcf", label: "Gas Opex ($/WI wellhead Mcf)", kind: "number", step: 0.01, min: 0, decimals: 2, prefix: "$", help: "Gas LOE, on WI pre-shrink gas" },
    { key: "gasTransportFee", label: "Gas Transport ($/WI residue Mcf)", kind: "number", step: 0.05, min: 0, decimals: 2, prefix: "$", help: "Gas transportation, on WI post-shrink (residue) gas" },
    { key: "nglOpex", label: "NGL T&F ($/WI recovered bbl)", kind: "number", step: 0.25, min: 0, decimals: 2, prefix: "$", help: "NGL transportation and fractionation, on WI recovered NGL barrels" },
  ] : [
    { key: "gasOpexMcf", label: "Gas Opex ($/residue Mcf)", kind: "number", step: 0.01, min: 0, decimals: 2, prefix: "$" },
    { key: "nglOpex", label: "NGL Opex ($/bbl, pre-recovery)", kind: "number", step: 0.05, min: 0, decimals: 2, prefix: "$" },
  ];
  const cols: SlotColumn[] = [
    { key: "tcName", label: "Type Curve", kind: "select", options: tcOptions, readOnly: true },
    { key: "oilOpexBbl", label: "Oil Opex ($/bbl)", kind: "number", step: 0.05, min: 0, decimals: 2, prefix: "$" },
    ...gasCols,
    { key: "fixedLoe", label: "Fixed LOE ($/well/mo)", kind: "number", step: 50, min: 0, decimals: 0, prefix: "$" },
    { key: "dcCosts", label: "D&C ($/ft)", kind: "number", step: 25, min: 0, decimals: 0, prefix: "$" },
    { key: "bidPerAcre", label: "$/Acre Bid", kind: "number", step: 250, min: 1, decimals: 0, prefix: "$" },
  ];
  return (
    <>
      <Section title="Gas and NGL costs" note={split
        ? "Split fees, per the gas and NGL expense flow: upstream G&P and gas LOE are charged on WI wellhead (pre-shrink) gas, gas transportation on WI residue gas, and NGL T&F on WI recovered NGL barrels. The gas diff on Pricing & NGL is basis to Henry Hub and hits price only, on NRI volumes."
        : "Combined diff (the original method): the gas diff on Pricing & NGL includes GP&T and is taken in price; gas opex is per residue Mcf and NGL opex per pre-recovery barrel. Switching to split fees: re-enter the gas diff as basis only, since G&P and transport become their own costs."}>
        <Row><Toggle label="Split G&P, transport and NGL T&F out of the gas diff" checked={split} onChange={setMethod} help="On: fees are WI costs on their own volumes. Off: the original method, gas diff includes GP&T." /></Row>
      </Section>
      <Section title="Operating costs, D&C and acquisition (per slot)" note="Variable LOE and fees apply to gross volumes and fixed LOE per gross well per month; all scale by net wells (WI). D&C = $/ft x lateral, 100% at spud. Acquisition = net acres x $/acre at the effective date.">
        <SlotTable slots={state.inputs.slots} columns={cols} include={state.ui.includeSlot} onChange={(id, patch) => dispatch({ type: "SET_SLOT", slotId: id, patch })} />
      </Section>
      <Section title="Deal-level overrides" note="When enabled, an override replaces the slot value on every included slot for the base case and sensitivities.">
        <Row>
          <Toggle label="D&C override for all slots" checked={d.useDcOverride} onChange={(v) => set({ useDcOverride: v })} />
          <NumberField label="D&C override ($/ft)" value={d.dcOverride} step={25} min={0} decimals={0} prefix="$" disabled={!d.useDcOverride} onChange={(v) => set({ dcOverride: v })} />
          <Toggle label="$/acre override for all slots" checked={d.useBidOverride} onChange={(v) => set({ useBidOverride: v })} />
          <NumberField label="$/acre override" value={d.bidOverride} step={250} min={1} decimals={0} prefix="$" disabled={!d.useBidOverride} onChange={(v) => set({ bidOverride: v })} />
        </Row>
      </Section>
      <Section title="Taxes" note="Severance has two mutually exclusive methods; only the selected one reaches the engine. NGL revenue is not subject to severance in either method. Ad valorem applies to total net revenue including NGL.">
        <Row>
          <Toggle label="Severance as % of net revenue" checked={d.useSevTaxPct} onChange={switchMode} help="Off = $/bbl and $/Mcf (gas on wellhead volume). On = whole percent of net oil and net gas revenue." />
          {d.useSevTaxPct ? (
            <><NumberField label="Oil severance (% of net oil revenue)" value={d.oilSevTax} step={0.1} min={0} decimals={3} suffix="%" onChange={(v) => set({ oilSevTax: v })} />
              <NumberField label="Gas severance (% of net gas revenue)" value={d.gasSevTax} step={0.1} min={0} decimals={3} suffix="%" onChange={(v) => set({ gasSevTax: v })} /></>
          ) : (
            <><NumberField label="Oil severance ($/bbl)" value={d.oilSevTax} step={0.01} min={0} decimals={5} prefix="$" onChange={(v) => set({ oilSevTax: v })} />
              <NumberField label="Gas severance ($/wellhead Mcf)" value={d.gasSevTax} step={0.001} min={0} decimals={5} prefix="$" onChange={(v) => set({ gasSevTax: v })} /></>
          )}
          <NumberField label="Ad valorem (decimal of net revenue)" value={d.adValTax} step={0.001} min={0} decimals={5} onChange={(v) => set({ adValTax: v })} help="0.025 = 2.5%" />
        </Row>
      </Section>
    </>
  );
}
