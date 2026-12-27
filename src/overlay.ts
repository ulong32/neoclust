import type { ClusterIndex, ClusterNode, ClusterPoint } from "./clusterEngine.js";
import {
  type CircleSpiderfyOptions,
  computeCircleSpiderfyOffsets,
  type Point2D,
} from "./projection.js";

export const MERGE_OUT_CULL_MARGIN_PX = 64;

export function collectNodeKeys(nodes: readonly { key: string }[]): Set<string> {
  const keys = new Set<string>();
  for (let i = 0; i < nodes.length; i++) {
    keys.add(nodes[i].key);
  }
  return keys;
}

export function snapHalfPx(value: number): number {
  return Math.round(value * 2) * 0.5;
}

export interface HoverHullGeometry {
  isLine: boolean;
  p0: Point2D;
  p1: Point2D;
  pointsAttr: string;
}

export function computeHoverHull(
  worldHull: readonly Point2D[],
  scale: number,
  offsetX: number,
  offsetY: number,
): HoverHullGeometry | null {
  if (worldHull.length < 2) return null;

  if (worldHull.length === 2) {
    const p0 = { x: worldHull[0].x * scale + offsetX, y: worldHull[0].y * scale + offsetY };
    const p1 = { x: worldHull[1].x * scale + offsetX, y: worldHull[1].y * scale + offsetY };
    if (Math.abs(p1.x - p0.x) < 1e-6 && Math.abs(p1.y - p0.y) < 1e-6) {
      return null;
    }
    return {
      isLine: true,
      p0,
      p1,
      pointsAttr: "",
    };
  }

  let pointsAttr = "";
  let p0: Point2D = { x: 0, y: 0 };
  let p1: Point2D = { x: 0, y: 0 };
  for (let i = 0; i < worldHull.length; i++) {
    const x = worldHull[i].x * scale + offsetX;
    const y = worldHull[i].y * scale + offsetY;
    if (i === 0) {
      p0 = { x, y };
      pointsAttr = `${x.toFixed(1)},${y.toFixed(1)}`;
    } else {
      if (i === 1) p1 = { x, y };
      pointsAttr += ` ${x.toFixed(1)},${y.toFixed(1)}`;
    }
  }

  return {
    isLine: false,
    p0,
    p1,
    pointsAttr,
  };
}

export interface SpiderfiedPin<TItem extends ClusterPoint = ClusterPoint> {
  item: TItem;
  dx: number;
  dy: number;
  x: number;
  y: number;
}

export interface SpiderfiedData<TItem extends ClusterPoint = ClusterPoint, TMeta = undefined> {
  cluster: ClusterNode<TItem, TMeta>;
  center: Point2D;
  pins: SpiderfiedPin<TItem>[];
}

export function computeSpiderfiedData<TItem extends ClusterPoint, TMeta = undefined>(
  cluster: ClusterNode<TItem, TMeta>,
  leaves: readonly TItem[],
  scale: number,
  offsetX: number,
  offsetY: number,
  spiderfyOptions?: CircleSpiderfyOptions,
): SpiderfiedData<TItem, TMeta> {
  const center: Point2D = {
    x: cluster.wx * scale + offsetX,
    y: cluster.wy * scale + offsetY,
  };
  const offsets = computeCircleSpiderfyOffsets(leaves.length, spiderfyOptions);
  const pins = leaves.map((item, idx) => {
    const off = offsets[idx] ?? { dx: 0, dy: 0 };
    return {
      item,
      dx: off.dx,
      dy: off.dy,
      x: center.x + off.dx,
      y: center.y + off.dy,
    };
  });
  return { cluster, center, pins };
}

export interface ZoomTransitionInput<TItem extends ClusterPoint = ClusterPoint, TMeta = undefined> {
  toZoom: number;
  prevVisibleNodes: readonly ClusterNode<TItem, TMeta>[];
}

export interface MergingOutNode<TItem extends ClusterPoint = ClusterPoint, TMeta = undefined> {
  node: ClusterNode<TItem, TMeta>;
  target: ClusterNode<TItem, TMeta>;
  x: number;
  y: number;
  toDx: number;
  toDy: number;
}

export function computeMergingOutNodes<TItem extends ClusterPoint, TMeta = undefined>(params: {
  zoomTransition: ZoomTransitionInput<TItem, TMeta>;
  visibleKeySet: ReadonlySet<string>;
  clusterIndex: ClusterIndex<TItem, TMeta>;
  scale: number;
  offsetX: number;
  offsetY: number;
  viewportWidth: number;
  viewportHeight: number;
  cullMarginPx?: number;
}): MergingOutNode<TItem, TMeta>[] {
  const {
    zoomTransition,
    visibleKeySet,
    clusterIndex,
    scale,
    offsetX,
    offsetY,
    viewportWidth,
    viewportHeight,
    cullMarginPx = MERGE_OUT_CULL_MARGIN_PX,
  } = params;
  const hasViewportSize = viewportWidth > 0 && viewportHeight > 0;
  const minX = -cullMarginPx;
  const maxX = viewportWidth + cullMarginPx;
  const minY = -cullMarginPx;
  const maxY = viewportHeight + cullMarginPx;
  const out: MergingOutNode<TItem, TMeta>[] = [];

  for (let i = 0; i < zoomTransition.prevVisibleNodes.length; i++) {
    const oldNode = zoomTransition.prevVisibleNodes[i];
    if (visibleKeySet.has(oldNode.key)) continue;

    const target = clusterIndex.getAncestorAtZoom(oldNode, zoomTransition.toZoom);
    if (!target || target.count <= oldNode.count) continue;

    const fromX = oldNode.wx * scale + offsetX;
    const fromY = oldNode.wy * scale + offsetY;
    const toX = target.wx * scale + offsetX;
    const toY = target.wy * scale + offsetY;
    const toDx = toX - fromX;
    const toDy = toY - fromY;
    if (toDx * toDx + toDy * toDy < 1) continue;

    if (hasViewportSize) {
      const fromInView = fromX >= minX && fromX <= maxX && fromY >= minY && fromY <= maxY;
      const toInView = toX >= minX && toX <= maxX && toY >= minY && toY <= maxY;
      if (!fromInView && !toInView) continue;
    }

    out.push({
      node: oldNode,
      target,
      x: fromX,
      y: fromY,
      toDx,
      toDy,
    });
  }
  return out;
}
