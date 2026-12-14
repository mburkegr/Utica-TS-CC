/**
 * The PDP archive for the PDP Valuation tab. App supplies the store (tests pass
 * their own; the published page resolves its `db`); the tab subscribes to the
 * package list only while it is open.
 */
import React from "react";
import { resolvePdpArchiveStore, pdpArchiveErrorText, type PdpArchiveStore, type ArchivedPdpSummary } from "../adapters/pdpArchive";
import type { PdpSetup } from "./types";

/** undefined: resolve the page runtime's db; null: no archive; an object: used as given. */
export const PdpArchiveStoreContext = React.createContext<PdpArchiveStore | null | undefined>(undefined);

export interface PdpArchiveValue {
  /** null while resolving, false where this view has no archive store. */
  available: boolean | null;
  packages: ArchivedPdpSummary[];
  listError: string | null;
  save(name: string, setup: PdpSetup): Promise<string | null>;
  open(pkg: ArchivedPdpSummary): Promise<{ setup: PdpSetup } | { error: string }>;
  remove(pkg: ArchivedPdpSummary): Promise<string | null>;
}

export function usePdpArchive(): PdpArchiveValue {
  const given = React.useContext(PdpArchiveStoreContext);
  const [store, setStore] = React.useState<PdpArchiveStore | null | undefined>(given);
  const [packages, setPackages] = React.useState<ArchivedPdpSummary[]>([]);
  const [listError, setListError] = React.useState<string | null>(null);
  React.useEffect(() => {
    if (given !== undefined) { setStore(given); return; }
    let alive = true;
    resolvePdpArchiveStore().then((s) => { if (alive) setStore(s); });
    return () => { alive = false; };
  }, [given]);
  React.useEffect(() => {
    if (!store) return;
    setListError(null);
    return store.subscribe((p) => { setPackages(p); setListError(null); }, (code) => setListError(pdpArchiveErrorText({ code }, "list")));
  }, [store]);
  return React.useMemo<PdpArchiveValue>(() => {
    const none = "The PDP archive is not available in this view.";
    return {
      available: store === undefined ? null : store !== null, packages, listError,
      save: async (name, setup) => { if (!store) return none; try { await store.save(name, setup); return null; } catch (e) { return pdpArchiveErrorText(e, "save"); } },
      open: async (pkg) => { if (!store) return { error: none }; try { return { setup: await store.open(pkg) }; } catch (e) { return { error: pdpArchiveErrorText(e, "open") }; } },
      remove: async (pkg) => { if (!store) return none; try { await store.remove(pkg); return null; } catch (e) { return pdpArchiveErrorText(e, "delete"); } },
    };
  }, [store, packages, listError]);
}
