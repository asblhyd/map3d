import { afterEach, describe, expect, it, vi } from "vitest";
import type { RangeResponse, Source } from "pmtiles";
import { PersistentSource } from "./persistentCache";

function fakeCaches() {
  const stores = new Map<string, Map<string, Response>>();
  return {
    stores,
    open: async (name: string) => {
      const m = stores.get(name) ?? new Map<string, Response>();
      stores.set(name, m);
      return {
        match: async (r: Request) => m.get(r.url)?.clone(),
        put: async (r: Request, res: Response) => void m.set(r.url, res),
        keys: async () => [...m.keys()].map((u) => new Request(u)),
        delete: async (r: Request) => m.delete(r.url),
      };
    },
  };
}

const source = () => {
  const calls: string[] = [];
  const inner: Source = {
    getKey: () => "https://cdn.example/v1/roads.pmtiles",
    getBytes: async (o, l): Promise<RangeResponse> => (calls.push(`${o}+${l}`), { data: new Uint8Array(l).fill(o % 251).buffer, etag: "e1" }),
  };
  return { calls, src: new PersistentSource(inner) };
};

afterEach(() => vi.unstubAllGlobals());

describe("PersistentSource", () => {
  it("reads a range from the network once, then from the browser cache (also from a new source)", async () => {
    vi.stubGlobal("caches", fakeCaches());
    const a = source();
    const first = await a.src.getBytes(1000, 16);
    await new Promise((r) => setTimeout(r, 5));
    const again = await a.src.getBytes(1000, 16);
    expect(a.calls).toEqual(["1000+16"]);
    expect(new Uint8Array(again.data)).toEqual(new Uint8Array(first.data));
    expect(again.etag).toBe("e1");
    const b = source(); // a reload: nothing in memory, the cache is still there
    await b.src.getBytes(1000, 16);
    expect(b.calls).toEqual([]);
    await b.src.getBytes(1000, 17); // another range is another read
    expect(b.calls).toEqual(["1000+17"]);
  });

  it("never caches the header read (offset 0)", async () => {
    vi.stubGlobal("caches", fakeCaches());
    const a = source();
    await a.src.getBytes(0, 16384);
    await a.src.getBytes(0, 16384);
    expect(a.calls).toEqual(["0+16384", "0+16384"]);
  });

  it("works without the Cache API", async () => {
    vi.stubGlobal("caches", undefined);
    const a = source();
    await a.src.getBytes(500, 8);
    await a.src.getBytes(500, 8);
    expect(a.calls).toHaveLength(2);
  });
});
