/**
 * Archive state shared by the Archive deal button (Development and Archived
 * Deals tabs) and the Archived Deals list: one subscription per page.
 */
import React from "react";
import { resolveArchiveStore, archiveErrorText, type ArchiveStore, type ArchivedDeal } from "../adapters/archive";

export interface ArchiveValue {
  /** null while resolving, false where this view has no archive store. */
  available: boolean | null;
  deals: ArchivedDeal[];
  listError: string | null;
  save(deal: ArchivedDeal): Promise<string | null>;
  remove(id: string): Promise<string | null>;
}

const NONE: ArchiveValue = { available: false, deals: [], listError: null, save: async () => "Archive is not available.", remove: async () => "Archive is not available." };
export const ArchiveContext = React.createContext<ArchiveValue>(NONE);
export const useArchive = () => React.useContext(ArchiveContext);

/** `store`: undefined resolves the page runtime's `db`; null means no archive; an object is used as given (tests). */
export function useArchiveValue(store: ArchiveStore | null | undefined): ArchiveValue {
  const [resolved, setResolved] = React.useState<ArchiveStore | null | undefined>(store === undefined ? undefined : store);
  const [deals, setDeals] = React.useState<ArchivedDeal[]>([]);
  const [listError, setListError] = React.useState<string | null>(null);
  React.useEffect(() => {
    if (store !== undefined) { setResolved(store); return; }
    let alive = true;
    resolveArchiveStore().then((s) => { if (alive) setResolved(s); });
    return () => { alive = false; };
  }, [store]);
  React.useEffect(() => {
    if (!resolved) return;
    setListError(null);
    return resolved.subscribe((d) => { setDeals(d); setListError(null); }, (code) => setListError(archiveErrorText(code, "list")));
  }, [resolved]);
  return React.useMemo<ArchiveValue>(() => ({
    available: resolved === undefined ? null : resolved !== null,
    deals, listError,
    save: async (deal) => { if (!resolved) return NONE.save(deal); try { await resolved.save(deal); return null; } catch (e: any) { return archiveErrorText(String(e?.code ?? ""), "save"); } },
    remove: async (id) => { if (!resolved) return NONE.remove(id); try { await resolved.remove(id); return null; } catch (e: any) { return archiveErrorText(String(e?.code ?? ""), "delete"); } },
  }), [resolved, deals, listError]);
}
