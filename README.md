# neoclust

[![CI](https://github.com/ulong32/neoclust/actions/workflows/ci.yml/badge.svg)](https://github.com/ulong32/neoclust/actions/workflows/ci.yml)
[![npm version](https://img.shields.io/npm/v/neoclust.svg)](https://www.npmjs.com/package/neoclust)
[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](./LICENSE)

Zero-dependency hierarchical Web Mercator spatial clustering engine built with reusable TypedArray scratch buffers, parent/child zoom trees, convex hull caching, and spiderfy geometry.

## Highlights

- **Zero runtime dependencies**: Pure TypeScript + TypedArrays (`Float64Array`, `Int32Array`, `Uint32Array`, `Uint16Array`, `Uint8Array`).
- **Framework & map-engine agnostic**: Works with Leaflet 2, MapLibre GL, Canvas, SVG, or HTML/DOM overlays—no GeoJSON boilerplate required.
- **Full zoom hierarchy**: Top-down distance clustering (`minZoom: 0`, `maxZoom: 16`, `radius: 50` by default) with `parent` / `children` links, `getAncestorAtZoom`, `getRevealPlan` (exact zoom-to-split or maxZoom spiderfy), `canSplitOnZoom`, and `getMaxZoomClusterKey`.
- **Fast spatial queries**: Accepts `{ minLat, maxLat, minLng, maxLng }` or GeoJSON `[west, south, east, north]` `BBox` tuples with antimeridian (`minLng > maxLng`) wrapping, lazy sorted-latitude `Float64Array` indexing, and `Uint32Array` bitset order restoration (`getVisibleIds`).
- **Flexible aggregate reducer**: Optional `ClusterReducer<TItem, TMeta>` supports simple 2-line immutable reducers (`initial` + `merge`) or zero-allocation Copy-on-Write reducers (`clone` + `isSaturated`).
- **Convex hulls & overlay geometry**: Both world-space (`getLeafHullWorld`) and WGS84 (`getLeafHullLatLng`) convex hulls, plus `neoclust/overlay` helpers for hover polygons, circular spiderfy layouts, and zoom merge-out vectors.

## Installation

```bash
npm install neoclust
# or
pnpm add neoclust
```

## Quick Start

```ts
import { ClusterIndex, type ClusterPoint } from "neoclust";

interface Spot extends ClusterPoint<number> {
  name: string;
  score: number;
}

const spots: Spot[] = [
  { id: 1, lat: 34.797, lng: 135.247, name: "Arima A", score: 4.5 },
  { id: 2, lat: 34.799, lng: 135.249, name: "Arima B", score: 4.8 },
  { id: 3, lat: 35.681, lng: 139.767, name: "Tokyo", score: 4.2 },
];

const index = new ClusterIndex(spots, {
  reducer: {
    initial: (spot) => spot.score,
    merge: (a, b) => Math.max(a, b),
  },
});

// Accepts either [west, south, east, north] BBox or { minLat, maxLat, minLng, maxLng }
const nodes = index.getVisibleNodes(8, [128, 30, 146, 46]);
const plan = index.getRevealPlan(1, 8);
const hullLatLng = index.getLeafHullLatLng(nodes[0]);
```

## Entry Points

- **`neoclust`**: `ClusterIndex`, `releaseScratchBuffers`, Web Mercator projection utilities (`latLngToWorld`, `worldToLat`, `worldToLng`, `worldToLatLng`, `latLngToPixel`, `worldToPixel`, `metersPerPixel`), `computeConvexHull`, and `computeCircleSpiderfyOffsets`.
- **`neoclust/overlay`**: Framework-agnostic overlay geometry helpers (`computeHoverHull`, `computeSpiderfiedData`, `computeMergingOutNodes`, `collectNodeKeys`, `snapHalfPx`).

## Development

```bash
vp install
vp check
pnpm run typecheck
vp test --run
vp pack
pnpm run bench
```

## License

[MIT](./LICENSE) © [ulong32](https://github.com/ulong32)
