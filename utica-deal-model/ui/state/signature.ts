import type { ModelInputs, UiState } from "./types";

/** Fields on a slot that are UI labels or groupings only: never engine inputs, so changing one never marks results stale. */
const LABEL_KEYS = new Set(["slotName", "tradePackageId", "frioUnitId", "frioStatus"]);

/** Stable string hash (FNV-1a) of the engine inputs plus the include flags; sensitivity toggles are excluded like SENSITIVITY_ONLY_INPUT_KEYS, and slot names and trade packages (labels only) are excluded so a rename never marks results stale. */
export function inputSignature(inputs: ModelInputs, includeSlot: UiState["includeSlot"]): string {
  return hashString(JSON.stringify({ inputs, includeSlot }, (k, v) => (LABEL_KEYS.has(k) ? undefined : typeof v === "number" && Number.isNaN(v) ? "NaN" : v)));
}

/** FNV-1a of a string plus its length, as hex. */
export function hashString(json: string): string {
  let h = 0x811c9dc5;
  for (let i = 0; i < json.length; i++) { h ^= json.charCodeAt(i); h = Math.imul(h, 0x01000193) >>> 0; }
  return h.toString(16).padStart(8, "0") + json.length.toString(16);
}
