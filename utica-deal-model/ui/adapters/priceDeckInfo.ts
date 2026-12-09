/**
 * Facts about the price deck the app ships with that the engine does not carry.
 * The engine reads only the deck's rows; the as-of date (when the strip was
 * struck) sits beside them in data/price_file_library.json, written there by
 * data/scripts/build_price_deck.py from the tracked CSV.
 */
import deckJson from "../../data/price_file_library.json";

/** "2026-12-08", or null when the deck records none or the value is not an ISO date. */
export function priceDeckAsOf(json: { as_of?: unknown } = deckJson): string | null {
  const v = json.as_of;
  return typeof v === "string" && /^\d{4}-\d{2}-\d{2}$/.test(v) ? v : null;
}

/** "2026-12-08" → "12/8/26". */
export function fmtAsOfDate(iso: string): string {
  const [y, m, d] = iso.split("-");
  return `${Number(m)}/${Number(d)}/${y.slice(2)}`;
}
