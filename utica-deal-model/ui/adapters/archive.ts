/**
 * Archived deals: named snapshots of the model inputs, kept in the artifact's
 * shared `db` store (published-page contract 0.2.52) so they survive reloads,
 * devices and republishes. One document per deal in `archived_deals`, keyed by
 * a slug of the opportunity name, so archiving the same name again replaces it.
 *
 * The store is an interface so tests (and any view without the runtime) can
 * supply their own; `resolveArchiveStore()` returns null where `db` is not
 * available, and the tab says so instead of offering buttons that cannot work.
 */
import type { ModelInputs, UiState } from "../state/types";
import { STATE_SCHEMA_VERSION } from "../state/types";
import { defaultInputs, defaultSlot, defaultTrade, defaultFrio, nextMonthStartIso } from "../state/defaults";
import type { PriceDeck } from "../../engine/index";

export const ARCHIVE_COLLECTION = "archived_deals";

export interface ArchivedDeal {
  id: string;
  name: string;
  savedAt: string;
  schemaVersion: string;
  inputs: ModelInputs;
  /** `trade` is absent on deals archived before the Acreage Trade tab, `frio` on deals archived before Frio unit tagging. */
  ui: Pick<UiState, "includeSlot" | "chartWindow"> & { trade?: UiState["trade"]; frio?: UiState["frio"] };
}

export interface ArchiveStore {
  /** Calls `next` with every archived deal, newest first, now and on every change. Returns an unsubscribe. */
  subscribe(next: (deals: ArchivedDeal[]) => void, error: (code: string) => void): () => void;
  save(deal: ArchivedDeal): Promise<void>;
  remove(id: string): Promise<void>;
}

/** Document id for a deal name: lowercase letters, digits and dashes (the db path grammar allows these). */
export function archiveId(name: string): string {
  return name.trim().toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 120);
}

export function makeArchivedDeal(name: string, inputs: ModelInputs, ui: Pick<UiState, "includeSlot" | "chartWindow"> & { trade?: UiState["trade"]; frio?: UiState["frio"] }, now = new Date()): ArchivedDeal {
  return { id: archiveId(name), name: name.trim(), savedAt: now.toISOString(), schemaVersion: STATE_SCHEMA_VERSION,
    inputs: JSON.parse(JSON.stringify(inputs)), ui: { includeSlot: { ...ui.includeSlot }, chartWindow: ui.chartWindow, ...(ui.trade ? { trade: JSON.parse(JSON.stringify(ui.trade)) } : {}), ...(ui.frio ? { frio: JSON.parse(JSON.stringify(ui.frio)) } : {}) } };
}

/** The trade setup to load from an archived deal: today's defaults for anything it did not save. */
export function tradeFromArchive(d: ArchivedDeal): UiState["trade"] {
  return { ...defaultTrade(), ...(d.ui.trade ?? {}) };
}

/** The Frio setup to load from an archived deal: today's defaults for anything it did not save. */
export function frioFromArchive(d: ArchivedDeal): UiState["frio"] {
  return { ...defaultFrio(), ...(d.ui.frio ?? {}) };
}

/**
 * Inputs to load from an archived deal. Fields the model gained after the deal
 * was saved take today's defaults; every field the deal saved is kept as saved.
 */
export function inputsFromArchive(d: ArchivedDeal, deck: PriceDeck | null): ModelInputs {
  const base = defaultInputs(deck, 0);
  const spud = nextMonthStartIso();
  return {
    // A deal saved before the split gas and NGL fees has a gas diff that includes GP&T: it keeps the original method.
    deal: { ...base.deal, gasCostMethod: "combined_diff", ...d.inputs.deal },
    slots: d.inputs.slots.map((s) => ({ ...defaultSlot(s.slotId, spud), ...s })),
  };
}

function asDeal(id: string, body: Record<string, unknown> | undefined): ArchivedDeal | null {
  if (!body) return null;
  const inputs = body.inputs as ModelInputs | undefined;
  if (typeof body.name !== "string" || !inputs?.deal || !Array.isArray(inputs.slots)) return null;
  const ui = (body.ui ?? {}) as Partial<ArchivedDeal["ui"]>;
  return { id, name: body.name, savedAt: String(body.savedAt ?? ""), schemaVersion: String(body.schemaVersion ?? ""), inputs,
    ui: { includeSlot: ui.includeSlot ?? {}, chartWindow: (ui.chartWindow ?? "10Y") as UiState["chartWindow"], ...(ui.trade ? { trade: ui.trade } : {}), ...(ui.frio ? { frio: ui.frio } : {}) } };
}

type DbNs = { collection(path: string): any; doc(path: string): any };

/** The real store over the runtime's `db` namespace. */
export function dbArchiveStore(db: DbNs): ArchiveStore {
  const col = () => db.collection(ARCHIVE_COLLECTION);
  return {
    subscribe(next, error) {
      return col().orderBy("savedAt", "desc").onSnapshot(
        (snap: any) => next(snap.docs.map((d: any) => asDeal(d.id, d.data())).filter((x: ArchivedDeal | null): x is ArchivedDeal => x !== null)),
        (e: any) => error(String(e?.code ?? "unavailable")));
    },
    async save(deal) {
      const { id, ...body } = deal;
      await col().doc(id).set(body as unknown as Record<string, unknown>);
    },
    async remove(id) { await col().doc(id).delete(); },
  };
}

let pending: Promise<ArchiveStore | null> | null = null;
/** Resolves once per page; a missing runtime is never cached, so a later-arriving runtime is still picked up. */
export function resolveArchiveStore(): Promise<ArchiveStore | null> {
  const c = (globalThis as any).claude;
  if (!c || typeof c.use !== "function") return Promise.resolve(null);
  if (!pending) {
    pending = Promise.resolve(c.use("db")).then((ns: any) => (ns && typeof ns.collection === "function" ? dbArchiveStore(ns) : null)).catch(() => null);
  }
  return pending;
}

/** Plain-language message for a store error code. */
export function archiveErrorText(code: string, action: "save" | "delete" | "list"): string {
  if (code === "invalid_argument" && action !== "list") return `You can open archived deals but your access to this page does not allow you to ${action} them.`;
  if (code === "quota_exceeded") return "The archive is full. Delete some archived deals, then try again.";
  if (code === "resource_exhausted") return "Too many requests just now. Wait a moment and try again.";
  if (code === "revoked") return "Access to the archive ended for this page. Reload to try again.";
  return action === "list" ? "The archive could not be read. Reload the page to try again." : `The deal could not be ${action === "save" ? "saved" : "deleted"}. Try again in a moment.`;
}
