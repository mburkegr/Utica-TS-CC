/**
 * The Results "quarterly and annual" table: three years by quarter, then eight
 * years by calendar year, as one table with a split between the two.
 *
 * The quarters start at the quarter containing the model start and run at least
 * 12 quarters, finishing their last calendar year, so the annual columns start
 * the next January with nothing skipped or counted twice (a January effective
 * date gives exactly 12 quarters). Values come from the engine's own quarterly
 * and annual tables; cumulative FCF is from the model start in both.
 */
import type { DealResult, PeriodTable, PeriodMetric } from "../../engine/index";
import { buildPeriodTable, PERIOD_METRICS, monthOfYear1, monthYear } from "../../engine/index";

export const QUARTER_YEARS = 3, ANNUAL_YEARS = 8;

export function buildQuarterAnnualTable(r: DealResult): { table: PeriodTable; splitAt: number } {
  const start = r.deal.calendarStart;
  const firstQuarterOfYear = Math.floor((monthOfYear1(start) - 1) / 3);   // 0..3
  const minQuarters = QUARTER_YEARS * 4;
  const quarters = minQuarters + ((4 - ((firstQuarterOfYear + minQuarters) % 4)) % 4);
  const q = buildPeriodTable(r, "quarter", { quarters });
  const lastQuarterYear = monthYear(q.columns[q.columns.length - 1].months[0]);
  const y = buildPeriodTable(r, "year");
  const keep = y.columns.map((c, i) => ({ c, i })).filter(({ c }) => monthYear(c.months[0]) > lastQuarterYear).slice(0, ANNUAL_YEARS);
  const values = Object.fromEntries(PERIOD_METRICS.map((m) => [m, [...q.values[m], ...keep.map(({ i }) => y.values[m][i])]])) as Record<PeriodMetric, number[]>;
  return { table: { granularity: "quarter", columns: [...q.columns, ...keep.map(({ c }) => c)], values }, splitAt: q.columns.length };
}
