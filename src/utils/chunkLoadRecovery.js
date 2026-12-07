export const CHUNK_RELOAD_STORAGE_KEY = "nuar-crm:chunk-reload-attempted";
export const CHUNK_RELOAD_QUERY_KEY = "crm_reload";

export function isChunkLoadError(error) {
  const message = String(error?.message ?? error?.cause?.message ?? error ?? "").toLowerCase();

  return (
    message.includes("failed to fetch dynamically imported module") ||
    message.includes("importing a module script failed") ||
    message.includes("loading chunk") ||
    message.includes("chunkloaderror")
  );
}

export function buildFreshAssetUrl(href, timestamp = Date.now()) {
  const url = new URL(href);
  url.searchParams.set(CHUNK_RELOAD_QUERY_KEY, String(timestamp));
  return url.toString();
}

export function removeChunkReloadQuery(href) {
  const url = new URL(href);
  url.searchParams.delete(CHUNK_RELOAD_QUERY_KEY);
  return `${url.pathname}${url.search}${url.hash}`;
}

export function hasChunkReloadQuery(href) {
  return new URL(href).searchParams.has(CHUNK_RELOAD_QUERY_KEY);
}
