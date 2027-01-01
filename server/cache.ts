interface CacheEntry<T> {
  value: T;
  expiresAt: number;
}

export class TTLCache {
  private store = new Map<string, CacheEntry<unknown>>();
  private maxEntries: number;

  constructor(maxEntries = 400) {
    this.maxEntries = maxEntries;
  }

  get<T>(key: string): T | undefined {
    const entry = this.store.get(key);
    if (!entry) return undefined;
    if (Date.now() > entry.expiresAt) {
      this.store.delete(key);
      return undefined;
    }
    // Refresh LRU order
    this.store.delete(key);
    this.store.set(key, entry);
    return entry.value as T;
  }

  set<T>(key: string, value: T, ttlMs: number): void {
    if (this.store.has(key)) {
      this.store.delete(key);
    } else if (this.store.size >= this.maxEntries) {
      const oldestKey = this.store.keys().next().value;
      if (oldestKey !== undefined) {
        this.store.delete(oldestKey);
      }
    }
    this.store.set(key, {
      value,
      expiresAt: Date.now() + ttlMs,
    });
  }

  delete(key: string): void {
    this.store.delete(key);
  }

  clear(): void {
    this.store.clear();
  }

  get size(): number {
    return this.store.size;
  }
}

export const catalogCache = new TTLCache(400);
export const streamCache = new TTLCache(250);
export const captionCache = new TTLCache(250);
export const dubCache = new TTLCache(300);
export const detailCache = new TTLCache(200);

export const TTL = {
  SEARCH_MS: 30 * 60 * 1000,
  DUB_MS: 30 * 60 * 1000,
  DETAIL_MS: 15 * 60 * 1000,
  STREAM_MS: 45 * 1000,
  CAPTION_MS: 30 * 60 * 1000,
  CATALOG_MS: 5 * 60 * 1000,
  FACETS_MS: 30 * 60 * 1000,
} as const;

export function clearAllCaches(): void {
  catalogCache.clear();
  streamCache.clear();
  captionCache.clear();
  dubCache.clear();
  detailCache.clear();
}
