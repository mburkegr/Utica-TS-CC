/** Which features of which visible layers contain a clicked point. Independent of the map library. */
import type { Feature, Geometry, Position } from "../layers/geojsonTypes";
import type { LayerData, LayerDefinition } from "../layers/types";
import { bboxContains, bboxOfGeometry, pointInGeometry, featureId } from "./geometry";

export interface Hit { def: LayerDefinition; featureId: string; feature: Feature }

/**
 * Hits ordered by selectionPriority (desc), then registry order. Polygons hit
 * when they contain the point. Lines hit when the point is within
 * `lineToleranceDeg` of them (degrees of latitude; the caller turns a pixel
 * tolerance into degrees at the current zoom); with no tolerance, lines are
 * never hit. Point layers are not selectable yet.
 */
export function hitTest(p: Position, layers: { def: LayerDefinition; data: LayerData }[], lineToleranceDeg = 0): Hit[] {
  const hits: Hit[] = [];
  for (const { def, data } of layers) {
    if (!def.selectable) continue;
    if (def.geometry === "polygon") {
      if (!bboxContains(data.bbox, p)) continue;
      data.collection.features.forEach((f, i) => {
        const fb = f.bbox as [number, number, number, number] | undefined ?? bboxOfGeometry(f.geometry);
        if (!fb || !bboxContains(fb, p)) return;
        if (pointInGeometry(p, f.geometry)) hits.push({ def, featureId: featureId(f, def.idField, i), feature: f });
      });
    } else if (def.geometry === "line" && lineToleranceDeg > 0) {
      const tol = lineToleranceDeg;
      const kx = Math.cos((p[1] * Math.PI) / 180);
      if (!bboxContains(padded(data.bbox, tol / kx, tol), p)) continue;
      const near: { hit: Hit; d: number }[] = [];
      data.collection.features.forEach((f, i) => {
        const fb = f.bbox as [number, number, number, number] | undefined ?? bboxOfGeometry(f.geometry);
        if (!fb || !bboxContains(padded(fb, tol / kx, tol), p)) return;
        const d = distanceToLines(p, f.geometry, kx);
        if (d <= tol) near.push({ hit: { def, featureId: featureId(f, def.idField, i), feature: f }, d });
      });
      // Nearest line first: laterals on one pad run side by side.
      near.sort((a, b) => a.d - b.d).forEach((n) => hits.push(n.hit));
    }
  }
  return hits.sort((a, b) => b.def.selectionPriority - a.def.selectionPriority);
}

function padded(b: [number, number, number, number], dx: number, dy: number): [number, number, number, number] {
  return [b[0] - dx, b[1] - dy, b[2] + dx, b[3] + dy];
}

/** Shortest distance from p to a line geometry, in degrees of latitude (longitude scaled by kx = cos(lat)). */
export function distanceToLines(p: Position, g: Geometry | null, kx: number): number {
  if (!g) return Infinity;
  const lines = g.type === "LineString" ? [g.coordinates] : g.type === "MultiLineString" ? g.coordinates : [];
  let best = Infinity;
  for (const line of lines) {
    for (let i = 1; i < line.length; i++) {
      const ax = line[i - 1][0] * kx, ay = line[i - 1][1], bx = line[i][0] * kx, by = line[i][1], px = p[0] * kx, py = p[1];
      const dx = bx - ax, dy = by - ay, len2 = dx * dx + dy * dy;
      const t = len2 === 0 ? 0 : Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / len2));
      best = Math.min(best, Math.hypot(px - (ax + t * dx), py - (ay + t * dy)));
    }
  }
  return best;
}

/** Degrees of latitude that `px` screen pixels cover at a web-mercator zoom level and latitude. */
export function pixelToleranceDeg(px: number, zoom: number, lat: number): number {
  return (px * 360 * Math.cos((lat * Math.PI) / 180)) / (256 * 2 ** zoom);
}
