/**
 * Frio risk colors for the page: one subscription, owned by the shell, read
 * by the GIS (to draw and set them) and the Deal Model (to apply them).
 */
import React from "react";
import { resolveFrioRiskStore, frioRiskErrorText, type FrioRiskStore, type RiskColorMap } from "../adapters/frioRisk";
import type { FrioRiskColor } from "./types";

export interface FrioRiskValue {
  /** Where colors are kept: null while resolving. */
  kind: "db" | "local" | null;
  /** False until the store has delivered its colors once; the model applies nothing before then, so a slow load never reads as "every color cleared". */
  loaded: boolean;
  colors: RiskColorMap;
  error: string | null;
  set(unitId: string, color: FrioRiskColor | null): void;
}

const EMPTY: RiskColorMap = {};

/** `store`: undefined resolves the page's db (or this browser's storage); an object is used as given (tests). */
export function useFrioRiskValue(store: FrioRiskStore | undefined): FrioRiskValue {
  const [resolved, setResolved] = React.useState<FrioRiskStore | undefined>(store);
  const [colors, setColors] = React.useState<RiskColorMap | null>(null);
  const [error, setError] = React.useState<string | null>(null);
  React.useEffect(() => {
    if (store) { setResolved(store); return; }
    let alive = true;
    resolveFrioRiskStore().then((s) => { if (alive) setResolved(s); });
    return () => { alive = false; };
  }, [store]);
  React.useEffect(() => {
    if (!resolved) return;
    return resolved.subscribe((c) => { setColors(c); setError(null); }, (code) => setError(frioRiskErrorText(code, "list")));
  }, [resolved]);
  const set = React.useCallback((unitId: string, color: FrioRiskColor | null) => {
    if (!resolved) return;
    resolved.set(unitId, color).catch((e: any) => setError(frioRiskErrorText(String(e?.code ?? ""), "save")));
  }, [resolved]);
  return React.useMemo(() => ({ kind: resolved?.kind ?? null, loaded: colors !== null, colors: colors ?? EMPTY, error, set }), [resolved, colors, error, set]);
}
