/**
 * Frio risk colors: green, yellow or red, set on a Frio unit from the GIS map.
 * A color is a view of the unit, not of one deal, so it is kept in the
 * artifact's shared `db` store and every viewer sees the same map.
 *
 *   frio_risk/<slug of UnitID>   { unitId, color, updatedAt }
 *
 * One document per unit, so two people coloring different units never
 * overwrite each other (db writes are last-writer-wins per document). Clearing
 * a color deletes the unit's document.
 *
 * Where `db` is not available (the file opened outside the published page),
 * colors are kept in this browser's localStorage instead, and the map says so.
 *
 * In the Deal Model each color has a TC risk factor (Frio Units tab). A tagged
 * unit's slot runs at its color's factor through the slot's ordinary `tcRisk`
 * input; see `applyRiskColors`. UI only: the engine is unchanged.
 */
import type { SlotInput } from "../../engine/index";
import type { FrioRiskColor, FrioSetup } from "../state/types";
import { archiveId } from "./archive";

export const FRIO_RISK_COLLECTION = "frio_risk";
export const RISK_COLORS: readonly FrioRiskColor[] = ["green", "yellow", "red"];
export const RISK_COLOR_LABELS: Record<FrioRiskColor, string> = { green: "Green", yellow: "Yellow", red: "Red" };
/** TC risk a tagged unit's slot runs at when it has no color, and when its color is cleared. */
export const UNCOLORED_TC_RISK = 1.0;

export const isRiskColor = (x: unknown): x is FrioRiskColor => x === "green" || x === "yellow" || x === "red";

/** Colors by UnitID. */
export type RiskColorMap = Readonly<Record<string, FrioRiskColor>>;

export interface FrioRiskStore {
  /** "db": shared with everyone who opens the page; "local": this browser only. */
  readonly kind: "db" | "local";
  /** Calls `next` with every unit's color, now and on every change. Returns an unsubscribe. */
  subscribe(next: (colors: RiskColorMap) => void, error: (code: string) => void): () => void;
  /** Sets a unit's color; null clears it. */
  set(unitId: string, color: FrioRiskColor | null, now?: Date): Promise<void>;
}

type DbNs = { collection(path: string): any };

/** The real store over the runtime's `db` namespace. */
export function dbFrioRiskStore(db: DbNs): FrioRiskStore {
  const col = () => db.collection(FRIO_RISK_COLLECTION);
  return {
    kind: "db",
    subscribe(next, error) {
      return col().onSnapshot((snap: any) => {
        const out: Record<string, FrioRiskColor> = {};
        for (const d of snap.docs) { const b = d.data(); if (b && typeof b.unitId === "string" && isRiskColor(b.color)) out[b.unitId] = b.color; }
        next(out);
      }, (e: any) => error(String(e?.code ?? "unavailable")));
    },
    async set(unitId, color, now = new Date()) {
      const ref = col().doc(archiveId(unitId));
      if (color === null) await ref.delete();
      else await ref.set({ unitId, color, updatedAt: now.toISOString() });
    },
  };
}

export const FRIO_RISK_LOCAL_KEY = "utica-frio-risk-v1";

/** Colors kept in this browser only, for a page without `db`. */
export function localFrioRiskStore(storage: Pick<Storage, "getItem" | "setItem"> | null = (globalThis as any).localStorage ?? null): FrioRiskStore {
  const listeners = new Set<(c: RiskColorMap) => void>();
  const read = (): Record<string, FrioRiskColor> => {
    try {
      const raw = JSON.parse(storage?.getItem(FRIO_RISK_LOCAL_KEY) ?? "{}");
      return Object.fromEntries(Object.entries(raw ?? {}).filter(([, c]) => isRiskColor(c))) as Record<string, FrioRiskColor>;
    } catch { return {}; }
  };
  let colors = read();
  return {
    kind: "local",
    subscribe(next) { listeners.add(next); next(colors); return () => { listeners.delete(next); }; },
    async set(unitId, color) {
      const { [unitId]: _old, ...rest } = colors;
      colors = color === null ? rest : { ...rest, [unitId]: color };
      try { storage?.setItem(FRIO_RISK_LOCAL_KEY, JSON.stringify(colors)); } catch { /* full or blocked: keep the session copy */ }
      for (const l of listeners) l(colors);
    },
  };
}

let pending: Promise<FrioRiskStore> | null = null;
/** The page's `db` store where the runtime offers one, otherwise this browser's. A missing runtime is not cached. */
export function resolveFrioRiskStore(): Promise<FrioRiskStore> {
  const c = (globalThis as any).claude;
  if (!c || typeof c.use !== "function") return Promise.resolve(localFrioRiskStore());
  if (!pending) pending = Promise.resolve(c.use("db")).then((ns: any) => (ns && typeof ns.collection === "function" ? dbFrioRiskStore(ns) : localFrioRiskStore())).catch(() => localFrioRiskStore());
  return pending;
}

/** Plain-language message for a store error code. */
export function frioRiskErrorText(code: string, action: "save" | "list"): string {
  if (code === "invalid_argument" && action === "save") return "Your access to this page does not allow you to change risk colors.";
  if (code === "quota_exceeded") return "The page's storage is full. Delete some archived deals or packages, then try again.";
  if (code === "resource_exhausted") return "Too many requests just now. Wait a moment and try again.";
  if (code === "revoked") return "Access to the page's storage ended. Reload to try again.";
  return action === "list" ? "Risk colors could not be read. Reload the page to try again." : "The risk color could not be saved. Try again in a moment.";
}

/**
 * Writes each tagged unit's color into its slot. A colored unit's slot runs at
 * its color's TC risk; a unit whose color was cleared goes back to 100%. A
 * slot whose unit never had a color keeps whatever TC risk it has, so an edit
 * made on the Development tab is not overwritten. `frio.riskColors` records
 * the color each slot was last given, which is how a clear is told apart from
 * a unit that was never colored.
 *
 * Returns the same objects when nothing changes, so applying it on every
 * render does not mark results stale.
 */
export function applyRiskColors(slots: readonly SlotInput[], frio: FrioSetup, colors: RiskColorMap): { slots: SlotInput[]; riskColors: Record<string, FrioRiskColor> } | null {
  let changed = false;
  const riskColors: Record<string, FrioRiskColor> = {};
  const next = slots.map((s) => {
    const id = s.frioUnitId;
    if (!id) return s;
    const color = colors[id], had = frio.riskColors[id];
    if (color) {
      riskColors[id] = color;
      if (had !== color) changed = true;
      const tcRisk = frio.riskFactors[color];
      if (s.tcRisk === tcRisk) return s;
      changed = true;
      return { ...s, tcRisk };
    }
    if (!had) return s;
    changed = true;
    return s.tcRisk === UNCOLORED_TC_RISK ? s : { ...s, tcRisk: UNCOLORED_TC_RISK };
  });
  // Entries for units no longer in the deal are dropped.
  if (Object.keys(frio.riskColors).some((id) => !(id in riskColors))) changed = true;
  return changed ? { slots: next, riskColors } : null;
}
