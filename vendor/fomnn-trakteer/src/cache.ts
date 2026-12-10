/**
 * TTL cache used by the Trakteer utils.
 *
 * The upstream package uses a bounded LRU cache and single-flight requests.
 * This local implementation preserves those semantics without depending on
 * the upstream-only @zap-studio/cache package, which is not published to the
 * npm registry used by this build.
 *
 * Entries are process-wide. When a cached call accepts a custom `fetch` (e.g. an
 * egress proxy), the transport that populated the entry keeps serving reads
 * until the entry expires or `invalidate()` is called.
 */

const MAX_ENTRIES = 500;

interface CacheEntry<T> {
  expiresAt: number;
  pending: boolean;
  promise: Promise<T>;
}

const store = new Map<string, CacheEntry<unknown>>();

function touch(key: string, entry: CacheEntry<unknown>): void {
  store.delete(key);
  store.set(key, entry);
}

function evictIfNeeded(): void {
  while (store.size > MAX_ENTRIES) {
    const oldest = store.keys().next().value;
    if (oldest === undefined) return;
    store.delete(oldest);
  }
}

/** Drops a cached entry, e.g. a CSRF token that the server rejected. */
export function invalidate(key: string): void {
  store.delete(key);
}

/** Returns a TTL-cached value and coalesces concurrent loads of the same key. */
export function cached<T>(key: string, ttlMs: number, load: () => Promise<T>): Promise<T> {
  const current = store.get(key);
  if (current) {
    if (current.pending || current.expiresAt > Date.now()) {
      touch(key, current);
      return current.promise as Promise<T>;
    }
    store.delete(key);
  }

  const entry: CacheEntry<T> = {
    expiresAt: Number.POSITIVE_INFINITY,
    pending: true,
    promise: Promise.resolve().then(load),
  };
  store.set(key, entry as CacheEntry<unknown>);
  evictIfNeeded();

  entry.promise = entry.promise.then(
    (value) => {
      if (store.get(key) === entry) {
        entry.pending = false;
        entry.expiresAt = Date.now() + ttlMs;
      }
      return value;
    },
    (error: unknown) => {
      if (store.get(key) === entry) store.delete(key);
      throw error;
    },
  );
  store.set(key, entry as CacheEntry<unknown>);
  return entry.promise;
}
