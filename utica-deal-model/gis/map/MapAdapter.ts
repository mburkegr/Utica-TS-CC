/**
 * The seam between GIS state and the map library. The React layer talks only
 * to this interface; `leafletAdapter` implements it and tests use a fake.
 * Coordinates crossing this boundary are GeoJSON order: [lon, lat].
 */
import type { Feature, Position } from "../layers/geojsonTypes";
import type { LayerData, LayerDefinition, LayerId } from "../layers/types";
import type { Bbox } from "../geo/geometry";

export interface MapView { center: Position; zoom: number }
export interface Selection { layerId: LayerId; featureId: string }

/** Features filled in one tone by `setTinted`. */
export interface TintGroup { tone: string; features: readonly Feature[] }

export interface MapAdapterEvents {
  onClick(lonLat: Position): void;
  onViewChange(view: MapView): void;
  onReady(): void;
  onError(message: string): void;
}

export interface MapAdapter {
  /** Attach to a container. Resolves once the map library is available and the map exists. */
  mount(container: HTMLElement, opts: { view: MapView; events: MapAdapterEvents }): Promise<void>;
  destroy(): void;
  /** Call after the container becomes visible again (hidden modules do not lay out). */
  invalidateSize(): void;
  /** Show `data` for `def` (or remove the layer when `data` is null). Idempotent. */
  setLayer(def: LayerDefinition, data: LayerData | null): void;
  /** Show or hide feature labels for a layer that has a LabelSpec. Idempotent. */
  setLabels(def: LayerDefinition, data: LayerData | null): void;
  setHighlight(def: LayerDefinition | null, data: LayerData | null, sel: Selection | null): void;
  /**
   * Outline a set of features picked for analysis (independent of the single click highlight); empty clears. Idempotent.
   * Those also in `outlineOnly` get the outline without the fill, so a tint drawn under them (`setTinted`) shows through.
   */
  setMarked(features: readonly Feature[], outlineOnly?: readonly Feature[]): void;
  /**
   * Fill groups of features in a named tone, drawn under the marked outline and
   * the click highlight. Each tone reads the tokens `--gis-tint-<tone>-line` and
   * `--gis-tint-<tone>-fill`. Empty clears. Idempotent.
   */
  setTinted(groups: readonly TintGroup[]): void;
  fitBbox(bbox: Bbox, paddingPx?: number): void;
  getView(): MapView | null;
  openPopup(lonLat: Position, html: string): void;
  closePopup(): void;
  /** Re-resolve theme tokens (light/dark switch). */
  refreshTheme(): void;
}

export type MapAdapterFactory = () => MapAdapter;
