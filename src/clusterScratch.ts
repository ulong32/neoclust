const MAX_RETAINED_SCRATCH_ITEMS = 65_536;
const MAX_HASH_CAP = 0x4000_0000;

export interface ClusterScratchBuffers {
  hashMask: number;
  startStamp: number;
  htStamp: Uint16Array | Uint32Array;
  htKeyX: Int32Array;
  htKeyY: Int32Array;
  htHead: Int32Array;
  htTail: Int32Array;
  nextNode: Int32Array;
  nodePx: Float64Array;
  nodePy: Float64Array;
  metaOwned: Uint8Array;
}

// Module-level reusable scratch buffers for ClusterIndex construction (single-threaded JS)
let scratchHashCap = 0;
let scratchStamp = 0;
let scratchHtStamp = new Uint16Array(0);
let scratchHtKeyX = new Int32Array(0);
let scratchHtKeyY = new Int32Array(0);
let scratchHtHead = new Int32Array(0);
let scratchHtTail = new Int32Array(0);

let scratchItemCap = 0;
let scratchNextNode = new Int32Array(0);
let scratchNodePx = new Float64Array(0);
let scratchNodePy = new Float64Array(0);
let scratchMetaOwned = new Uint8Array(0);

export function computeHashCap(itemCount: number): number {
  const target = itemCount * 4;
  let hashCap = 16;
  while (hashCap < target && hashCap < MAX_HASH_CAP) {
    hashCap *= 2;
  }
  return hashCap;
}

export function acquireScratchBuffers(
  itemCount: number,
  zoomLevels: number,
): ClusterScratchBuffers {
  const hashCap = computeHashCap(itemCount);

  if (itemCount > MAX_RETAINED_SCRATCH_ITEMS || zoomLevels >= 0xffff) {
    return {
      hashMask: hashCap - 1,
      startStamp: 0,
      htStamp: zoomLevels >= 0xffff ? new Uint32Array(hashCap) : new Uint16Array(hashCap),
      htKeyX: new Int32Array(hashCap),
      htKeyY: new Int32Array(hashCap),
      htHead: new Int32Array(hashCap),
      htTail: new Int32Array(hashCap),
      nextNode: new Int32Array(itemCount),
      nodePx: new Float64Array(itemCount),
      nodePy: new Float64Array(itemCount),
      metaOwned: new Uint8Array(itemCount),
    };
  }

  if (hashCap > scratchHashCap) {
    scratchHashCap = hashCap;
    scratchHtStamp = new Uint16Array(hashCap);
    scratchHtKeyX = new Int32Array(hashCap);
    scratchHtKeyY = new Int32Array(hashCap);
    scratchHtHead = new Int32Array(hashCap);
    scratchHtTail = new Int32Array(hashCap);
    scratchStamp = 0;
  } else if (scratchStamp + zoomLevels >= 0xffff) {
    scratchHtStamp.fill(0);
    scratchStamp = 0;
  }

  const startStamp = scratchStamp;
  scratchStamp += zoomLevels;

  if (itemCount > scratchItemCap) {
    let cap = Math.max(64, scratchItemCap || 64);
    while (cap < itemCount) cap *= 2;
    scratchItemCap = cap;
    scratchNextNode = new Int32Array(cap);
    scratchNodePx = new Float64Array(cap);
    scratchNodePy = new Float64Array(cap);
    scratchMetaOwned = new Uint8Array(cap);
  }

  return {
    hashMask: hashCap - 1,
    startStamp,
    htStamp: scratchHtStamp,
    htKeyX: scratchHtKeyX,
    htKeyY: scratchHtKeyY,
    htHead: scratchHtHead,
    htTail: scratchHtTail,
    nextNode: scratchNextNode,
    nodePx: scratchNodePx,
    nodePy: scratchNodePy,
    metaOwned: scratchMetaOwned,
  };
}

/**
 * Releases module-level retained TypedArray scratch buffers back to GC.
 * Subsequent `ClusterIndex` builds will reallocate as needed.
 */
export function releaseScratchBuffers(): void {
  scratchHashCap = 0;
  scratchStamp = 0;
  scratchHtStamp = new Uint16Array(0);
  scratchHtKeyX = new Int32Array(0);
  scratchHtKeyY = new Int32Array(0);
  scratchHtHead = new Int32Array(0);
  scratchHtTail = new Int32Array(0);

  scratchItemCap = 0;
  scratchNextNode = new Int32Array(0);
  scratchNodePx = new Float64Array(0);
  scratchNodePy = new Float64Array(0);
  scratchMetaOwned = new Uint8Array(0);
}

export function lowerBound(arr: Float64Array, target: number): number {
  let lo = 0;
  let hi = arr.length;
  while (lo < hi) {
    const mid = (lo + hi) >>> 1;
    if (arr[mid] < target) {
      lo = mid + 1;
    } else {
      hi = mid;
    }
  }
  return lo;
}

export function upperBound(arr: Float64Array, target: number): number {
  let lo = 0;
  let hi = arr.length;
  while (lo < hi) {
    const mid = (lo + hi) >>> 1;
    if (arr[mid] <= target) {
      lo = mid + 1;
    } else {
      hi = mid;
    }
  }
  return lo;
}
