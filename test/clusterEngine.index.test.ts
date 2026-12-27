import { describe, expect, it } from "vite-plus/test";

import { ClusterIndex, type ClusterPoint } from "../src/index.js";

function makeItem(id: number, lat: number, lng: number): ClusterPoint<number> {
  return { id, lat, lng };
}

describe("ClusterIndex spatial index and edge cases", () => {
  it("clusters at exact pixel radius, across neighbor grid cells, within same-cell chains, and across hash collisions", () => {
    const zoom = 4; // scale = 16
    const radius = 32; // exact world-coord step per cell = 32 / 16 = 2

    const makeWorldItem = (id: number, wx: number, wy: number) => ({
      ...makeItem(id, 35 + id * 0.0001, 135 + id * 0.0001),
      wx,
      wy,
    });

    const allBounds = { minLat: -90, maxLat: 90, minLng: -180, maxLng: 180 };

    // 1. Exact radius distance (32px == radius) and intermediate distance (20px)
    const radiusIdx = new ClusterIndex(
      [
        makeWorldItem(1, 100, 100),
        makeWorldItem(2, 102, 100),
        makeWorldItem(3, 120, 100),
        makeWorldItem(4, 121.25, 100),
      ],
      { minZoom: zoom, maxZoom: zoom, radius },
    );
    const radiusNodes = radiusIdx.getVisibleNodes(zoom, allBounds);
    expect(radiusNodes).toHaveLength(2);
    expect(radiusNodes.every((n) => n.isCluster && n.count === 2)).toBe(true);

    // 2. Neighbor cell lookup in +x and +y directions
    const neighborIdx = new ClusterIndex(
      [makeWorldItem(1, 20.1, 20.1), makeWorldItem(2, 19.9, 20.1), makeWorldItem(3, 20.1, 19.9)],
      { minZoom: zoom, maxZoom: zoom, radius },
    );
    const neighborNodes = neighborIdx.getVisibleNodes(zoom, allBounds);
    expect(neighborNodes).toHaveLength(1);
    expect(neighborNodes[0].count).toBe(3);

    // 3. Same-cell linked-list chain
    const sameCellIdx = new ClusterIndex(
      [
        makeWorldItem(1, 20.1, 20.1),
        makeWorldItem(2, 21.9, 21.9),
        makeWorldItem(3, 21.8, 21.8),
        makeWorldItem(4, 20.2, 20.2),
      ],
      { minZoom: zoom, maxZoom: zoom, radius },
    );
    const sameCellNodes = sameCellIdx.getVisibleNodes(zoom, allBounds);
    expect(sameCellNodes).toHaveLength(2);
    expect(sameCellNodes.map((n) => n.count).sort((a, b) => a - b)).toEqual([2, 2]);

    // 4. Hash table collisions with linear probing
    const xCollideIdx = new ClusterIndex(
      [
        makeWorldItem(1, 0.5, 0.5),
        makeWorldItem(2, 32.5, 0.5),
        makeWorldItem(3, 64.5, 0.5),
        makeWorldItem(4, 64.6, 0.5),
      ],
      { minZoom: zoom, maxZoom: zoom, radius },
    );
    const xCollideNodes = xCollideIdx.getVisibleNodes(zoom, allBounds);
    expect(xCollideNodes).toHaveLength(3);
    expect(xCollideNodes.map((n) => n.count).sort((a, b) => a - b)).toEqual([1, 1, 2]);

    const yCollideIdx = new ClusterIndex(
      [makeWorldItem(1, 0.5, 0.5), makeWorldItem(2, 0.5, 32.5), makeWorldItem(3, 0.5, 32.6)],
      { minZoom: zoom, maxZoom: zoom, radius },
    );
    const yCollideNodes = yCollideIdx.getVisibleNodes(zoom, allBounds);
    expect(yCollideNodes).toHaveLength(2);
    expect(yCollideNodes.map((n) => n.count).sort((a, b) => a - b)).toEqual([1, 2]);

    // 5. Equidistant tie-breaking in opposite neighbor cells
    const tieXIdx = new ClusterIndex(
      [makeWorldItem(1, 19.5, 20.5), makeWorldItem(2, 22.5, 20.5), makeWorldItem(3, 21.0, 20.5)],
      { minZoom: zoom, maxZoom: zoom, radius },
    );
    const tieXCluster = tieXIdx.getVisibleNodes(zoom, allBounds).find((n) => n.isCluster)!;
    expect(
      tieXIdx
        .getLeaves(tieXCluster)
        .map((l) => l.id)
        .sort((a, b) => a - b),
    ).toEqual([2, 3]);

    const tieYIdx = new ClusterIndex(
      [makeWorldItem(1, 20.5, 19.5), makeWorldItem(2, 20.5, 22.5), makeWorldItem(3, 20.5, 21.0)],
      { minZoom: zoom, maxZoom: zoom, radius },
    );
    const tieYCluster = tieYIdx.getVisibleNodes(zoom, allBounds).find((n) => n.isCluster)!;
    expect(
      tieYIdx
        .getLeaves(tieYCluster)
        .map((l) => l.id)
        .sort((a, b) => a - b),
    ).toEqual([2, 3]);

    // 6. Consecutive builds do not leak scratch stamps
    const idxA = new ClusterIndex(
      [makeWorldItem(1, 10, 10), makeWorldItem(2, 20, 20), makeWorldItem(3, 30, 30)],
      { minZoom: 4, maxZoom: 6, radius: 32 },
    );
    const idxB = new ClusterIndex(
      [makeWorldItem(1, 10, 10), makeWorldItem(2, 10.01, 10.01), makeWorldItem(3, 30, 30)],
      { minZoom: 4, maxZoom: 6, radius: 32 },
    );
    expect(idxA.getVisibleNodes(6, allBounds)).toHaveLength(3);
    expect(idxB.getVisibleNodes(6, allBounds)).toHaveLength(2);

    // 7. Negative minZoom still reserves (maxZoom - minZoom + 1) scratch stamps
    const negZoomA = new ClusterIndex(
      [
        makeWorldItem(1, 0, 0),
        makeWorldItem(2, 100, 0),
        makeWorldItem(3, 200, 0),
        makeWorldItem(4, 300, 0),
      ],
      { minZoom: -1, maxZoom: 0, radius: 1 },
    );
    const negZoomB = new ClusterIndex([makeWorldItem(10, 300, 0)], {
      minZoom: -1,
      maxZoom: 0,
      radius: 1,
    });
    expect(negZoomA.getVisibleNodes(0, allBounds)).toHaveLength(4);
    expect(negZoomB.getVisibleNodes(0, allBounds)).toHaveLength(1);

    // 8. Hash-slot key matching (htKeyX && htKeyY)
    const collideBothIdx = new ClusterIndex(
      [makeWorldItem(1, 0.25, 31.0), makeWorldItem(2, -1.25, 29.5), makeWorldItem(3, 0.25, 29.5)],
      { minZoom: zoom, maxZoom: zoom, radius },
    );
    const collideBothCluster = collideBothIdx
      .getVisibleNodes(zoom, allBounds)
      .find((n) => n.isCluster)!;
    expect(
      collideBothIdx
        .getLeaves(collideBothCluster)
        .map((l) => l.id)
        .sort((a, b) => a - b),
    ).toEqual([1, 3]);

    const collideSameYIdx = new ClusterIndex(
      [
        makeWorldItem(99, 0.5, 31.5),
        makeWorldItem(1, 1.5, 28.5),
        makeWorldItem(2, -1.5, 28.5),
        makeWorldItem(3, 0.0, 28.5),
      ],
      { minZoom: zoom, maxZoom: zoom, radius },
    );
    const collideSameYCluster = collideSameYIdx
      .getVisibleNodes(zoom, allBounds)
      .find((n) => n.isCluster)!;
    expect(
      collideSameYIdx
        .getLeaves(collideSameYCluster)
        .map((l) => l.id)
        .sort((a, b) => a - b),
    ).toEqual([1, 3]);

    const collideSameXIdx = new ClusterIndex(
      [
        makeWorldItem(99, -1.9, 28.5),
        makeWorldItem(2, 0.5, 31.5),
        makeWorldItem(1, 0.5, 28.5),
        makeWorldItem(3, 0.5, 30.0),
      ],
      { minZoom: zoom, maxZoom: zoom, radius },
    );
    const collideSameXCluster = collideSameXIdx
      .getVisibleNodes(zoom, allBounds)
      .find((n) => n.isCluster)!;
    expect(
      collideSameXIdx
        .getLeaves(collideSameXCluster)
        .map((l) => l.id)
        .sort((a, b) => a - b),
    ).toEqual([2, 3]);

    // 9. centerSlot captured only for (dx === 0 && dy === 0)
    const centerSlotXIdx = new ClusterIndex(
      [makeWorldItem(1, 23.9, 20.5), makeWorldItem(2, 20.05, 20.5), makeWorldItem(3, 19.95, 20.5)],
      { minZoom: zoom, maxZoom: zoom, radius },
    );
    const centerSlotXNodes = centerSlotXIdx.getVisibleNodes(zoom, allBounds);
    expect(centerSlotXNodes).toHaveLength(2);
    expect(centerSlotXNodes.map((n) => n.count).sort((a, b) => a - b)).toEqual([1, 2]);

    const centerSlotYIdx = new ClusterIndex(
      [makeWorldItem(1, 20.5, 23.9), makeWorldItem(2, 20.5, 20.05), makeWorldItem(3, 20.5, 19.95)],
      { minZoom: zoom, maxZoom: zoom, radius },
    );
    const centerSlotYNodes = centerSlotYIdx.getVisibleNodes(zoom, allBounds);
    expect(centerSlotYNodes).toHaveLength(2);
    expect(centerSlotYNodes.map((n) => n.count).sort((a, b) => a - b)).toEqual([1, 2]);
  });

  it("maintains accurate cluster bounds, leaf keys, per-zoom cluster keys, and leavesCache hits", () => {
    const items = [
      makeItem(1, 35.0, 135.0),
      makeItem(2, 34.9, 134.8),
      makeItem(3, 35.2, 135.3),
      makeItem(4, 35.05, 135.05),
      makeItem(5, 38.0, 140.0),
    ];
    const index = new ClusterIndex(items, { minZoom: 4, maxZoom: 19, radius: 50 });
    const allBounds = { minLat: 30, maxLat: 40, minLng: 130, maxLng: 145 };

    expect(
      index.getVisibleIds({ minLat: 38.0, maxLat: 38.0, minLng: 140.0, maxLng: 140.0 }),
    ).toEqual([5]);
    expect(
      index.getVisibleNodes(19, { minLat: 38.0, maxLat: 38.0, minLng: 140.0, maxLng: 140.0 }),
    ).toHaveLength(1);

    const lowNodes = index.getVisibleNodes(5, allBounds);
    const cluster = lowNodes.find((n) => n.isCluster)!;
    expect(cluster.bounds).toEqual({
      minLat: 34.9,
      maxLat: 35.2,
      minLng: 134.8,
      maxLng: 135.3,
    });

    const leaves1 = index.getLeaves(cluster);
    const leaves2 = index.getLeaves(cluster);
    expect(leaves1).toBe(leaves2);

    const leafAt5 = index.getNodeByKey(5, "p:5");
    expect(leafAt5).toBeDefined();
    expect(leafAt5!.isCluster).toBe(false);
    expect(index.canSplitOnZoom(leafAt5!)).toBe(false);

    const colocated = new ClusterIndex([makeItem(10, 35.0, 135.0), makeItem(11, 35.0, 135.0)], {
      minZoom: 4,
      maxZoom: 19,
      radius: 50,
    });
    const c19 = colocated.getNodeForItemAtZoom(10, 19)!;
    const c8 = colocated.getNodeForItemAtZoom(10, 8)!;
    expect(c8.key).not.toBe(c19.key);
    expect(c8.key.startsWith("c:8:")).toBe(true);
  });

  it("handles revealPlan at minZoom, splitting exactly at maxZoom, and mixed splittable + colocated clusters", () => {
    const items = [
      makeItem(1, 35.0, 135.0),
      makeItem(2, 35.0, 135.00018),
      makeItem(10, 36.0, 136.0),
      makeItem(11, 36.0, 136.0),
      makeItem(12, 36.002, 136.002),
      makeItem(20, 42.0, 142.0),
    ];
    const index = new ClusterIndex(items, { minZoom: 4, maxZoom: 19, radius: 50 });

    expect(index.getRevealPlan(20, 4)).toEqual({
      targetZoom: 4,
      lat: 42.0,
      lng: 142.0,
      needsSpiderfy: false,
    });

    expect(index.getNodeForItemAtZoom(1, 18)!.isCluster).toBe(true);
    expect(index.getNodeForItemAtZoom(1, 19)!.isCluster).toBe(false);
    expect(index.getRevealPlan(1, 8)).toEqual({
      targetZoom: 19,
      lat: 35.0,
      lng: 135.0,
      needsSpiderfy: false,
    });

    const mixedClusterAt8 = index.getNodeForItemAtZoom(10, 8)!;
    expect(mixedClusterAt8.count).toBe(3);
    expect(index.canSplitOnZoom(mixedClusterAt8)).toBe(true);
    expect(index.getMaxZoomClusterKey(mixedClusterAt8)).toBeNull();
  });

  it("exercises sorted latitude index and bitset restoration accurately on warm narrow queries (>= 64 items)", () => {
    const items: ClusterPoint<number>[] = [];
    for (let i = 0; i < 80; i++) {
      const rank = (i * 23) % 80;
      const lat = 30.0 + rank * 0.1;
      const lng = 135.0 + (i % 4) * 0.5;
      items.push(makeItem(1000 + i, lat, lng));
    }
    const index = new ClusterIndex(items, { minZoom: 4, maxZoom: 19, radius: 50 });

    const expectedIds = (b: { minLat: number; maxLat: number; minLng: number; maxLng: number }) =>
      items
        .filter(
          (it) =>
            it.lat >= b.minLat && it.lat <= b.maxLat && it.lng >= b.minLng && it.lng <= b.maxLng,
        )
        .map((it) => it.id);

    const warmBounds = { minLat: 33.0, maxLat: 33.5, minLng: 135.5, maxLng: 136.0 };
    expect(
      index
        .getVisibleNodes(19, warmBounds)
        .map((n) => n.item!.id)
        .sort((a, b) => a - b),
    ).toEqual(expectedIds(warmBounds).sort((a, b) => a - b));
    expect(index.getVisibleIds(warmBounds)).toEqual(expectedIds(warmBounds));

    const midBounds = { minLat: 33.5, maxLat: 34.5, minLng: 135.5, maxLng: 136.0 };
    expect(
      index
        .getVisibleNodes(19, midBounds)
        .map((n) => n.item!.id)
        .sort((a, b) => a - b),
    ).toEqual(expectedIds(midBounds).sort((a, b) => a - b));
    expect(index.getVisibleIds(midBounds)).toEqual(expectedIds(midBounds));

    const singleTarget = items[17];
    const singleBounds = {
      minLat: singleTarget.lat,
      maxLat: singleTarget.lat,
      minLng: singleTarget.lng,
      maxLng: singleTarget.lng,
    };
    expect(index.getVisibleIds(singleBounds)).toEqual([singleTarget.id]);

    const inverted = { minLat: 36.0, maxLat: 34.0, minLng: 135.0, maxLng: 137.0 };
    expect(index.getVisibleNodes(19, inverted)).toEqual([]);
    expect(index.getVisibleIds(inverted)).toEqual([]);

    const emptyLngBand = { minLat: 33.5, maxLat: 34.5, minLng: 150.0, maxLng: 151.0 };
    expect(index.getVisibleIds(emptyLngBand)).toEqual([]);

    const wideAfterSorted = { minLat: 30.0, maxLat: 38.0, minLng: 135.5, maxLng: 136.0 };
    expect(index.getVisibleIds(wideAfterSorted)).toEqual(expectedIds(wideAfterSorted));

    const bitsetItems: ClusterPoint<number>[] = [];
    for (let i = 0; i < 70; i++) {
      let lat = 30.0 + i * 0.01;
      if (i === 40) lat = 34.0;
      else if (i === 1) lat = 34.1;
      else if (i === 5) lat = 34.2;
      else if (i >= 50) lat = 38.0 + (i - 50) * 0.1;
      bitsetItems.push(makeItem(500 + i, lat, 135.0));
    }
    const bitsetIndex = new ClusterIndex(bitsetItems, { minZoom: 4, maxZoom: 19, radius: 50 });
    const box = { minLat: 33.95, maxLat: 34.25, minLng: 134.9, maxLng: 135.1 };
    expect(bitsetIndex.getVisibleIds(box)).toEqual([501, 505, 540]);
    expect(bitsetIndex.getVisibleIds(box)).toEqual([501, 505, 540]);
  });

  it("preserves maxLat/maxLng bounds when merging a south-western point into a north-eastern point", () => {
    const items = [makeItem(1, 35.002, 135.002), makeItem(2, 35.0, 135.0)];
    const index = new ClusterIndex(items, { minZoom: 4, maxZoom: 10, radius: 50 });
    const allBounds = { minLat: 30, maxLat: 40, minLng: 130, maxLng: 140 };
    const nodes = index.getVisibleNodes(8, allBounds);
    expect(nodes).toHaveLength(1);
    expect(nodes[0].isCluster).toBe(true);
    expect(nodes[0].bounds).toEqual({
      minLat: 35.0,
      maxLat: 35.002,
      minLng: 135.0,
      maxLng: 135.002,
    });
  });

  it("assigns unique cluster keys across interleaved newly formed and carried-over clusters", () => {
    const items = [
      makeItem(1, 35.0, 135.0),
      makeItem(2, 35.0, 135.15),
      makeItem(3, 35.0, 137.0),
      makeItem(4, 35.0, 137.001),
      makeItem(5, 35.0, 139.0),
      makeItem(6, 35.0, 139.15),
    ];
    const index = new ClusterIndex(items, { minZoom: 7, maxZoom: 9, radius: 50 });
    const allBounds = { minLat: 30, maxLat: 40, minLng: 130, maxLng: 145 };

    const z9 = index.getVisibleNodes(9, allBounds);
    expect(z9.filter((n) => n.isCluster)).toHaveLength(1);

    const z8 = index.getVisibleNodes(8, allBounds);
    expect(z8).toHaveLength(3);
    expect(z8.every((n) => n.isCluster)).toBe(true);
    const keys = z8.map((n) => n.key);
    expect(new Set(keys).size).toBe(3);
    for (const node of z8) {
      expect(index.getNodeByKey(8, node.key)).toBe(node);
    }
  });
});
