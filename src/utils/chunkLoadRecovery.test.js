import {describe, expect, it} from "vitest";
import {
  buildFreshAssetUrl,
  hasChunkReloadQuery,
  isChunkLoadError,
  removeChunkReloadQuery,
} from "./chunkLoadRecovery.js";

describe("chunk load recovery", () => {
  it("recognizes browser and Vite dynamic import failures", () => {
    expect(isChunkLoadError(new Error("Failed to fetch dynamically imported module"))).toBe(true);
    expect(isChunkLoadError(new Error("ChunkLoadError: Loading chunk 42 failed"))).toBe(true);
    expect(isChunkLoadError(new Error("ordinary render failure"))).toBe(false);
  });

  it("adds one cache-busting marker while preserving route state", () => {
    const url = buildFreshAssetUrl("https://crm.nuarr.pl/operations?task=7#details", 123);

    expect(url).toBe("https://crm.nuarr.pl/operations?task=7&crm_reload=123#details");
    expect(hasChunkReloadQuery(url)).toBe(true);
  });

  it("removes the recovery marker after a stable reload", () => {
    expect(
      removeChunkReloadQuery("https://crm.nuarr.pl/operations?task=7&crm_reload=123#details"),
    ).toBe("/operations?task=7#details");
  });
});
