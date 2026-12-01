import React from "react";
import { useApp } from "../state/context";
import { Section, Row, Select } from "../components/fields";
import { ProductionChart, CumulativeFcfChart } from "./TimeCharts";
import { productionSeries, cumulativeFcfSeries, windowSeries } from "../../engine/index";
import type { DealResult, DisplayWindow } from "../../engine/index";
import type { ChartWindowKey, UiState } from "../state/types";

function windowFor(key: ChartWindowKey, r: DealResult): DisplayWindow {
  const years = key === "5Y" ? 5 : key === "10Y" ? 10 : key === "20Y" ? 20 : null;
  return years === null ? {} : { endMonth: r.deal.calendarStart + years * 12 - 1 };
}

/** The cumulative FCF and production series as drawn, for the chart section and the email export. */
export function dealChartProps(r: DealResult, ui: Pick<UiState, "chartWindow" | "productionView">) {
  const win = windowFor(ui.chartWindow, r);
  return {
    cum: { series: windowSeries(cumulativeFcfSeries(r), win), paybackDay: r.payback.paybackDayNumber, paybackYears: r.payback.paybackYears,
      spuds: r.promote.slots.map((sf) => ({ month: sf.spudMonth, grossWells: sf.constants.grossWells })) },
    prod: { series: windowSeries(productionSeries(r), win), view: ui.productionView },
  };
}

/** Cumulative free cash flow and net production for the last run, with the display window and production view controls. */
export function DealCharts({ r }: { r: DealResult }) {
  const { state, dispatch } = useApp();
  const p = React.useMemo(() => dealChartProps(r, state.ui), [r, state.ui.chartWindow, state.ui.productionView]);
  return (
    <Section title="Cash flow and production" right={<Row>
      <Select label="Display window" value={state.ui.chartWindow} options={[{ value: "5Y", label: "5 years" }, { value: "10Y", label: "10 years" }, { value: "20Y", label: "20 years" }, { value: "FULL", label: "Full life" }]} onChange={(v) => dispatch({ type: "SET_UI", patch: { chartWindow: v } })} />
      <Select label="Production view" value={state.ui.productionView} options={[{ value: "stacked", label: "Stacked Mcfe/d" }, { value: "split", label: "Stream split" }]} onChange={(v) => dispatch({ type: "SET_UI", patch: { productionView: v } })} />
    </Row>} note="The display window only changes what is drawn. Payback, IRR, MOIC and the tables always use the full modeled life.">
      <CumulativeFcfChart {...p.cum} />
      <ProductionChart {...p.prod} />
    </Section>
  );
}
