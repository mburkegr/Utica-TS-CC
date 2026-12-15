import React from "react";
import type { EngineData } from "../../engine/index";
import { App } from "../App";
import type { AppState, TabKey } from "../state/types";
import type { UnitAnalysisRow, FrioUnitInfo } from "../../gis/index";
import { setTcCurveStats } from "../../gis/index";
import { tcAreaCurveStats } from "../adapters/tcAreaCurves";
import { ModuleNav } from "./ModuleNav";
import { loadModuleChoice, saveModuleChoice, type ModuleKey } from "./moduleRegistry";
import { GisModule, type GisModuleProps } from "../gis/GisModule";
import { useFrioRiskValue } from "../state/frioRisk";
import type { FrioRiskStore } from "../adapters/frioRisk";

/**
 * Master shell. Both modules stay mounted; the inactive one is hidden so the
 * Deal Model keeps its reducer state (inputs, results, sensitivities) and the
 * GIS keeps its map instance and loaded layers across switches.
 */
export function AppShell({ data, initial, restoreDraft = true, initialModule, gis, frioRiskStore }: {
  data: EngineData; initial?: AppState; restoreDraft?: boolean; initialModule?: ModuleKey; gis?: Partial<GisModuleProps>;
  /** Test seam: where Frio risk colors are kept. Omitted, the page's db (or this browser's storage). */
  frioRiskStore?: FrioRiskStore;
}) {
  // The map's Type Curve Areas show the workbook's base lateral and EURs, from the same library the model runs on.
  React.useMemo(() => setTcCurveStats(tcAreaCurveStats(data.typeCurves)), [data.typeCurves]);
  const [module, setModule] = React.useState<ModuleKey>(() => initialModule ?? loadModuleChoice());
  const [gisOpened, setGisOpened] = React.useState(module === "gis");
  const change = (k: ModuleKey) => { setModule(k); saveModuleChoice(k); if (k === "gis") setGisOpened(true); };
  const nav = <ModuleNav active={module} onChange={change} />;
  // Units picked on the GIS map. The shell owns the ids so the Deal Model's Unit
  // Analysis tab can remove them; the GIS joins the rows because it holds the layers.
  // Session only: the rows need the unit layers, which load when the GIS opens.
  const [unitIds, setUnitIds] = React.useState<string[]>([]);
  const [unitRows, setUnitRows] = React.useState<UnitAnalysisRow[]>([]);
  const [focusTab, setFocusTab] = React.useState<{ tab: TabKey; n: number } | null>(null);
  const openUnitAnalysis = () => { change("deal"); setFocusTab((f) => ({ tab: "units", n: (f?.n ?? 0) + 1 })); };
  // Frio units tagged on the map. Each is a slot in the Deal Model, so the model
  // owns them: the GIS sends a clicked unit's figures down, the model reports the tagged ids back up.
  const [frioIds, setFrioIds] = React.useState<string[]>([]);
  const [frioToggle, setFrioToggle] = React.useState<{ unit: FrioUnitInfo; n: number } | null>(null);
  const toggleFrioUnit = React.useCallback((unit: FrioUnitInfo) => setFrioToggle((t) => ({ unit, n: (t?.n ?? 0) + 1 })), []);
  const openFrioUnits = () => { change("deal"); setFocusTab((f) => ({ tab: "frio", n: (f?.n ?? 0) + 1 })); };
  // Frio risk colors: set on the map, applied to tagged units' slots in the model. Shared by both, so the shell holds the one subscription.
  const frioRisk = useFrioRiskValue(frioRiskStore);
  const unitAnalysis = React.useMemo(() => ({ rows: unitRows, onRemove: (id: string) => setUnitIds((ids) => ids.filter((x) => x !== id)), onClear: () => setUnitIds([]) }), [unitRows]);
  return (
    <>
      <App data={data} initial={initial} restoreDraft={restoreDraft} moduleNav={nav} hidden={module !== "deal"} unitAnalysis={unitAnalysis} focusTab={focusTab} frioToggle={frioToggle} onFrioUnitIds={setFrioIds} frioRisk={frioRisk} />
      {gisOpened && <GisModule moduleNav={nav} hidden={module !== "gis"} selectedUnits={unitIds} onSelectedUnitsChange={setUnitIds} onUnitRows={setUnitRows} onOpenUnitAnalysis={openUnitAnalysis} frioTagged={frioIds} onToggleFrioUnit={toggleFrioUnit} onOpenFrioUnits={openFrioUnits} frioColors={frioRisk.colors} onSetFrioColor={frioRisk.set} frioColorsWhere={frioRisk.kind} frioColorsError={frioRisk.error} {...gis} />}
    </>
  );
}
