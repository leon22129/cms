type Entry = {
  data?: unknown;
  expires: number;
  pending?: Promise<unknown>;
  controller?: AbortController;
};

/** Short-lived, memory-only data shared by page navigation and open forms. */
export class DataCache {
  private entries = new Map<string, Entry>();

  constructor(
    private maxAge = 15_000,
    private limit = 24,
  ) {}

  peek<T>(key: string): { data: T } | undefined {
    const entry = this.entries.get(key);
    if (entry && entry.expires > Date.now()) return { data: entry.data as T };
  }

  load<T>(key: string, fetcher: (signal: AbortSignal) => Promise<T>): Promise<T> {
    const cached = this.peek<T>(key);
    if (cached) return Promise.resolve(cached.data);
    const existing = this.entries.get(key);
    if (existing?.pending) return existing.pending as Promise<T>;
    const controller = new AbortController();
    const entry: Entry = { expires: 0, controller };
    if (!this.entries.has(key) && this.entries.size >= this.limit)
      this.entries.delete(this.entries.keys().next().value!);
    this.entries.set(key, entry);
    const pending = fetcher(controller.signal).then(
      (data) => {
        // A response from before a save/logout must never repopulate the cache.
        if (controller.signal.aborted) throw new DOMException('Request invalidated', 'AbortError');
        if (this.entries.get(key) === entry) {
          entry.data = data;
          entry.expires = Date.now() + this.maxAge;
          entry.pending = undefined;
          entry.controller = undefined;
        }
        return data;
      },
      (error: unknown) => {
        if (this.entries.get(key) === entry) this.entries.delete(key);
        throw error;
      },
    );
    entry.pending = pending;
    return pending;
  }

  clear() {
    for (const entry of this.entries.values()) entry.controller?.abort();
    this.entries.clear();
  }
}
