import { describe, expect, it } from "vite-plus/test";

import { ClusterIndex, type ClusterPoint, computeCircleSpiderfyOffsets } from "../src/index.js";
import {
  collectNodeKeys,
  computeHoverHull,
  computeMergingOutNodes,
  computeSpiderfiedData,
  MERGE_OUT_CULL_MARGIN_PX,
  snapHalfPx,
} from "../src/overlay.js";

function makePoint(id: number, lat: number, lng: number): ClusterPoint<number> {
  return { id, lat, lng };
}

describe("neoclust/overlay", () => {
  it("snaps pixel coordinates to half-pixel increments", () => {
    expect(snapHalfPx(10.1)).toBe(10);
    expect(snapHalfPx(10.26)).toBe(10.5);
    expect(snapHalfPx(10.74)).toBe(10.5);
    expect(snapHalfPx(10.76)).toBe(11);
  });

  it("collects node keys into a Set", () => {
    const keys = collectNodeKeys([{ key: "p:1" }, { key: "c:8:1" }, { key: "p:1" }]);
    expect([...keys]).toEqual(["p:1", "c:8:1"]);
  });

  it("computes hover hulls for empty, degenerate, line, and polygon point sets", () => {
    expect(computeHoverHull([], 1, 0, 0)).toBeNull();
    expect(computeHoverHull([{ x: 1, y: 2 }], 1, 0, 0)).toBeNull();
    expect(
      computeHoverHull(
        [
          { x: 1, y: 2 },
          { x: 1, y: 2 },
        ],
        2,
        10,
        20,
      ),
    ).toBeNull();

    expect(
      computeHoverHull(
        [
          { x: 1, y: 2 },
          { x: 3, y: 4 },
        ],
        10,
        5,
        -5,
      ),
    ).toEqual({
      isLine: true,
      p0: { x: 15, y: 15 },
      p1: { x: 35, y: 35 },
      pointsAttr: "",
    });

    expect(
      computeHoverHull(
        [
          { x: 0, y: 0 },
          { x: 1e-6, y: 0 },
        ],
        1,
        0,
        0,
      ),
    ).toEqual({ isLine: true, p0: { x: 0, y: 0 }, p1: { x: 1e-6, y: 0 }, pointsAttr: "" });

    expect(
      computeHoverHull(
        [
          { x: 0, y: 0 },
          { x: 2, y: 0 },
          { x: 1, y: 2 },
        ],
        10,
        1,
        2,
      ),
    ).toEqual({
      isLine: false,
      p0: { x: 1, y: 2 },
      p1: { x: 21, y: 2 },
      pointsAttr: "1.0,2.0 21.0,2.0 11.0,22.0",
    });
  });

  it("computes spiderfied pin positions around the cluster center", () => {
    const items = [makePoint(1, 35.68, 139.76), makePoint(2, 35.68, 139.76)];
    const index = new ClusterIndex(items, { minZoom: 4, maxZoom: 19, radius: 50 });
    const cluster = index.getVisibleNodes(19, {
      minLat: 35,
      maxLat: 36,
      minLng: 139,
      maxLng: 140,
    })[0];

    const data = computeSpiderfiedData(cluster, items, 2, 10, 20);
    expect(data.center).toEqual({ x: cluster.wx * 2 + 10, y: cluster.wy * 2 + 20 });
    expect(data.pins).toHaveLength(2);
    expect(data.pins[0].x).toBe(data.center.x - 28);
    expect(data.pins[1].x).toBe(data.center.x + 28);

    const threeItems = [
      makePoint(1, 35.68, 139.76),
      makePoint(2, 35.68, 139.76),
      makePoint(3, 35.68, 139.76),
    ];
    const expectedOffsets = computeCircleSpiderfyOffsets(3);
    const data3 = computeSpiderfiedData(cluster, threeItems, 2, 10, 20);
    expect(data3.pins).toHaveLength(3);
    expect(data3.pins[0].y).toBe(data3.center.y + expectedOffsets[0].dy);
    expect(data3.pins[1].y).toBe(data3.center.y + expectedOffsets[1].dy);
    expect(data3.pins[2].y).toBe(data3.center.y + expectedOffsets[2].dy);
  });

  it("computes merging-out transient nodes and culls offscreen entries", () => {
    const items = [
      makePoint(1, 35.68, 139.76),
      makePoint(2, 35.72, 139.8),
      makePoint(3, 35.721, 139.801),
      makePoint(4, 42.0, 142.0),
    ];
    const index = new ClusterIndex(items, { minZoom: 4, maxZoom: 19, radius: 50 });
    const bounds = { minLat: 35, maxLat: 43, minLng: 139, maxLng: 143 };
    const prevNodes = index.getVisibleNodes(12, bounds);
    expect(prevNodes).toHaveLength(3);
    const prevLeaf = prevNodes.find((n) => !n.isCluster && n.item?.id === 1)!;
    const prevCluster = prevNodes.find((n) => n.isCluster)!;
    const targetCluster = index.getAncestorAtZoom(prevLeaf, 6)!;

    const scale = 2 ** 8;
    const offsetX = -prevLeaf.wx * scale + 200;
    const offsetY = -prevLeaf.wy * scale + 150;

    const merged = computeMergingOutNodes({
      zoomTransition: { toZoom: 6, prevVisibleNodes: prevNodes },
      visibleKeySet: new Set<string>(),
      clusterIndex: index,
      scale,
      offsetX,
      offsetY,
      viewportWidth: 400,
      viewportHeight: 400,
    });
    expect(merged).toHaveLength(2);
    const leafOut = merged.find((m) => m.node.key === prevLeaf.key)!;
    expect(leafOut.target).toBe(targetCluster);
    expect(leafOut.x).toBe(prevLeaf.wx * scale + offsetX);
    expect(leafOut.y).toBe(prevLeaf.wy * scale + offsetY);
    expect(leafOut.toDx).toBe(targetCluster.wx * scale - prevLeaf.wx * scale);
    expect(leafOut.toDy).toBe(targetCluster.wy * scale - prevLeaf.wy * scale);

    // Skips already-visible keys
    const skipped = computeMergingOutNodes({
      zoomTransition: { toZoom: 6, prevVisibleNodes: prevNodes },
      visibleKeySet: new Set([prevLeaf.key, prevCluster.key]),
      clusterIndex: index,
      scale,
      offsetX,
      offsetY,
      viewportWidth: 400,
      viewportHeight: 400,
    });
    expect(skipped).toHaveLength(0);

    // Culls nodes completely outside viewport + margin
    const offscreen = computeMergingOutNodes({
      zoomTransition: { toZoom: 6, prevVisibleNodes: prevNodes },
      visibleKeySet: new Set<string>(),
      clusterIndex: index,
      scale,
      offsetX: -prevLeaf.wx * scale - 1000 - MERGE_OUT_CULL_MARGIN_PX,
      offsetY: -prevLeaf.wy * scale - 1000 - MERGE_OUT_CULL_MARGIN_PX,
      viewportWidth: 400,
      viewportHeight: 400,
    });
    expect(offscreen).toHaveLength(0);
  });
});
