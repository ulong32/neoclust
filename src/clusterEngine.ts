import { acquireScratchBuffers, lowerBound, upperBound } from "./clusterScratch.js";
import {
  computeConvexHull,
  type LatLng,
  type Point2D,
  worldToLatLng,
  worldX,
  worldY,
} from "./projection.js";

export type ClusterPointId = number | string;

export interface ClusterBounds {
  minLat: number;
  maxLat: number;
  minLng: number;
  maxLng: number;
}

/** GeoJSON / MapLibre style bounding box tuple: `[west, south, east, north]`. */
export type BBox = readonly [west: number, south: number, east: number, north: number];

export type BoundsInput = ClusterBounds | BBox;

export interface ClusterPoint<TId extends ClusterPointId = ClusterPointId> {
  id: TId;
  lat: number;
  lng: number;
  wx?: number;
  wy?: number;
}

export interface ClusterReducer<TItem extends ClusterPoint, TMeta> {
  /** Creates the initial aggregate metadata for a leaf item. */
  initial(item: TItem): TMeta;
  /**
   * Merges `child` metadata into `acc` and returns the combined metadata.
   * When `clone` is provided, `acc` is cloned once on first merge (Copy-on-Write)
   * and may be mutated in place. When `clone` is omitted, treat `acc` as immutable
   * and return a new value (ideal for primitives such as numbers or bitmasks).
   */
  merge(acc: TMeta, child: TMeta): TMeta;
  /** Optional Copy-on-Write cloner called once before the first in-place `merge`. */
  clone?(acc: TMeta): TMeta;
  /** Optional short-circuit predicate when an aggregate reaches a terminal/saturated state. */
  isSaturated?(acc: TMeta): boolean;
}

export interface ClusterIndexOptions<TItem extends ClusterPoint, TMeta = undefined> {
  /** Minimum zoom level to build (default: 0). */
  minZoom?: number;
  /** Maximum zoom level to build (default: 16). */
  maxZoom?: number;
  /** Clustering radius in pixels (default: 50). */
  radius?: number;
  /** Optional aggregate metadata reducer. */
  reducer?: ClusterReducer<TItem, TMeta>;
}

export interface ClusterNode<TItem extends ClusterPoint = ClusterPoint, TMeta = undefined> {
  readonly key: string;
  readonly zoom: number;
  readonly isCluster: boolean;
  readonly lat: number;
  readonly lng: number;
  readonly wx: number;
  readonly wy: number;
  readonly count: number;
  readonly bounds: Readonly<ClusterBounds>;
  readonly item?: TItem;
  readonly meta: TMeta;
  readonly parent?: ClusterNode<TItem, TMeta>;
  readonly children: readonly ClusterNode<TItem, TMeta>[];
}

interface MutableClusterNode<TItem extends ClusterPoint, TMeta> {
  key: string;
  zoom: number;
  isCluster: boolean;
  lat: number;
  lng: number;
  wx: number;
  wy: number;
  count: number;
  bounds: ClusterBounds;
  item?: TItem;
  meta: TMeta;
  parent?: MutableClusterNode<TItem, TMeta>;
  children: MutableClusterNode<TItem, TMeta>[];
}

export interface RevealPlan {
  targetZoom: number;
  lat: number;
  lng: number;
  needsSpiderfy: boolean;
  clusterKeyAtMaxZoom?: string;
}

interface SortedLatLevel<TItem extends ClusterPoint, TMeta> {
  lats: Float64Array;
  lngs: Float64Array;
  nodes: ClusterNode<TItem, TMeta>[];
}

interface SortedLeafLatIndex {
  lats: Float64Array;
  lngs: Float64Array;
  origIdx: Int32Array;
}

const SPATIAL_INDEX_THRESHOLD = 64;

function normalizeBounds(input: BoundsInput): ClusterBounds {
  if (Array.isArray(input)) {
    return {
      minLng: input[0],
      minLat: input[1],
      maxLng: input[2],
      maxLat: input[3],
    };
  }
  return input as ClusterBounds;
}

/**
 * Multi-zoom hierarchical spatial cluster index featuring top-down distance clustering,
 * parent/child tree links, lazy sorted-latitude queries (including antimeridian wrapping),
 * convex hulls, reveal planning, and optional immutable or Copy-on-Write aggregate reducers.
 */
export class ClusterIndex<TItem extends ClusterPoint = ClusterPoint, TMeta = undefined> {
  readonly minZoom: number;
  readonly maxZoom: number;
  readonly radius: number;

  private readonly reducer?: ClusterReducer<TItem, TMeta>;
  private readonly levels = new Map<number, ClusterNode<TItem, TMeta>[]>();
  private readonly sortedLevels = new Map<number, SortedLatLevel<TItem, TMeta>>();
  private readonly levelQueryCount = new Map<number, number>();
  private readonly nodesByZoomAndKey = new Map<number, Map<string, ClusterNode<TItem, TMeta>>>();
  private readonly leafById = new Map<TItem["id"], ClusterNode<TItem, TMeta>>();
  private readonly leafNodes: ClusterNode<TItem, TMeta>[] = [];
  private readonly minLeafLat: number = Infinity;
  private readonly maxLeafLat: number = -Infinity;
  private leafQueryCount = 0;
  private visibleBitset: Uint32Array | null = null;
  private sortedLeaves: SortedLeafLatIndex | null = null;
  private readonly leavesCache = new WeakMap<ClusterNode<TItem, TMeta>, TItem[]>();
  private readonly hullWorldCache = new WeakMap<ClusterNode<TItem, TMeta>, Point2D[]>();

  constructor(items: readonly TItem[], options?: ClusterIndexOptions<TItem, TMeta>) {
    this.minZoom = options?.minZoom ?? 0;
    this.maxZoom = options?.maxZoom ?? 16;
    this.radius = options?.radius ?? 50;
    this.reducer = options?.reducer;

    const itemCount = items.length;
    if (itemCount === 0) {
      for (let z = this.minZoom; z <= this.maxZoom; z++) {
        this.levels.set(z, []);
      }
      return;
    }

    // Build level maxZoom + 1 from raw items
    const { leaves, minLeafLat, maxLeafLat } = this.buildLeafNodes(items);
    this.minLeafLat = minLeafLat;
    this.maxLeafLat = maxLeafLat;
    this.leafNodes = leaves;

    this.buildHierarchy(leaves);
  }

  /** Total number of indexed leaf items. */
  get size(): number {
    return this.leafNodes.length;
  }

  /** Returns the original indexed item by ID, or `undefined` if not present. */
  getItem(itemId: TItem["id"]): TItem | undefined {
    return this.leafById.get(itemId)?.item;
  }

  private buildLeafNodes(items: readonly TItem[]): {
    leaves: MutableClusterNode<TItem, TMeta>[];
    minLeafLat: number;
    maxLeafLat: number;
  } {
    const itemCount = items.length;
    const reducer = this.reducer;
    let minLeafLat = Infinity;
    let maxLeafLat = -Infinity;
    const leaves: MutableClusterNode<TItem, TMeta>[] = Array.from<MutableClusterNode<TItem, TMeta>>(
      {
        length: itemCount,
      },
    );
    for (let i = 0; i < itemCount; i++) {
      const item = items[i];
      if (item.lat < minLeafLat) minLeafLat = item.lat;
      if (item.lat > maxLeafLat) maxLeafLat = item.lat;
      const leaf: MutableClusterNode<TItem, TMeta> = {
        key: `p:${item.id}`,
        zoom: this.maxZoom + 1,
        isCluster: false,
        lat: item.lat,
        lng: item.lng,
        wx: item.wx ?? worldX(item.lng),
        wy: item.wy ?? worldY(item.lat),
        count: 1,
        bounds: {
          minLat: item.lat,
          maxLat: item.lat,
          minLng: item.lng,
          maxLng: item.lng,
        },
        item,
        meta: reducer ? reducer.initial(item) : (undefined as TMeta),
        parent: undefined,
        children: [],
      };
      leaves[i] = leaf;
      this.leafById.set(item.id, leaf);
    }
    return { leaves, minLeafLat, maxLeafLat };
  }

  private buildHierarchy(initialLevel: MutableClusterNode<TItem, TMeta>[]): void {
    const r = this.radius;
    const r2 = r * r;
    const invR = 1 / r;
    let clusterSeq = 1;
    let prevLevel = initialLevel;

    const zoomCount = this.maxZoom - this.minZoom + 1;
    const {
      hashMask,
      startStamp,
      htStamp,
      htKeyX,
      htKeyY,
      htHead,
      htTail,
      nextNode,
      nodePx,
      nodePy,
      metaOwned,
    } = acquireScratchBuffers(initialLevel.length, zoomCount);

    let stamp = startStamp;
    for (let z = this.maxZoom; z >= this.minZoom; z--) {
      stamp++;
      const scale = 2 ** z;
      const levelNodes: MutableClusterNode<TItem, TMeta>[] = [];
      const mergedNodes: MutableClusterNode<TItem, TMeta>[] = [];

      for (let i = 0; i < prevLevel.length; i++) {
        const child = prevLevel[i];
        const px = child.wx * scale;
        const py = child.wy * scale;
        const cellX = Math.floor(px * invR);
        const cellY = Math.floor(py * invR);

        let bestIdx = -1;
        let bestDistSq = r2;
        let centerSlot = -1;

        for (let dx = -1; dx <= 1; dx++) {
          const cx = cellX + dx;
          const hx = Math.imul(cx, 73856093);
          for (let dy = -1; dy <= 1; dy++) {
            const cy = cellY + dy;
            let slot = (hx ^ Math.imul(cy, 19349663)) & hashMask;
            while (htStamp[slot] === stamp) {
              if (htKeyX[slot] === cx && htKeyY[slot] === cy) {
                if (dx === 0 && dy === 0) centerSlot = slot;
                let idx = htHead[slot];
                while (idx !== -1) {
                  const ddx = px - nodePx[idx];
                  const ddy = py - nodePy[idx];
                  const distSq = ddx * ddx + ddy * ddy;
                  if (distSq <= bestDistSq) {
                    bestDistSq = distSq;
                    bestIdx = idx;
                  }
                  idx = nextNode[idx];
                }
                break;
              }
              slot = (slot + 1) & hashMask;
            }
            if (dx === 0 && dy === 0 && centerSlot === -1) {
              centerSlot = slot;
            }
          }
        }

        if (bestIdx !== -1) {
          clusterSeq = this.mergeIntoNode(
            levelNodes[bestIdx],
            child,
            z,
            clusterSeq,
            metaOwned,
            bestIdx,
            mergedNodes,
          );
        } else {
          const key = child.isCluster ? `c:${z}:${clusterSeq++}` : child.key;
          const nodeIdx = levelNodes.length;
          const node: MutableClusterNode<TItem, TMeta> = {
            key,
            zoom: z,
            isCluster: child.isCluster,
            lat: child.lat,
            lng: child.lng,
            wx: child.wx,
            wy: child.wy,
            count: child.count,
            bounds: child.bounds,
            item: child.item,
            meta: child.meta,
            parent: undefined,
            children: [child],
          };
          child.parent = node;
          levelNodes.push(node);
          nodePx[nodeIdx] = px;
          nodePy[nodeIdx] = py;
          metaOwned[nodeIdx] = 0;
          nextNode[nodeIdx] = -1;

          if (htStamp[centerSlot] === stamp) {
            nextNode[htTail[centerSlot]] = nodeIdx;
            htTail[centerSlot] = nodeIdx;
          } else {
            htStamp[centerSlot] = stamp;
            htKeyX[centerSlot] = cellX;
            htKeyY[centerSlot] = cellY;
            htHead[centerSlot] = nodeIdx;
            htTail[centerSlot] = nodeIdx;
          }
        }
      }

      // Recompute Web Mercator world coordinates only for nodes that merged at this level
      for (let i = 0; i < mergedNodes.length; i++) {
        const n = mergedNodes[i];
        n.wx = worldX(n.lng);
        n.wy = worldY(n.lat);
      }

      this.levels.set(z, levelNodes);
      prevLevel = levelNodes;
    }
  }

  private mergeIntoNode(
    best: MutableClusterNode<TItem, TMeta>,
    child: MutableClusterNode<TItem, TMeta>,
    zoom: number,
    clusterSeq: number,
    metaOwned: Uint8Array,
    bestIdx: number,
    mergedNodes: MutableClusterNode<TItem, TMeta>[],
  ): number {
    if (best.children.length === 1) {
      // Clone bounds once on first merge (Copy-on-Write)
      best.bounds = {
        minLat: best.bounds.minLat,
        maxLat: best.bounds.maxLat,
        minLng: best.bounds.minLng,
        maxLng: best.bounds.maxLng,
      };
      mergedNodes.push(best);
    }

    const totalCount = best.count + child.count;
    best.lat = (best.lat * best.count + child.lat * child.count) / totalCount;
    best.lng = (best.lng * best.count + child.lng * child.count) / totalCount;
    best.count = totalCount;

    if (child.bounds.minLat < best.bounds.minLat) best.bounds.minLat = child.bounds.minLat;
    if (child.bounds.maxLat > best.bounds.maxLat) best.bounds.maxLat = child.bounds.maxLat;
    if (child.bounds.minLng < best.bounds.minLng) best.bounds.minLng = child.bounds.minLng;
    if (child.bounds.maxLng > best.bounds.maxLng) best.bounds.maxLng = child.bounds.maxLng;

    const reducer = this.reducer;
    if (reducer) {
      const isSat = reducer.isSaturated;
      if (!isSat || !isSat(best.meta)) {
        if (isSat && isSat(child.meta)) {
          best.meta = child.meta;
        } else {
          if (reducer.clone && metaOwned[bestIdx] === 0) {
            best.meta = reducer.clone(best.meta);
            metaOwned[bestIdx] = 1;
          }
          best.meta = reducer.merge(best.meta, child.meta);
        }
      }
    }

    let nextSeq = clusterSeq;
    if (!best.isCluster) {
      best.isCluster = true;
      best.key = `c:${zoom}:${nextSeq++}`;
      best.item = undefined;
    }

    best.children.push(child);
    child.parent = best;
    return nextSeq;
  }

  clampZoom(zoom: number): number {
    return Math.max(this.minZoom, Math.min(this.maxZoom, Math.round(zoom)));
  }

  private isWideLatSpan(minLat: number, maxLat: number): boolean {
    return (
      this.maxLeafLat > this.minLeafLat &&
      maxLat - minLat > (this.maxLeafLat - this.minLeafLat) * 0.5
    );
  }

  private scanNodesInBounds(
    nodes: readonly ClusterNode<TItem, TMeta>[],
    bounds: ClusterBounds,
  ): ClusterNode<TItem, TMeta>[] {
    const { minLat, maxLat, minLng, maxLng } = bounds;
    const wraps = minLng > maxLng;
    const visible: ClusterNode<TItem, TMeta>[] = [];
    for (let i = 0; i < nodes.length; i++) {
      const node = nodes[i];
      if (
        node.lat >= minLat &&
        node.lat <= maxLat &&
        (wraps
          ? node.lng >= minLng || node.lng <= maxLng
          : node.lng >= minLng && node.lng <= maxLng)
      ) {
        visible.push(node);
      }
    }
    return visible;
  }

  private scanLeafIdsInBounds(bounds: ClusterBounds): TItem["id"][] {
    const leaves = this.leafNodes;
    const { minLat, maxLat, minLng, maxLng } = bounds;
    const wraps = minLng > maxLng;
    const visibleIds: TItem["id"][] = [];
    for (let i = 0; i < leaves.length; i++) {
      const leaf = leaves[i];
      if (
        leaf.lat >= minLat &&
        leaf.lat <= maxLat &&
        (wraps
          ? leaf.lng >= minLng || leaf.lng <= maxLng
          : leaf.lng >= minLng && leaf.lng <= maxLng)
      ) {
        visibleIds.push(leaf.item!.id);
      }
    }
    return visibleIds;
  }

  getVisibleNodes(zoom: number, boundsInput: BoundsInput): ClusterNode<TItem, TMeta>[] {
    const z = this.clampZoom(zoom);
    const nodes = this.levels.get(z);
    if (!nodes || nodes.length === 0) return [];

    const bounds = normalizeBounds(boundsInput);
    const { minLat, maxLat, minLng, maxLng } = bounds;
    if (nodes.length < SPATIAL_INDEX_THRESHOLD) {
      return this.scanNodesInBounds(nodes, bounds);
    }

    let sorted = this.sortedLevels.get(z);
    if (!sorted) {
      const qCount = (this.levelQueryCount.get(z) ?? 0) + 1;
      this.levelQueryCount.set(z, qCount);
      // Avoid O(N log N) sorting on first query or wide viewport spans
      if (qCount === 1 || this.isWideLatSpan(minLat, maxLat)) {
        return this.scanNodesInBounds(nodes, bounds);
      }

      const len = nodes.length;
      const sortedNodes = nodes.toSorted((a, b) => a.lat - b.lat);
      const lats = new Float64Array(len);
      const lngs = new Float64Array(len);
      for (let i = 0; i < len; i++) {
        lats[i] = sortedNodes[i].lat;
        lngs[i] = sortedNodes[i].lng;
      }
      sorted = { lats, lngs, nodes: sortedNodes };
      this.sortedLevels.set(z, sorted);
    }

    const { lats, lngs, nodes: sortedNodes } = sorted;
    const end = upperBound(lats, maxLat);
    const wraps = minLng > maxLng;
    const visible: ClusterNode<TItem, TMeta>[] = [];
    for (let i = lowerBound(lats, minLat); i < end; i++) {
      const lng = lngs[i];
      if (wraps ? lng >= minLng || lng <= maxLng : lng >= minLng && lng <= maxLng) {
        visible.push(sortedNodes[i]);
      }
    }
    return visible;
  }

  /**
   * Returns IDs of all leaf items inside `boundsInput`, preserving original input order.
   */
  getVisibleIds(boundsInput: BoundsInput): TItem["id"][] {
    const leaves = this.leafNodes;
    const len = leaves.length;
    if (len === 0) return [];

    const bounds = normalizeBounds(boundsInput);
    const { minLat, maxLat, minLng, maxLng } = bounds;
    if (len < SPATIAL_INDEX_THRESHOLD) {
      return this.scanLeafIdsInBounds(bounds);
    }

    let sorted = this.sortedLeaves;
    if (!sorted) {
      const qCount = ++this.leafQueryCount;
      // Avoid O(N log N) sorting on first query or wide viewport spans
      if (qCount === 1 || this.isWideLatSpan(minLat, maxLat)) {
        return this.scanLeafIdsInBounds(bounds);
      }

      const order = Array.from<number>({ length: len });
      for (let i = 0; i < len; i++) order[i] = i;
      order.sort((a, b) => leaves[a].lat - leaves[b].lat || a - b);
      const lats = new Float64Array(len);
      const lngs = new Float64Array(len);
      const origIdx = new Int32Array(len);
      for (let i = 0; i < len; i++) {
        const idx = order[i];
        const leaf = leaves[idx];
        lats[i] = leaf.lat;
        lngs[i] = leaf.lng;
        origIdx[i] = idx;
      }
      sorted = { lats, lngs, origIdx };
      this.sortedLeaves = sorted;
    }

    const { lats, lngs, origIdx } = sorted;
    const start = lowerBound(lats, minLat);
    if (start >= len || lats[start] > maxLat) return [];
    const end = upperBound(lats, maxLat);

    // For wide latitude bands (>50% of leaves), direct scan avoids bitset overhead
    if (end - start > len >>> 1) {
      return this.scanLeafIdsInBounds(bounds);
    }

    // Restore original input order in O(M + N/32) via a reusable bitset
    let bitset = this.visibleBitset;
    if (!bitset) {
      bitset = new Uint32Array((len + 31) >>> 5);
      this.visibleBitset = bitset;
    }

    const wraps = minLng > maxLng;
    let matchCount = 0;
    let singleOrigIdx = -1;
    let minWord = bitset.length;
    let maxWord = -1;

    for (let i = start; i < end; i++) {
      const lng = lngs[i];
      if (wraps ? lng >= minLng || lng <= maxLng : lng >= minLng && lng <= maxLng) {
        const oIdx = origIdx[i];
        const wordIdx = oIdx >>> 5;
        bitset[wordIdx] |= 1 << (oIdx & 31);
        if (wordIdx < minWord) minWord = wordIdx;
        if (wordIdx > maxWord) maxWord = wordIdx;
        matchCount++;
        singleOrigIdx = oIdx;
      }
    }

    if (matchCount === 0) return [];
    if (matchCount === 1) {
      bitset[minWord] = 0;
      return [leaves[singleOrigIdx].item!.id];
    }

    const visibleIds: TItem["id"][] = [];
    for (let w = minWord; w <= maxWord; w++) {
      let word = bitset[w];
      if (word === 0) continue;
      bitset[w] = 0;
      const base = w << 5;
      while (word !== 0) {
        const lsb = word & -word;
        visibleIds.push(leaves[base + (31 - Math.clz32(lsb))].item!.id);
        word ^= lsb;
      }
    }
    return visibleIds;
  }

  getNodeByKey(zoom: number, key: string): ClusterNode<TItem, TMeta> | undefined {
    const z = this.clampZoom(zoom);
    let keyMap = this.nodesByZoomAndKey.get(z);
    if (!keyMap) {
      keyMap = new Map<string, ClusterNode<TItem, TMeta>>();
      const nodes = this.levels.get(z);
      if (nodes) {
        for (let i = 0; i < nodes.length; i++) {
          keyMap.set(nodes[i].key, nodes[i]);
        }
      }
      this.nodesByZoomAndKey.set(z, keyMap);
    }
    return keyMap.get(key);
  }

  /**
   * Returns leaf items under `node`. Supports optional pagination via `(limit, offset)`.
   * When called with no pagination arguments, returns a cached array reference.
   */
  getLeaves(node: ClusterNode<TItem, TMeta>, limit?: number, offset = 0): TItem[] {
    let leaves = this.leavesCache.get(node);
    if (!leaves) {
      leaves = [];
      const stack: ClusterNode<TItem, TMeta>[] = [node];
      while (stack.length > 0) {
        const curr = stack.pop()!;
        if (!curr.isCluster && curr.item) {
          leaves.push(curr.item);
          continue;
        }
        const children = curr.children;
        for (let i = children.length - 1; i >= 0; i--) {
          stack.push(children[i]);
        }
      }
      this.leavesCache.set(node, leaves);
    }

    if (limit === undefined && offset === 0) {
      return leaves;
    }
    const start = Math.max(0, offset);
    return limit === undefined
      ? leaves.slice(start)
      : leaves.slice(start, start + Math.max(0, limit));
  }

  /**
   * Returns the convex hull of all leaf points under `node` in Web Mercator world coordinates.
   * Reuses precomputed `(wx, wy)` on leaf nodes and caches the hull per cluster node.
   */
  getLeafHullWorld(node: ClusterNode<TItem, TMeta>): readonly Point2D[] {
    const cached = this.hullWorldCache.get(node);
    if (cached) return cached;

    const pts: Point2D[] = [];
    const stack: ClusterNode<TItem, TMeta>[] = [node];
    while (stack.length > 0) {
      const curr = stack.pop()!;
      if (!curr.isCluster) {
        pts.push({ x: curr.wx, y: curr.wy });
        continue;
      }
      const children = curr.children;
      for (let i = children.length - 1; i >= 0; i--) {
        stack.push(children[i]);
      }
    }
    const hull = computeConvexHull(pts, 1e-11);
    this.hullWorldCache.set(node, hull);
    return hull;
  }

  /**
   * Returns the convex hull of all leaf points under `node` as WGS84 `{ lat, lng }` vertices,
   * suitable for MapLibre GeoJSON polygons or Leaflet `L.polygon`.
   */
  getLeafHullLatLng(node: ClusterNode<TItem, TMeta>): LatLng[] {
    const worldHull = this.getLeafHullWorld(node);
    const out: LatLng[] = Array.from<LatLng>({ length: worldHull.length });
    for (let i = 0; i < worldHull.length; i++) {
      out[i] = worldToLatLng(worldHull[i].x, worldHull[i].y);
    }
    return out;
  }

  getAncestorAtZoom(
    node: ClusterNode<TItem, TMeta>,
    targetZoom: number,
  ): ClusterNode<TItem, TMeta> | null {
    const z = this.clampZoom(targetZoom);
    let curr: ClusterNode<TItem, TMeta> | undefined = node;
    while (curr && curr.zoom > z) {
      curr = curr.parent;
    }
    return curr && curr.zoom === z ? curr : null;
  }

  getNodeForItemAtZoom(itemId: TItem["id"], zoom: number): ClusterNode<TItem, TMeta> | null {
    const leaf = this.leafById.get(itemId);
    if (!leaf) return null;
    return this.getAncestorAtZoom(leaf, zoom);
  }

  getRevealPlan(itemId: TItem["id"], currentZoom: number): RevealPlan | null {
    const leaf = this.leafById.get(itemId);
    if (!leaf) return null;

    const z0 = this.clampZoom(currentZoom);
    let nodeAtCurrent: ClusterNode<TItem, TMeta> | undefined;
    let lowestSplitZoom = this.maxZoom + 1;
    let clusterAtMax: ClusterNode<TItem, TMeta> | undefined;

    let curr: ClusterNode<TItem, TMeta> | undefined = leaf.parent;
    while (curr && curr.zoom >= this.minZoom) {
      const z = curr.zoom;
      if (z === z0) {
        nodeAtCurrent = curr;
      } else if (z > z0 && z <= this.maxZoom && !curr.isCluster && z < lowestSplitZoom) {
        lowestSplitZoom = z;
      }
      if (z === this.maxZoom) {
        clusterAtMax = curr;
      }
      curr = curr.parent;
    }

    if (nodeAtCurrent && !nodeAtCurrent.isCluster) {
      return {
        targetZoom: z0,
        lat: leaf.lat,
        lng: leaf.lng,
        needsSpiderfy: false,
      };
    }

    if (lowestSplitZoom <= this.maxZoom) {
      return {
        targetZoom: lowestSplitZoom,
        lat: leaf.lat,
        lng: leaf.lng,
        needsSpiderfy: false,
      };
    }

    if (!clusterAtMax) return null;
    return {
      targetZoom: this.maxZoom,
      lat: clusterAtMax.lat,
      lng: clusterAtMax.lng,
      needsSpiderfy: true,
      clusterKeyAtMaxZoom: clusterAtMax.key,
    };
  }

  private descendSingleChildChain(node: ClusterNode<TItem, TMeta>): ClusterNode<TItem, TMeta> {
    let curr: ClusterNode<TItem, TMeta> = node;
    while (curr.zoom < this.maxZoom && curr.children.length === 1) {
      curr = curr.children[0];
    }
    return curr;
  }

  canSplitOnZoom(node: ClusterNode<TItem, TMeta>): boolean {
    if (!node.isCluster || node.zoom >= this.maxZoom) return false;
    const curr = this.descendSingleChildChain(node);
    return !(curr.zoom === this.maxZoom && curr.count === node.count && curr.isCluster);
  }

  getMaxZoomClusterKey(node: ClusterNode<TItem, TMeta>): string | null {
    if (!node.isCluster) return null;
    const curr = this.descendSingleChildChain(node);
    return curr.zoom === this.maxZoom && curr.isCluster ? curr.key : null;
  }
}
