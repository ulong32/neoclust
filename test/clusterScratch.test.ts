import { describe, expect, it, vi } from "vite-plus/test";

import { computeHashCap, lowerBound, upperBound } from "../src/clusterScratch.js";

describe("clusterScratch", () => {
  it("computes power-of-two hash capacity with minimum 16, 4x load factor, and MAX_HASH_CAP ceiling", () => {
    expect(computeHashCap(0)).toBe(16);
    expect(computeHashCap(4)).toBe(16);
    expect(computeHashCap(5)).toBe(32);
    expect(computeHashCap(10)).toBe(64);
    expect(computeHashCap(0x1000_0000)).toBe(0x4000_0000);
    expect(computeHashCap(0x1000_0001)).toBe(0x4000_0000);
  });

  it("reuses module scratch buffers for normal sizes and allocates dedicated ones for huge counts", async () => {
    vi.resetModules();
    const mod = await import("../src/clusterScratch.js");

    const a = mod.acquireScratchBuffers(32, 16);
    const b = mod.acquireScratchBuffers(32, 16);
    expect(a.htStamp).toBe(b.htStamp);
    expect(b.startStamp).toBe(a.startStamp + 16);
    expect(a.hashMask).toBe(computeHashCap(32) - 1);
    expect(a.nextNode.length).toBe(64);

    const sameCap = mod.acquireScratchBuffers(64, 4);
    expect(sameCap.nextNode).toBe(a.nextNode);
    expect(sameCap.htStamp.length).toBe(computeHashCap(64));
    expect(sameCap.htStamp).not.toBe(a.htStamp);
    expect(sameCap.startStamp).toBe(0);

    const smaller = mod.acquireScratchBuffers(8, 4);
    expect(smaller.nextNode).toBe(a.nextNode);
    expect(smaller.htStamp).toBe(sameCap.htStamp);
    expect(smaller.startStamp).toBe(4);

    const grownExact = mod.acquireScratchBuffers(128, 16);
    expect(grownExact.nextNode.length).toBe(128);
    expect(grownExact.htStamp.length).toBe(computeHashCap(128));
    expect(grownExact.startStamp).toBe(0);

    const afterGrow = mod.acquireScratchBuffers(8, 16);
    expect(afterGrow.htStamp).toBe(grownExact.htStamp);
    expect(afterGrow.startStamp).toBe(16);

    const maxRetained = mod.acquireScratchBuffers(65_536, 4);
    expect(maxRetained.nextNode.length).toBe(65_536);
    const maxRetainedAgain = mod.acquireScratchBuffers(65_536, 4);
    expect(maxRetainedAgain.htStamp).toBe(maxRetained.htStamp);
    expect(maxRetainedAgain.startStamp).toBe(maxRetained.startStamp + 4);

    // Explicit release resets retained buffers so next acquisition allocates fresh ones
    mod.releaseScratchBuffers();
    const afterRelease = mod.acquireScratchBuffers(32, 8);
    expect(afterRelease.htStamp).not.toBe(maxRetained.htStamp);
    expect(afterRelease.startStamp).toBe(0);
    expect(afterRelease.nextNode.length).toBe(64);

    const hugeItems = mod.acquireScratchBuffers(65_537, 16);
    expect(hugeItems.htStamp).toBeInstanceOf(Uint16Array);
    expect(hugeItems.htStamp).not.toBe(afterRelease.htStamp);
    expect(hugeItems.nextNode.length).toBe(65_537);
    expect(hugeItems.startStamp).toBe(0);
    expect(hugeItems.hashMask).toBe(computeHashCap(65_537) - 1);

    const exactMaxZoom = mod.acquireScratchBuffers(8, 0xffff);
    expect(exactMaxZoom.htStamp).toBeInstanceOf(Uint32Array);
    expect(exactMaxZoom.startStamp).toBe(0);
    expect(exactMaxZoom.hashMask).toBe(computeHashCap(8) - 1);

    const overMaxZoom = mod.acquireScratchBuffers(8, 0x10000);
    expect(overMaxZoom.htStamp).toBeInstanceOf(Uint32Array);
    expect(overMaxZoom.startStamp).toBe(0);
    expect(overMaxZoom.hashMask).toBe(computeHashCap(8) - 1);
    expect(overMaxZoom.htStamp).not.toBe(exactMaxZoom.htStamp);
  });

  it("clears and resets reusable stamp buffer when approaching or crossing the 16-bit wrap boundary", async () => {
    vi.resetModules();
    const mod1 = await import("../src/clusterScratch.js");
    const first = mod1.acquireScratchBuffers(8, 0xff00);
    first.htStamp[0] = 123;
    expect(first.startStamp).toBe(0);

    const wrappedExact = mod1.acquireScratchBuffers(8, 0x00ff);
    expect(wrappedExact.htStamp).toBe(first.htStamp);
    expect(wrappedExact.startStamp).toBe(0);
    expect(wrappedExact.htStamp[0]).toBe(0);

    vi.resetModules();
    const mod2 = await import("../src/clusterScratch.js");
    const second = mod2.acquireScratchBuffers(8, 0xff00);
    second.htStamp[0] = 456;
    const wrappedOver = mod2.acquireScratchBuffers(8, 0x0100);
    expect(wrappedOver.htStamp).toBe(second.htStamp);
    expect(wrappedOver.startStamp).toBe(0);
    expect(wrappedOver.htStamp[0]).toBe(0);
  });

  it("computes lowerBound and upperBound accurately including duplicates and edges", () => {
    const arr = new Float64Array([1, 2, 2, 2, 5, 9]);

    expect(lowerBound(arr, 0)).toBe(0);
    expect(lowerBound(arr, 1)).toBe(0);
    expect(lowerBound(arr, 2)).toBe(1);
    expect(lowerBound(arr, 3)).toBe(4);
    expect(lowerBound(arr, 9)).toBe(5);
    expect(lowerBound(arr, 10)).toBe(6);

    expect(upperBound(arr, 0)).toBe(0);
    expect(upperBound(arr, 1)).toBe(1);
    expect(upperBound(arr, 2)).toBe(4);
    expect(upperBound(arr, 5)).toBe(5);
    expect(upperBound(arr, 9)).toBe(6);
    expect(upperBound(arr, 10)).toBe(6);

    const empty = new Float64Array([]);
    expect(lowerBound(empty, 5)).toBe(0);
    expect(upperBound(empty, 5)).toBe(0);
  });
});
