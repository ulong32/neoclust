import { performance } from "node:perf_hooks";

import { ClusterIndex, type ClusterPoint, type ClusterReducer } from "../dist/index.mjs";

interface BenchPoint extends ClusterPoint<number> {
  color: number;
}

interface ColorMeta {
  kind: "single" | "split" | "fallback";
  c0: number;
  c1: number;
}

const FALLBACK_META: ColorMeta = Object.freeze({ kind: "fallback", c0: -1, c1: -1 });

const colorReducer: ClusterReducer<BenchPoint, ColorMeta> = {
  initial: (item) => ({ kind: "single", c0: item.color, c1: -1 }),
  clone: (acc) => ({ kind: acc.kind, c0: acc.c0, c1: acc.c1 }),
  isSaturated: (acc) => acc.kind === "fallback",
  merge: (acc, child) => {
    if (child.kind === "fallback") return FALLBACK_META;
    const colors = [child.c0];
    if (child.kind === "split") colors.push(child.c1);
    for (const c of colors) {
      if (c === acc.c0 || c === acc.c1) continue;
      if (acc.kind === "single") {
        acc.kind = "split";
        acc.c1 = c;
      } else {
        return FALLBACK_META;
      }
    }
    return acc;
  },
};

function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function generateJapanPoints(count: number, seed = 42): BenchPoint[] {
  const rand = mulberry32(seed);
  // Seed 24 regional hubs to simulate realistic clustered POI distributions
  const hubs: { lat: number; lng: number }[] = [];
  for (let i = 0; i < 24; i++) {
    hubs.push({
      lat: 31.5 + rand() * 12.0,
      lng: 130.5 + rand() * 11.5,
    });
  }
  const points: BenchPoint[] = [];
  for (let i = 0; i < count; i++) {
    const hub = hubs[i % hubs.length];
    const spread = rand() < 0.7 ? 0.15 : 1.5;
    points.push({
      id: i + 1,
      lat: hub.lat + (rand() - 0.5) * spread,
      lng: hub.lng + (rand() - 0.5) * spread,
      color: i % 16,
    });
  }
  return points;
}

function median(values: number[]): number {
  const sorted = values.toSorted((a, b) => a - b);
  const mid = sorted.length >>> 1;
  return sorted.length % 2 === 1 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
}

function bench(name: string, fn: () => void, warmup = 3, iterations = 15): number {
  for (let i = 0; i < warmup; i++) fn();
  const times: number[] = [];
  for (let i = 0; i < iterations; i++) {
    const t0 = performance.now();
    fn();
    times.push(performance.now() - t0);
  }
  const med = median(times);
  console.log(`  ${name.padEnd(44)} ${med.toFixed(3).padStart(8)} ms (median of ${iterations})`);
  return med;
}

const narrowBounds = { minLat: 35.4, maxLat: 36.0, minLng: 139.3, maxLng: 140.1 };
const wideBounds = { minLat: 24.0, maxLat: 46.0, minLng: 124.0, maxLng: 146.0 };

for (const count of [1_000, 5_000, 20_000]) {
  const points = generateJapanPoints(count);
  console.log(`\n=== ${count.toLocaleString()} points (zoom 4..19, radius 50) ===`);

  const iters = count >= 20_000 ? 7 : 15;
  bench(
    "build (no reducer)",
    () => {
      new ClusterIndex(points, { minZoom: 4, maxZoom: 19, radius: 50 });
    },
    2,
    iters,
  );

  bench(
    "build (with CoW reducer)",
    () => {
      new ClusterIndex(points, { minZoom: 4, maxZoom: 19, radius: 50, reducer: colorReducer });
    },
    2,
    iters,
  );

  const idx = new ClusterIndex(points, {
    minZoom: 4,
    maxZoom: 19,
    radius: 50,
    reducer: colorReducer,
  });
  // Warm up lazy spatial indexes
  idx.getVisibleNodes(10, narrowBounds);
  idx.getVisibleNodes(10, narrowBounds);
  idx.getVisibleIds(narrowBounds);
  idx.getVisibleIds(narrowBounds);

  bench("getVisibleNodes (z=10, narrow, warm x100)", () => {
    for (let i = 0; i < 100; i++) idx.getVisibleNodes(10, narrowBounds);
  });

  bench("getVisibleNodes (z=6, wide, x100)", () => {
    for (let i = 0; i < 100; i++) idx.getVisibleNodes(6, wideBounds);
  });

  bench("getVisibleIds (narrow, warm bitset x100)", () => {
    for (let i = 0; i < 100; i++) idx.getVisibleIds(narrowBounds);
  });

  bench("getRevealPlan (x1000)", () => {
    for (let i = 0; i < 1000; i++) idx.getRevealPlan((i % count) + 1, 6);
  });
}
