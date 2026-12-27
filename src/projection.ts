export interface Point2D {
  x: number;
  y: number;
}

export interface LatLng {
  lat: number;
  lng: number;
}

export interface SpiderfyOffset {
  dx: number;
  dy: number;
}

export interface CircleSpiderfyOptions {
  /** Minimum circle radius in pixels for 3+ points (default: 32). */
  minRadius?: number;
  /** Target arc separation between adjacent pins in pixels (default: 42). */
  separation?: number;
  /** Horizontal offset (+/-) in pixels when exactly 2 pins overlap (default: 28). */
  pairOffset?: number;
}

export const TILE_SIZE = 256;
export const MAX_LAT = 85.05112877980659;

/**
 * Projects WGS84 longitude to Web Mercator world X coordinate at zoom 0 (`[0, 256]`).
 */
export function worldX(lng: number): number {
  return ((lng + 180) / 360) * TILE_SIZE;
}

/**
 * Projects WGS84 latitude to Web Mercator world Y coordinate at zoom 0 (`[0, 256]`).
 * Clamps latitudes outside `[-MAX_LAT, MAX_LAT]`.
 */
export function worldY(lat: number): number {
  const clampedLat = lat < -MAX_LAT ? -MAX_LAT : lat > MAX_LAT ? MAX_LAT : lat;
  const sinLat = Math.sin((clampedLat * Math.PI) / 180);
  return (0.5 - Math.log((1 + sinLat) / (1 - sinLat)) / (4 * Math.PI)) * TILE_SIZE;
}

/**
 * Projects WGS84 `(lat, lng)` to Web Mercator world coordinates at zoom 0 (`[0, 256]`).
 */
export function latLngToWorld(lat: number, lng: number): Point2D {
  return { x: worldX(lng), y: worldY(lat) };
}

/**
 * Unprojects Web Mercator world X (`[0, 256]`) back to WGS84 longitude.
 */
export function worldToLng(wx: number): number {
  return (wx / TILE_SIZE) * 360 - 180;
}

/**
 * Unprojects Web Mercator world Y (`[0, 256]`) back to WGS84 latitude.
 */
export function worldToLat(wy: number): number {
  const y = 0.5 - wy / TILE_SIZE;
  return (Math.atan(Math.sinh(y * 2 * Math.PI)) * 180) / Math.PI;
}

/**
 * Unprojects Web Mercator world coordinates `(wx, wy)` at zoom 0 back to WGS84 `{ lat, lng }`.
 */
export function worldToLatLng(wx: number, wy: number): LatLng {
  return { lat: worldToLat(wy), lng: worldToLng(wx) };
}

/**
 * Converts world coordinates at zoom 0 to pixel coordinates at `zoom`.
 */
export function worldToPixel(wx: number, wy: number, zoom: number): Point2D {
  const scale = 2 ** zoom;
  return { x: wx * scale, y: wy * scale };
}

/**
 * Projects `(lat, lng)` directly to Web Mercator pixel coordinates at `zoom`.
 */
export function latLngToPixel(lat: number, lng: number, zoom: number): Point2D {
  const world = latLngToWorld(lat, lng);
  return worldToPixel(world.x, world.y, zoom);
}

/**
 * Returns meters per pixel at the given latitude and zoom level (EPSG:3857).
 */
export function metersPerPixel(lat: number, zoom: number): number {
  return (156543.03392 * Math.cos((lat * Math.PI) / 180)) / 2 ** zoom;
}

function cross(o: Point2D, a: Point2D, b: Point2D): number {
  return (a.x - o.x) * (b.y - o.y) - (a.y - o.y) * (b.x - o.x);
}

/**
 * Computes the convex hull of 2D points using Andrew's monotone chain algorithm.
 * Returns hull vertices in counter-clockwise order (or <= 2 deduplicated points).
 */
export function computeConvexHull(points: readonly Point2D[], epsilon = 1e-6): Point2D[] {
  if (points.length === 0) return [];

  const sorted = points.toSorted((a, b) => (a.x !== b.x ? a.x - b.x : a.y - b.y));
  const unique: Point2D[] = [sorted[0]];
  for (let i = 1; i < sorted.length; i++) {
    const prev = unique[unique.length - 1];
    const curr = sorted[i];
    if (Math.abs(curr.x - prev.x) >= epsilon || Math.abs(curr.y - prev.y) >= epsilon) {
      unique.push(curr);
    }
  }

  if (unique.length <= 2) {
    return unique;
  }

  const lower: Point2D[] = [];
  for (let i = 0; i < unique.length; i++) {
    const p = unique[i];
    while (lower.length >= 2 && cross(lower[lower.length - 2], lower[lower.length - 1], p) <= 0) {
      lower.pop();
    }
    lower.push(p);
  }

  const upper: Point2D[] = [];
  for (let i = unique.length - 1; i >= 0; i--) {
    const p = unique[i];
    while (upper.length >= 2 && cross(upper[upper.length - 2], upper[upper.length - 1], p) <= 0) {
      upper.pop();
    }
    upper.push(p);
  }

  lower.pop();
  upper.pop();
  return lower.concat(upper);
}

/**
 * Computes pixel offsets around `(0, 0)` for spiderfying overlapping pins in a circle.
 */
export function computeCircleSpiderfyOffsets(
  count: number,
  options?: CircleSpiderfyOptions,
): SpiderfyOffset[] {
  if (count <= 0) return [];
  if (count === 1) return [{ dx: 0, dy: 0 }];

  const pairOffset = options?.pairOffset ?? 28;
  if (count === 2) {
    return [
      { dx: -pairOffset, dy: 0 },
      { dx: pairOffset, dy: 0 },
    ];
  }

  const minRadius = options?.minRadius ?? 32;
  const separation = options?.separation ?? 42;
  const radius = Math.max(minRadius, Math.ceil((count * separation) / (2 * Math.PI)));
  const angleStep = (2 * Math.PI) / count;
  const startAngle = -Math.PI / 2;
  const offsets: SpiderfyOffset[] = [];
  for (let i = 0; i < count; i++) {
    const angle = startAngle + i * angleStep;
    offsets.push({
      dx: Math.round(radius * Math.cos(angle)),
      dy: Math.round(radius * Math.sin(angle)),
    });
  }
  return offsets;
}
