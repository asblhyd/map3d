// Range reads of a PMTiles archive kept in the browser (Cache API), so a revisited area costs no network request.
//
// Why: the roads archive is one 37.5 GB file; Cloudflare does not cache it and the browser does not keep partial
// (206) answers, so every tile read is an R2 Class B read, again after every reload. The archive's URL carries its
// data version (v20261116/roads.pmtiles) and is never rewritten, so a range of it never goes stale.
// The header read (offset 0) is left out: it is how a replaced archive is noticed.

import type { RangeResponse, Source } from "pmtiles";

const CACHE_NAME = "map3d-ranges-v1";
/** about 8000 reads of a few tens of KB: a few hundred MB at most; the browser may evict earlier under pressure */
const MAX_ENTRIES = 8000;
const MAX_ENTRY_BYTES = 4 * 1024 * 1024;
const PRUNE_EVERY = 200;
let puts = 0;

export class PersistentSource implements Source {
  constructor(private inner: Source) {}

  getKey() {
    return this.inner.getKey();
  }

  async getBytes(offset: number, length: number, signal?: AbortSignal, etag?: string): Promise<RangeResponse> {
    if (offset === 0 || typeof caches === "undefined") return this.inner.getBytes(offset, length, signal, etag);
    const req = new Request(`https://range-cache.invalid/${encodeURIComponent(this.inner.getKey())}/${offset}-${length}`);
    let cache: Cache | undefined;
    try {
      cache = await caches.open(CACHE_NAME);
      const hit = await cache.match(req);
      if (hit) {
        const tag = hit.headers.get("x-etag");
        return { data: await hit.arrayBuffer(), ...(tag ? { etag: tag } : {}) };
      }
    } catch {
      cache = undefined; // storage unavailable (private mode, quota): read from the network as before
    }
    const resp = await this.inner.getBytes(offset, length, signal, etag);
    if (cache && resp.data.byteLength <= MAX_ENTRY_BYTES) {
      const headers: Record<string, string> = resp.etag ? { "x-etag": resp.etag } : {};
      cache.put(req, new Response(resp.data.slice(0), { headers })).then(() => prune(cache!), () => {});
    }
    return resp;
  }
}

/** the Cache API has no size limit of its own: now and then drop the oldest entries */
async function prune(cache: Cache) {
  if (++puts % PRUNE_EVERY) return;
  const keys = await cache.keys(); // oldest first
  for (const k of keys.slice(0, Math.max(0, keys.length - MAX_ENTRIES))) await cache.delete(k);
}
