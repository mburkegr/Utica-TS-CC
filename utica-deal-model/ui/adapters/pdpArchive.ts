/**
 * Archived PDP packages: a named PDP setup (its wells, their monthly volumes,
 * and the cost and discounting assumptions on the PDP tab), kept in the
 * artifact's shared `db` store beside the archived deals, so a package such as
 * FRIO survives reloads, devices and republishes.
 *
 * A package's volumes outgrow one db document (each is capped at 256 KiB; 71
 * wells of 40-year forecasts is about 470 KB), so a package is stored as:
 *   archived_pdp/<id>                 header: name, setup, and each well's name,
 *                                     WI, NRI, first month and month count
 *   archived_pdp/<id>/volumes/<n>     the wells' monthly oil and gas, in chunks
 *                                     of about 180 KB, each stamped with the
 *                                     save it belongs to
 * The list reads only the headers. Saving writes the chunks first and the
 * header last, then deletes chunks a previous, larger save left behind;
 * opening checks every chunk carries the header's save stamp, so a package
 * caught mid-save is refused rather than loaded half old, half new.
 */
import type { PdpSetup, PdpWellRow } from "../state/types";
import { STATE_SCHEMA_VERSION } from "../state/types";
import { defaultPdp } from "../state/defaults";
import { archiveId } from "./archive";

export const PDP_ARCHIVE_COLLECTION = "archived_pdp";
const VOLUMES = "volumes";
/** Target serialized size of one volumes chunk, well under the 256 KiB document cap. */
export const PDP_CHUNK_BYTES = 180_000;
const DOC_LIMIT_BYTES = 250_000;

export interface PdpWellMeta { id: string; name: string; wi: number; nri: number; start: string; months: number; feeProfileId?: string; nglProfileId?: string }
export interface ArchivedPdpSummary {
  id: string;
  name: string;
  savedAt: string;
  schemaVersion: string;
  saveId: string;
  chunks: number;
  /** The setup without its wells. */
  setup: Omit<PdpSetup, "wells" | "name">;
  wells: PdpWellMeta[];
}
interface VolumeChunk { saveId: string; index: number; wells: { id: string; oil: number[]; gas: number[] }[] }

export interface PdpArchiveStore {
  /** Calls `next` with every archived package, newest first, now and on every change. Returns an unsubscribe. */
  subscribe(next: (pkgs: ArchivedPdpSummary[]) => void, error: (code: string) => void): () => void;
  save(name: string, setup: PdpSetup, now?: Date): Promise<void>;
  /** The full setup of an archived package, volumes included. Rejects `{ code: "incomplete" }` when its volumes don't match its header. */
  open(pkg: ArchivedPdpSummary): Promise<PdpSetup>;
  remove(pkg: ArchivedPdpSummary): Promise<void>;
}

const bytes = (x: unknown) => new TextEncoder().encode(JSON.stringify(x)).length;

/** The header and volume chunks for a setup; throws a plain-language Error when a piece cannot fit a db document. */
export function packPdp(name: string, setup: PdpSetup, saveId: string, now: Date): { header: Omit<ArchivedPdpSummary, "id">; chunks: VolumeChunk[] } {
  const { wells, name: _n, ...rest } = setup;
  const chunks: VolumeChunk[] = [];
  let cur: VolumeChunk | null = null, size = 0;
  for (const w of wells) {
    const v = { id: w.id, oil: w.oil, gas: w.gas };
    const b = bytes(v);
    if (b > PDP_CHUNK_BYTES) throw new Error(`${w.name} has too many months to archive (${Math.round(b / 1000)} KB of volumes).`);
    if (!cur || size + b > PDP_CHUNK_BYTES) { cur = { saveId, index: chunks.length, wells: [] }; chunks.push(cur); size = 0; }
    cur.wells.push(v); size += b + 1;
  }
  const header = { name: name.trim(), savedAt: now.toISOString(), schemaVersion: STATE_SCHEMA_VERSION, saveId, chunks: chunks.length,
    setup: JSON.parse(JSON.stringify(rest)), wells: wells.map((w) => ({ id: w.id, name: w.name, wi: w.wi, nri: w.nri, start: w.start, months: w.oil.length,
      ...(w.feeProfileId ? { feeProfileId: w.feeProfileId } : {}), ...(w.nglProfileId ? { nglProfileId: w.nglProfileId } : {}) })) };
  if (bytes(header) > DOC_LIMIT_BYTES) throw new Error("This package has too many wells to archive as one package. Split it into smaller packages.");
  return { header, chunks };
}

/** Rebuilds the setup from a header and its chunks; throws `{ code: "incomplete" }` when they don't belong together. */
export function unpackPdp(pkg: ArchivedPdpSummary, chunks: VolumeChunk[]): PdpSetup {
  const mine = chunks.filter((c) => c.saveId === pkg.saveId);
  const vols = new Map<string, { oil: number[]; gas: number[] }>();
  for (let i = 0; i < pkg.chunks; i++) {
    const c = mine.find((x) => x.index === i);
    if (!c) throw { code: "incomplete" };
    for (const w of c.wells) vols.set(w.id, w);
  }
  const wells: PdpWellRow[] = pkg.wells.map((m) => {
    const v = vols.get(m.id);
    if (!v || v.oil.length !== m.months || v.gas.length !== m.months) throw { code: "incomplete" };
    return { id: m.id, name: m.name, wi: m.wi, nri: m.nri, start: m.start, oil: [...v.oil], gas: [...v.gas],
      ...(m.feeProfileId ? { feeProfileId: m.feeProfileId } : {}), ...(m.nglProfileId ? { nglProfileId: m.nglProfileId } : {}) };
  });
  return { ...defaultPdp(), ...pkg.setup, name: pkg.name, wells };
}

function asSummary(id: string, b: Record<string, unknown> | undefined): ArchivedPdpSummary | null {
  if (!b || typeof b.name !== "string" || typeof b.saveId !== "string" || typeof b.chunks !== "number" || !Array.isArray(b.wells) || typeof b.setup !== "object" || !b.setup) return null;
  return { id, name: b.name, savedAt: String(b.savedAt ?? ""), schemaVersion: String(b.schemaVersion ?? ""), saveId: b.saveId, chunks: b.chunks,
    setup: b.setup as ArchivedPdpSummary["setup"], wells: b.wells as PdpWellMeta[] };
}

type DbNs = { collection(path: string): any; doc(path: string): any };
const newSaveId = (now: Date) => `${now.getTime().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;

/** The real store over the runtime's `db` namespace. */
export function dbPdpArchiveStore(db: DbNs): PdpArchiveStore {
  const col = () => db.collection(PDP_ARCHIVE_COLLECTION);
  const vols = (id: string) => db.collection(`${PDP_ARCHIVE_COLLECTION}/${id}/${VOLUMES}`);
  const readChunks = async (id: string) => ((await vols(id).get()).docs as any[]).map((d) => ({ docId: d.id as string, body: d.data() as VolumeChunk | undefined }));
  return {
    subscribe(next, error) {
      return col().orderBy("savedAt", "desc").onSnapshot(
        (snap: any) => next(snap.docs.map((d: any) => asSummary(d.id, d.data())).filter((x: ArchivedPdpSummary | null): x is ArchivedPdpSummary => x !== null)),
        (e: any) => error(String(e?.code ?? "unavailable")));
    },
    async save(name, setup, now = new Date()) {
      const id = archiveId(name);
      if (!id) throw new Error("Name the package first.");
      const saveId = newSaveId(now);
      const { header, chunks } = packPdp(name, setup, saveId, now);
      for (const c of chunks) await vols(id).doc(String(c.index)).set(c as unknown as Record<string, unknown>);
      await col().doc(id).set(header as unknown as Record<string, unknown>);
      for (const c of await readChunks(id)) if (c.body?.saveId !== saveId) await vols(id).doc(c.docId).delete();
    },
    async open(pkg) {
      return unpackPdp(pkg, (await readChunks(pkg.id)).map((c) => c.body).filter((b): b is VolumeChunk => !!b && Array.isArray(b.wells)));
    },
    async remove(pkg) {
      await col().doc(pkg.id).delete();
      for (const c of await readChunks(pkg.id)) await vols(pkg.id).doc(c.docId).delete();
    },
  };
}

let pending: Promise<PdpArchiveStore | null> | null = null;
/** Resolves once per page; a missing runtime is never cached, so a later-arriving runtime is still picked up. */
export function resolvePdpArchiveStore(): Promise<PdpArchiveStore | null> {
  const c = (globalThis as any).claude;
  if (!c || typeof c.use !== "function") return Promise.resolve(null);
  if (!pending) pending = Promise.resolve(c.use("db")).then((ns: any) => (ns && typeof ns.collection === "function" ? dbPdpArchiveStore(ns) : null)).catch(() => null);
  return pending;
}

/** Plain-language message for a store error (a code, or an Error with its own message). */
export function pdpArchiveErrorText(e: unknown, action: "save" | "open" | "delete" | "list"): string {
  if (e instanceof Error && e.message) return e.message;
  const code = String((e as any)?.code ?? "");
  if (code === "incomplete") return "This package's volumes don't match its saved header; it may be being saved right now. Try again in a moment, or archive it again.";
  if (code === "invalid_argument" && (action === "save" || action === "delete")) return `You can open archived packages but your access to this page does not allow you to ${action} them.`;
  if (code === "quota_exceeded") return "The archive is full. Delete some archived packages or deals, then try again.";
  if (code === "resource_exhausted") return "Too many requests just now. Wait a moment and try again.";
  if (code === "revoked") return "Access to the archive ended for this page. Reload to try again.";
  return action === "list" ? "The PDP archive could not be read. Reload the page to try again." : `The package could not be ${action === "save" ? "saved" : action === "open" ? "opened" : "deleted"}. Try again in a moment.`;
}
