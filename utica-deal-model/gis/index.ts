/** Public surface of the GIS library (framework-free). UI code imports only from here. */
export type * from "./layers/types";
export type { Feature, FeatureCollection, Geometry, Position } from "./layers/geojsonTypes";
export { LAYER_REGISTRY, REFERENCE_LAYERS, OPTIONAL_LAYERS, PHASE_ORDER, UNIT_STATUS_ORDER, UNIT_STATUS_LABELS, OPERATOR_ALIASES, getLayer, layersInDrawOrder, styleTokens, validateRegistry, phaseOf, regionOf, unitStatusLabel, operatorOf, OPERATOR_NOT_FILED, drillingUnitTitle, GEO_ZONE_ORDER, GEO_ZONE_LABELS, zoneLabel, geoRiskLabel, FRIO_STATUS_ORDER, FRIO_ATTRIBUTE_LABELS, frioStatusLabel, FRIO_UNIT_TYPE_ORDER, frioUnitTypeLabel, FRIO_RESCAT_ORDER, frioRescatLabel, FRIO_UNIT_ATTRIBUTE_LABELS, FRIO_WELL_ATTRIBUTE_LABELS, frioWellMix, FRIO_EXP_YEARS, frioExpiryByYear, frioPdpOption, frioPdpLabel, frioUnitSplit, frioUnitSplitText, dcPerFt, lateralFt, hearingDate, dcBand, DC_BANDS, type ManifestLike } from "./layers/registry";
export { LayerStore, type LayerStatus, type StoreListener } from "./data/layerStore";
export { loadLayer, indexCollection, resolveSourceUrl, LayerLoadError, type FetchLike } from "./data/loaders";
export { bboxOfCollection, bboxOfGeometry, unionBbox, padBbox, bboxWithin, labelAnchor, pointInGeometry, validateCollection, featureId, OHIO_REGION_BBOX, type Bbox, type ValidationIssue } from "./geo/geometry";
export { hitTest, distanceToLines, pixelToleranceDeg, type Hit } from "./geo/hitTest";
export { placeLabels, estimateLabelSize, type LabelCandidate, type Viewport } from "./geo/labels";
export type { MapAdapter, MapAdapterEvents, MapAdapterFactory, MapView, Selection, TintGroup } from "./map/MapAdapter";
export { createLeafletAdapter, LeafletAdapter, escapeHtml } from "./map/leafletAdapter";
export { ensureLeaflet, LEAFLET_VERSION, LEAFLET_SCRIPT_URLS } from "./map/leafletLoader";
export { legendFor, styleForFeature, classKey, cssTokenResolver, type LegendEntry, type TokenResolver } from "./map/style";
export { formatValue, fieldValue, popupSection, popupHtml, attributesCsv, type PopupSection } from "./format";
export { toggleUnitId, unitAnalysisRows, unitAnalysisSummary, type UnitAnalysisRow, type UnitAnalysisSummary } from "./unitSelection";
export { buildUnitIndex, searchUnits, normalizeQuery, operatorOptions, filterUnitsByOperators, MIN_QUERY, DEFAULT_LIMIT, type SearchEntry, type SearchHit, type OperatorOption } from "./search";
export { setTcCurveStats, tcCurveStats, curveForTcNumber, type TcCurveStats } from "./tcCurves";
export { filterValue, filterOptions, optionLabel, applyLayerFilters, activeFilterCount, layerTotals, formatTotal, yearOf, type FilterSelection, type FilterOption } from "./filters";
export { frioUnitInfo, type FrioUnitInfo, type FrioWellCounts } from "./frioUnits";
