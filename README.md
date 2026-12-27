# neoclust

Zero-dependency hierarchical Web Mercator spatial clustering engine built with reusable TypedArray scratch buffers, parent/child zoom trees, convex hull caching, and spiderfy geometry.

## Highlights

- **Zero runtime dependencies**: Pure TypeScript + TypedArrays (`Float64Array`, `Int32Array`, `Uint32Array`, `Uint16Array`, `Uint8Array`).
- **Framework & map-engine agnostic**: Works with Leaflet 2, MapLibre GL, Canvas, SVG, or HTML/DOM overlays.
- **Full zoom hierarchy**: Top-down distance clustering with `parent` / `children` links, `getAncestorAtZoom`, `getRevealPlan` (exact zoom-to-split or maxZoom spiderfy), `canSplitOnZoom`, and `getMaxZoomClusterKey`.
- **Fast spatial queries**: Lazy sorted-latitude `Float64Array` index with binary search and `Uint32Array` bitset order restoration (`getVisibleIds`).
- **Copy-on-Write aggregate reducer**: Optional `ClusterReducer<TItem, TMeta>` with CoW cloning and `isSaturated` short-circuiting.
- **Overlay geometry subpath (`neoclust/overlay`)**: Pure helpers for hover convex hull polygons, circular spiderfy layouts, and zoom merge-out transition vectors.

## Quick Start

```ts
import { ClusterIndex, type ClusterPoint } from "neoclust";

interface Spot extends ClusterPoint<number> {
  name: string;
}

const spots: Spot[] = [
  { id: 1, lat: 34.797, lng: 135.247, name: "Arima A" },
  { id: 2, lat: 34.799, lng: 135.249, name: "Arima B" },
  { id: 3, lat: 35.681, lng: 139.767, name: "Tokyo" },
];

const index = new ClusterIndex(spots, {
  minZoom: 4,
  maxZoom: 19,
  radius: 50,
});

const nodes = index.getVisibleNodes(8, {
  minLat: 30,
  maxLat: 46,
  minLng: 128,
  maxLng: 146,
});

const plan = index.getRevealPlan(1, 8);
```

## Development

```bash
vp install
vp test --run
vp check
vp pack
```
