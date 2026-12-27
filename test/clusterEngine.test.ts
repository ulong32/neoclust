import { describe, expect, it, vi } from "vite-plus/test";

import {
  ClusterIndex,
  type ClusterPoint,
  type ClusterReducer,
  computeConvexHull,
  latLngToWorld,
} from "../src/index.js";

interface TestSpot extends ClusterPoint<number> {
  tag?: string;
  weight?: number;
}

function makeItem(id: number, lat: number, lng: number, tag?: string, weight = 1): TestSpot {
  return { id, lat, lng, tag, weight };
}

describe("ClusterIndex", () => {
  it("handles empty input cleanly across all lookup APIs", () => {
    const index = new ClusterIndex<TestSpot>([], { minZoom: 4, maxZoom: 19, radius: 50 });
    const bounds = { minLat: 20, maxLat: 46, minLng: 120, maxLng: 150 };

    expect(index.getVisibleNodes(8, bounds)).toEqual([]);
    expect(index.getVisibleIds(bounds)).toEqual([]);
    expect(index.getNodeByKey(8, "p:1")).toBeUndefined();
    expect(index.getNodeForItemAtZoom(1, 8)).toBeNull();
    expect(index.getRevealPlan(1, 8)).toBeNull();
  });

  it("clamps and rounds zoom levels to [minZoom, maxZoom]", () => {
    const index = new ClusterIndex([], { minZoom: 5, maxZoom: 18 });

    expect(index.clampZoom(-2)).toBe(5);
    expect(index.clampZoom(5)).toBe(5);
    expect(index.clampZoom(10.4)).toBe(10);
    expect(index.clampZoom(10.5)).toBe(11);
    expect(index.clampZoom(18)).toBe(18);
    expect(index.clampZoom(25)).toBe(18);
  });

  it("clusters nearby points at low zoom and splits them at higher zoom", () => {
    const items = [
      makeItem(1, 34.797, 135.247),
      makeItem(2, 34.799, 135.249),
      makeItem(3, 35.681, 139.767),
    ];
    const index = new ClusterIndex(items, { minZoom: 4, maxZoom: 19, radius: 50 });

    const allBounds = { minLat: 20, maxLat: 46, minLng: 120, maxLng: 150 };
    const lowNodes = index.getVisibleNodes(8, allBounds);
    expect(lowNodes).toHaveLength(2);

    const arimaCluster = lowNodes.find((n) => n.isCluster);
    expect(arimaCluster).toBeDefined();
    expect(arimaCluster!.count).toBe(2);
    expect(arimaCluster!.meta).toBeUndefined();
    expect(arimaCluster!.lat).toBeCloseTo((34.797 + 34.799) / 2, 6);
    expect(arimaCluster!.lng).toBeCloseTo((135.247 + 135.249) / 2, 6);
    expect(
      index
        .getLeaves(arimaCluster!)
        .map((l) => l.id)
        .sort((a, b) => a - b),
    ).toEqual([1, 2]);
    expect(index.canSplitOnZoom(arimaCluster!)).toBe(true);

    const highNodes = index.getVisibleNodes(17, allBounds);
    expect(highNodes).toHaveLength(3);
    expect(highNodes.every((n) => !n.isCluster)).toBe(true);

    const leaf1 = highNodes.find((n) => n.item?.id === 1)!;
    const ancestor = index.getAncestorAtZoom(leaf1, 8);
    expect(ancestor?.key).toBe(arimaCluster!.key);
  });

  it("supports string item IDs cleanly across all lookups and reveal plans", () => {
    interface StringSpot extends ClusterPoint<string> {
      label: string;
    }
    const items: StringSpot[] = [
      { id: "spot-a", lat: 35.0, lng: 135.0, label: "A" },
      { id: "spot-b", lat: 35.0, lng: 135.0, label: "B" },
      { id: "spot-c", lat: 38.0, lng: 140.0, label: "C" },
    ];
    const index = new ClusterIndex(items, { minZoom: 4, maxZoom: 19, radius: 50 });
    const allBounds = { minLat: 30, maxLat: 40, minLng: 130, maxLng: 145 };

    expect(index.getVisibleIds(allBounds)).toEqual(["spot-a", "spot-b", "spot-c"]);
    expect(index.getNodeByKey(19, "p:spot-c")?.item?.id).toBe("spot-c");
    expect(index.getNodeForItemAtZoom("spot-a", 19)?.isCluster).toBe(true);
    expect(index.getRevealPlan("spot-a", 8)?.needsSpiderfy).toBe(true);
    expect(index.getRevealPlan("spot-c", 8)).toEqual({
      targetZoom: 8,
      lat: 38.0,
      lng: 140.0,
      needsSpiderfy: false,
    });
  });

  it("handles missing itemId, getAncestorAtZoom boundaries, and leaf/maxZoom cluster edge cases", () => {
    const items = [
      makeItem(1, 34.797, 135.247),
      makeItem(2, 34.799, 135.249),
      makeItem(10, 35.0, 135.0),
      makeItem(11, 35.0, 135.0),
    ];
    const index = new ClusterIndex(items, { minZoom: 4, maxZoom: 19, radius: 50 });

    expect(index.getNodeForItemAtZoom(999999, 8)).toBeNull();
    expect(index.getRevealPlan(999999, 8)).toBeNull();

    const nodeAt10 = index.getNodeForItemAtZoom(1, 10)!;
    expect(index.getAncestorAtZoom(nodeAt10, 10)).toBe(nodeAt10);
    expect(index.getAncestorAtZoom(nodeAt10, 15)).toBeNull();
    expect(index.getAncestorAtZoom(nodeAt10, 1)?.zoom).toBe(4);

    const leafAt19 = index.getNodeForItemAtZoom(1, 19)!;
    expect(leafAt19.isCluster).toBe(false);
    expect(index.canSplitOnZoom(leafAt19)).toBe(false);
    expect(index.getMaxZoomClusterKey(leafAt19)).toBeNull();

    const splittableCluster = index.getNodeForItemAtZoom(1, 8)!;
    expect(splittableCluster.isCluster).toBe(true);
    expect(index.canSplitOnZoom(splittableCluster)).toBe(true);
    expect(index.getMaxZoomClusterKey(splittableCluster)).toBeNull();

    const maxZoomCluster = index.getNodeForItemAtZoom(10, 19)!;
    expect(maxZoomCluster.isCluster).toBe(true);
    expect(index.canSplitOnZoom(maxZoomCluster)).toBe(false);
    expect(index.getMaxZoomClusterKey(maxZoomCluster)).toBe(maxZoomCluster.key);
  });

  it("supports Copy-on-Write ClusterReducer with isSaturated short-circuiting", () => {
    interface TagMeta {
      tags: string[];
      saturated: boolean;
      weightSum: number;
    }

    const cloneSpy = vi.fn((acc: TagMeta): TagMeta => ({
      tags: [...acc.tags],
      saturated: acc.saturated,
      weightSum: acc.weightSum,
    }));
    const mergeSpy = vi.fn((acc: TagMeta, child: TagMeta): TagMeta => {
      acc.weightSum += child.weightSum;
      for (const t of child.tags) {
        if (!acc.tags.includes(t)) acc.tags.push(t);
      }
      if (acc.tags.length > 2) {
        acc.saturated = true;
      }
      return acc;
    });

    const reducer: ClusterReducer<TestSpot, TagMeta> = {
      initial: (item) => ({
        tags: item.tag ? [item.tag] : [],
        saturated: item.tag === undefined,
        weightSum: item.weight ?? 1,
      }),
      clone: cloneSpy,
      merge: mergeSpy,
      isSaturated: (acc) => acc.saturated,
    };

    const allBounds = { minLat: 30, maxLat: 40, minLng: 130, maxLng: 140 };

    // Two distinct tags -> merged with CoW clone, original leaf meta untouched
    const idxTwo = new ClusterIndex(
      [makeItem(1, 34.797, 135.247, "red", 2), makeItem(2, 34.7971, 135.2471, "blue", 5)],
      { minZoom: 6, maxZoom: 19, radius: 50, reducer },
    );
    const leaf1 = idxTwo.getNodeForItemAtZoom(1, 19)!;
    const clusterTwo = idxTwo.getVisibleNodes(6, allBounds)[0];
    expect(leaf1.meta).toEqual({ tags: ["red"], saturated: false, weightSum: 2 });
    expect(clusterTwo.meta).toEqual({
      tags: ["red", "blue"],
      saturated: false,
      weightSum: 7,
    });

    // Saturated child short-circuits without cloning or calling merge
    cloneSpy.mockClear();
    mergeSpy.mockClear();
    const idxSat = new ClusterIndex(
      [
        makeItem(1, 34.797, 135.247, "red", 1),
        makeItem(2, 34.7971, 135.2471, undefined, 1), // initially saturated
        makeItem(3, 34.7972, 135.2472, "green", 1), // skipped because best is already saturated
      ],
      { minZoom: 6, maxZoom: 6, radius: 50, reducer },
    );
    const satCluster = idxSat.getVisibleNodes(6, allBounds)[0];
    expect(satCluster.meta.saturated).toBe(true);
    expect(cloneSpy).not.toHaveBeenCalled();
    expect(mergeSpy).not.toHaveBeenCalled();
  });

  it("computes reveal plans for unclustered, mid-zoom split, and co-located maxZoom spiderfy", () => {
    const items = [
      makeItem(1, 34.797, 135.247),
      makeItem(2, 34.799, 135.249),
      makeItem(10, 35.0, 135.0),
      makeItem(11, 35.0, 135.0),
    ];
    const index = new ClusterIndex(items, { minZoom: 4, maxZoom: 19, radius: 50 });

    const planSplit = index.getRevealPlan(1, 8);
    expect(planSplit).not.toBeNull();
    expect(planSplit!.needsSpiderfy).toBe(false);
    expect(planSplit!.targetZoom).toBeGreaterThan(8);
    expect(planSplit!.targetZoom).toBeLessThan(19);
    expect(planSplit!.lat).toBe(34.797);
    expect(planSplit!.lng).toBe(135.247);

    const planAlreadyVisible = index.getRevealPlan(1, planSplit!.targetZoom);
    expect(planAlreadyVisible).toEqual({
      targetZoom: planSplit!.targetZoom,
      lat: 34.797,
      lng: 135.247,
      needsSpiderfy: false,
    });

    const planSpiderfy = index.getRevealPlan(10, 8);
    expect(planSpiderfy).not.toBeNull();
    expect(planSpiderfy!.targetZoom).toBe(19);
    expect(planSpiderfy!.needsSpiderfy).toBe(true);
    expect(planSpiderfy!.clusterKeyAtMaxZoom).toBeDefined();

    const colocatedAtLow = index.getNodeForItemAtZoom(10, 8);
    expect(colocatedAtLow).not.toBeNull();
    expect(index.canSplitOnZoom(colocatedAtLow!)).toBe(false);
    expect(index.getMaxZoomClusterKey(colocatedAtLow!)).toBe(planSpiderfy!.clusterKeyAtMaxZoom);
  });

  it("lazily resolves cluster keys via getNodeByKey and keeps merged world coordinates accurate", () => {
    const items = [
      makeItem(1, 34.797, 135.247),
      makeItem(2, 34.799, 135.249),
      makeItem(3, 34.798, 135.248),
    ];
    const index = new ClusterIndex(items, { minZoom: 4, maxZoom: 19, radius: 50 });
    const allBounds = { minLat: 20, maxLat: 46, minLng: 120, maxLng: 150 };
    const cluster = index.getVisibleNodes(8, allBounds).find((n) => n.isCluster)!;

    expect(cluster).toBeDefined();
    expect(cluster.count).toBe(3);
    expect(index.getNodeByKey(8, cluster.key)).toBe(cluster);
    expect(index.getNodeByKey(8, "c:8:999999")).toBeUndefined();

    const expectedWorld = latLngToWorld(cluster.lat, cluster.lng);
    expect(cluster.wx).toBeCloseTo(expectedWorld.x, 10);
    expect(cluster.wy).toBeCloseTo(expectedWorld.y, 10);
  });

  it("computes and caches world-coordinate convex hull via getLeafHullWorld", () => {
    const items = [
      makeItem(1, 35.0, 135.0),
      makeItem(2, 35.0, 135.01),
      makeItem(3, 35.01, 135.01),
      makeItem(4, 35.01, 135.0),
      makeItem(5, 35.005, 135.005), // interior point
    ];
    const index = new ClusterIndex(items, { minZoom: 4, maxZoom: 19, radius: 50 });
    const cluster = index.getVisibleNodes(6, {
      minLat: 30,
      maxLat: 40,
      minLng: 130,
      maxLng: 140,
    })[0];

    const hull1 = index.getLeafHullWorld(cluster);
    const hull2 = index.getLeafHullWorld(cluster);
    expect(hull1).toBe(hull2);
    expect(hull1).toHaveLength(4);
    expect(hull1).toEqual(
      computeConvexHull(
        items.map((it) => latLngToWorld(it.lat, it.lng)),
        1e-11,
      ),
    );
  });

  it("uses lazy sorted latitude index for >=64 nodes in getVisibleNodes and matches linear scan", () => {
    const items: TestSpot[] = [];
    for (let i = 0; i < 120; i++) {
      const lat = 30 + ((i * 37) % 120) * 0.1;
      const lng = 130 + ((i * 53) % 120) * 0.1;
      items.push(makeItem(i + 1, lat, lng));
    }
    const index = new ClusterIndex(items, { minZoom: 4, maxZoom: 19, radius: 50 });

    const testBounds = [
      { minLat: 32.0, maxLat: 35.0, minLng: 132.0, maxLng: 138.0 },
      { minLat: items[0].lat, maxLat: items[0].lat, minLng: items[0].lng, maxLng: items[0].lng },
      { minLat: 31.0, maxLat: 33.0, minLng: 134.0, maxLng: 139.0 },
    ];

    for (const b of testBounds) {
      const expected = items
        .filter(
          (it) =>
            it.lat >= b.minLat && it.lat <= b.maxLat && it.lng >= b.minLng && it.lng <= b.maxLng,
        )
        .map((it) => it.id);
      const actualNodes = index
        .getVisibleNodes(19, b)
        .map((n) => n.item!.id)
        .sort((a, bId) => a - bId);
      expect(actualNodes).toEqual([...expected].sort((a, bId) => a - bId));
      expect(index.getVisibleIds(b)).toEqual(expected);
    }
  });
});
