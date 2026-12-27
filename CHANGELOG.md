# Changelog

All notable changes to this project will be documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [Unreleased]

### Added

- Initial public release preparation (`0.1.0`):
  - Zero-dependency hierarchical Web Mercator spatial clustering engine (`ClusterIndex`) with reusable TypedArray scratch buffers (`releaseScratchBuffers`).
  - Full zoom hierarchy (`minZoom: 0`, `maxZoom: 16`, `radius: 50` defaults) with `parent`/`children` links, `getAncestorAtZoom`, `getRevealPlan`, `canSplitOnZoom`, and `getMaxZoomClusterKey`.
  - Spatial queries supporting `{ minLat, maxLat, minLng, maxLng }` and GeoJSON `[west, south, east, north]` `BBox` tuples with antimeridian wrapping, plus `getVisibleNodes`, `getVisibleIds`, `getItem`, and paginated `getLeaves`.
  - Optional `ClusterReducer` supporting both immutable (`initial` + `merge`) and Copy-on-Write (`clone` + `isSaturated`) aggregation.
  - Web Mercator projection helpers (`latLngToWorld`, `worldToLat`, `worldToLng`, `worldToLatLng`, `latLngToPixel`, `worldToPixel`, `metersPerPixel`), convex hull (`computeConvexHull`, `getLeafHullWorld`, `getLeafHullLatLng`), and circular spiderfy offsets (`computeCircleSpiderfyOffsets`).
  - `neoclust/overlay` subpath exports (`computeHoverHull`, `computeSpiderfiedData`, `computeMergingOutNodes`, `collectNodeKeys`, `snapHalfPx`).
