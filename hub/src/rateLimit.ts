/** Fixed-window counter per key. In-memory: fine for one hub instance. */
export class RateLimiter {
  private hits = new Map<string, { count: number; resetAt: number }>();

  constructor(
    private readonly max: number,
    private readonly windowMs: number,
  ) {}

  /** True if the call is allowed. */
  take(key: string): boolean {
    const now = Date.now();
    const entry = this.hits.get(key);
    if (!entry || entry.resetAt <= now) {
      this.hits.set(key, { count: 1, resetAt: now + this.windowMs });
      if (this.hits.size > 10_000) this.sweep(now);
      return true;
    }
    entry.count += 1;
    return entry.count <= this.max;
  }

  /** True if the key has used up its window, without counting a new hit. */
  isBlocked(key: string): boolean {
    const entry = this.hits.get(key);
    return !!entry && entry.resetAt > Date.now() && entry.count >= this.max;
  }

  private sweep(now: number) {
    for (const [k, v] of this.hits) if (v.resetAt <= now) this.hits.delete(k);
  }
}

/**
 * The caller's IP as seen by the proxy in front of us (Render appends it last to X-Forwarded-For).
 * The rightmost entry is the one our own proxy added, so clients can't spoof it.
 */
export function clientIp(headers: Record<string, string | string[] | undefined>, remote: string | undefined): string {
  const xff = headers["x-forwarded-for"];
  const raw = Array.isArray(xff) ? xff.join(",") : xff;
  const last = raw?.split(",").map((s) => s.trim()).filter(Boolean).pop();
  return last || remote || "unknown";
}
