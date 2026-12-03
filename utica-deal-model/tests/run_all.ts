// Runs every module reconciliation in the agreed order; exits non-zero on the first failing module.
import { spawnSync } from "node:child_process";
const modules = ["price_deck.test", "type_curve_library.test", "reconcile_pricing","reconcile_ngl", "reconcile_ownership", "reconcile_well", "reconcile_layers", "reconcile_calendar", "reconcile_promote", "reconcile_returns", "reconcile_sensitivities", "sensitivity_unitized.test", "sensitivity_nri_carry.test", "carry_value.test", "reconcile_reporting", "regression_flowback_zero", "regression_ngl_profiles", "full_cycle.test", "deal_log.test", "monthly_detail.test", "carry_cost.test", "ui_boundary.test", "ui_integration.test", "ui_downloads.test", "ui_theme.test", "ui_ngl_profiles.test", "ui_pricing_inputs.test", "ui_export.test", "ui_chart_layout.test", "ui_archive.test", "ui_footnotes.test", "ui_sensitivity_generate_all.test", "ui_sensitivity_carry.test", "ui_carry_value.test", "ui_shell.test", "gis_registry.test", "gis_data.test", "gis_store.test", "gis_search.test", "gis_unit_selection.test", "gis_ui.test", "gis_tc_workbook.test"];
for (const m of modules) {
  const file = m.startsWith("ui_integration") || m.startsWith("ui_downloads") || m.startsWith("ui_ngl") || m.startsWith("ui_footnotes") || m.startsWith("ui_sensitivity") || m.startsWith("ui_shell") || m.startsWith("ui_pricing") || m.startsWith("ui_export") || m.startsWith("ui_chart") || m.startsWith("ui_archive") || m.startsWith("ui_carry") || m.startsWith("gis_ui") || m.startsWith("gis_tc_workbook") ? `tests/${m}.tsx` : `tests/${m}.ts`;
  const r = spawnSync("npx", ["tsx", file], { stdio: "inherit" });
  if (r.status !== 0) { console.error(`\nSTOP: ${m} did not reconcile; later modules not run.`); process.exit(1); }
}
console.log("\nAll modules reconciled.");
