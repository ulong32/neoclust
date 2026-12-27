import { describe, expect, it } from "vite-plus/test";

import {
  MAX_LAT,
  TILE_SIZE,
  computeCircleSpiderfyOffsets,
  computeConvexHull,
  latLngToPixel,
  latLngToWorld,
  metersPerPixel,
  worldToLat,
  worldToLatLng,
  worldToLng,
  worldToPixel,
} from "../src/projection.js";

describe("projection utilities", () => {
  it("projects equator/prime meridian and bounds to Web Mercator world coords", () => {
    expect(latLngToWorld(0, 0)).toEqual({ x: TILE_SIZE / 2, y: TILE_SIZE / 2 });
    const nw = latLngToWorld(MAX_LAT, -180);
    expect(nw.x).toBeCloseTo(0, 6);
    expect(nw.y).toBeCloseTo(0, 6);

    const pZoom4 = latLngToPixel(0, 0, 4);
    expect(pZoom4).toEqual({ x: 128 * 16, y: 128 * 16 });
    expect(worldToPixel(128, 128, 4)).toEqual(pZoom4);
  });

  it("inverts Web Mercator world coordinates back to lat/lng accurately", () => {
    const samples: Array<[number, number]> = [
      [0, 0],
      [35.6812, 139.7671],
      [-33.8688, -70.6693],
      [10, 180],
      [10, -180],
    ];
    for (const [lat, lng] of samples) {
      const w = latLngToWorld(lat, lng);
      expect(worldToLat(w.y)).toBeCloseTo(lat, 9);
      expect(worldToLng(w.x)).toBeCloseTo(lng, 9);
      const back = worldToLatLng(w.x, w.y);
      expect(back.lat).toBeCloseTo(lat, 9);
      expect(back.lng).toBeCloseTo(lng, 9);
    }

    const north = latLngToWorld(90, 0);
    expect(worldToLat(north.y)).toBeCloseTo(MAX_LAT, 6);
    const south = latLngToWorld(-90, 0);
    expect(worldToLat(south.y)).toBeCloseTo(-MAX_LAT, 6);
  });

  it("clamps ±90° latitudes to MAX_LAT and preserves north/south and east/west symmetry", () => {
    const northPole = latLngToWorld(90, 0);
    const northMax = latLngToWorld(MAX_LAT, 0);
    expect(northPole.x).toBeCloseTo(TILE_SIZE / 2, 10);
    expect(northPole.y).toBeCloseTo(northMax.y, 10);
    expect(northPole.y).toBeCloseTo(0, 6);

    const southPole = latLngToWorld(-90, 0);
    const southMax = latLngToWorld(-MAX_LAT, 0);
    expect(southPole.x).toBeCloseTo(TILE_SIZE / 2, 10);
    expect(southPole.y).toBeCloseTo(southMax.y, 10);
    expect(southPole.y).toBeCloseTo(TILE_SIZE, 6);

    const northMid = latLngToWorld(35.68, 139.76);
    const southMid = latLngToWorld(-35.68, -139.76);
    expect(northMid.y + southMid.y).toBeCloseTo(TILE_SIZE, 10);
    expect(northMid.x + southMid.x).toBeCloseTo(TILE_SIZE, 10);
  });

  it("computes metersPerPixel accurately at equator and mid-latitudes", () => {
    expect(metersPerPixel(0, 0)).toBeCloseTo(156543.03392, 4);
    expect(metersPerPixel(0, 10)).toBeCloseTo(156543.03392 / 1024, 4);

    // cos(60°) = 0.5 -> exactly half of equatorial resolution
    expect(metersPerPixel(60, 0)).toBeCloseTo(156543.03392 * 0.5, 4);
    expect(metersPerPixel(35, 12)).toBeCloseTo(
      (156543.03392 * Math.cos((35 * Math.PI) / 180)) / 4096,
      6,
    );
    expect(metersPerPixel(-35, 12)).toBeCloseTo(metersPerPixel(35, 12), 10);
  });

  it("computes convex hull for 0, 1, 2, collinear, epsilon-merged, and polygon point sets", () => {
    expect(computeConvexHull([])).toEqual([]);
    expect(computeConvexHull([{ x: 1, y: 2 }])).toEqual([{ x: 1, y: 2 }]);
    expect(
      computeConvexHull([
        { x: 0, y: 0 },
        { x: 10, y: 0 },
      ]),
    ).toEqual([
      { x: 0, y: 0 },
      { x: 10, y: 0 },
    ]);

    expect(
      computeConvexHull([
        { x: 0, y: 0 },
        { x: 5, y: 5 },
        { x: 10, y: 10 },
        { x: 2.5, y: 2.5 },
      ]),
    ).toEqual([
      { x: 0, y: 0 },
      { x: 10, y: 10 },
    ]);

    expect(
      computeConvexHull(
        [
          { x: 0, y: 0 },
          { x: 0.05, y: 0.04 },
          { x: 0.08, y: 0.02 },
        ],
        0.1,
      ),
    ).toEqual([{ x: 0, y: 0 }]);

    expect(
      computeConvexHull(
        [
          { x: 0, y: 0 },
          { x: 0.5, y: 0 },
        ],
        0.5,
      ),
    ).toEqual([
      { x: 0, y: 0 },
      { x: 0.5, y: 0 },
    ]);
    expect(
      computeConvexHull(
        [
          { x: 0, y: 0 },
          { x: 0, y: 0.5 },
        ],
        0.5,
      ),
    ).toEqual([
      { x: 0, y: 0 },
      { x: 0, y: 0.5 },
    ]);

    expect(
      computeConvexHull(
        [
          { x: 10, y: 0 },
          { x: 10.05, y: 0 },
        ],
        0.1,
      ),
    ).toEqual([{ x: 10, y: 0 }]);
    expect(
      computeConvexHull(
        [
          { x: 0, y: 10 },
          { x: 0, y: 10.05 },
        ],
        0.1,
      ),
    ).toEqual([{ x: 0, y: 10 }]);

    expect(
      computeConvexHull([
        { x: 5, y: 10 },
        { x: 5, y: 2 },
        { x: 5, y: 6 },
      ]),
    ).toEqual([
      { x: 5, y: 2 },
      { x: 5, y: 10 },
    ]);

    const hull = computeConvexHull([
      { x: 0, y: 0 },
      { x: 10, y: 0 },
      { x: 10, y: 10 },
      { x: 0, y: 10 },
      { x: 5, y: 5 },
      { x: 5, y: 0 },
      { x: 0, y: 0 },
    ]);
    expect(hull).toEqual([
      { x: 0, y: 0 },
      { x: 10, y: 0 },
      { x: 10, y: 10 },
      { x: 0, y: 10 },
    ]);
  });

  it("computes non-overlapping circle spiderfy offsets including custom options and dynamic radius", () => {
    expect(computeCircleSpiderfyOffsets(-3)).toEqual([]);
    expect(computeCircleSpiderfyOffsets(0)).toEqual([]);
    expect(computeCircleSpiderfyOffsets(1)).toEqual([{ dx: 0, dy: 0 }]);
    expect(computeCircleSpiderfyOffsets(2)).toEqual([
      { dx: -28, dy: 0 },
      { dx: 28, dy: 0 },
    ]);
    expect(computeCircleSpiderfyOffsets(2, { pairOffset: 40 })).toEqual([
      { dx: -40, dy: 0 },
      { dx: 40, dy: 0 },
    ]);

    expect(computeCircleSpiderfyOffsets(4)).toEqual([
      { dx: 0, dy: -32 },
      { dx: 32, dy: 0 },
      { dx: 0, dy: 32 },
      { dx: -32, dy: 0 },
    ]);
    expect(computeCircleSpiderfyOffsets(4, { minRadius: 50 })).toEqual([
      { dx: 0, dy: -50 },
      { dx: 50, dy: 0 },
      { dx: 0, dy: 50 },
      { dx: -50, dy: 0 },
    ]);

    for (let n = 3; n <= 8; n++) {
      const offsets = computeCircleSpiderfyOffsets(n);
      expect(offsets).toHaveLength(n);
      for (let i = 0; i < offsets.length; i++) {
        for (let j = i + 1; j < offsets.length; j++) {
          const dist = Math.hypot(offsets[i].dx - offsets[j].dx, offsets[i].dy - offsets[j].dy);
          expect(dist).toBeGreaterThanOrEqual(34);
        }
      }
    }

    const offsets10 = computeCircleSpiderfyOffsets(10);
    const offsets14 = computeCircleSpiderfyOffsets(14);
    expect(offsets10).toHaveLength(10);
    expect(offsets14).toHaveLength(14);

    const expectedRadius10 = Math.ceil((10 * 42) / (2 * Math.PI));
    const expectedRadius14 = Math.ceil((14 * 42) / (2 * Math.PI));
    expect(expectedRadius10).toBeGreaterThan(32);
    expect(expectedRadius14).toBeGreaterThan(expectedRadius10);

    for (const o of offsets10) {
      expect(Math.hypot(o.dx, o.dy)).toBeGreaterThanOrEqual(expectedRadius10 - 1.5);
      expect(Math.hypot(o.dx, o.dy)).toBeLessThanOrEqual(expectedRadius10 + 1.5);
    }
    for (let i = 0; i < offsets14.length; i++) {
      for (let j = i + 1; j < offsets14.length; j++) {
        const dist = Math.hypot(
          offsets14[i].dx - offsets14[j].dx,
          offsets14[i].dy - offsets14[j].dy,
        );
        expect(dist).toBeGreaterThanOrEqual(38);
      }
    }
  });
});
