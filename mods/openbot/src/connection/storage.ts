/** A `localStorage` over a map, for places without one: a mod's page and its server part. */
export function storageOver(kept: Map<string, string>, changed: (key: string, value: string | null) => void): Storage {
  const own: Storage = {
    getItem: (key) => kept.get(String(key)) ?? null,
    setItem(key, value) { if (kept.get(key) === String(value)) return; kept.set(key, String(value)); changed(key, String(value)); },
    removeItem(key) { if (kept.delete(key)) changed(key, null); },
    clear() { for (const key of [...kept.keys()]) own.removeItem(key); },
    key: (index) => [...kept.keys()][index] ?? null,
    get length() { return kept.size; },
  };
  // The author's client lists the keys as those of the object.
  return new Proxy(own, {
    ownKeys: () => [...kept.keys()],
    getOwnPropertyDescriptor: (_own, key) => (typeof key === "string" && kept.has(key) ? { enumerable: true, configurable: true, value: kept.get(key) } : undefined),
  });
}
export const SESSION = "t3-openbot:openbot.session.v1", SERVER = "t3-openbot:openbot.server.v1";
