/**
 * Token-bucket rate limiter.
 *
 * Allows up to `requestsPerMinute` calls per minute, refilling tokens
 * proportionally based on elapsed time.
 *
 * `burst` caps how many calls may go out back to back (default: a full
 * minute's worth). Use `burst = 1` to get an even minimum spacing between
 * requests to a third-party host.
 */
export class RateLimiter {
  private tokens: number;
  private readonly maxTokens: number;
  private readonly refillRate: number; // tokens per millisecond
  private lastRefill: number;

  constructor(requestsPerMinute: number, burst: number = requestsPerMinute) {
    this.maxTokens = burst;
    this.tokens = burst;
    this.refillRate = requestsPerMinute / 60_000;
    this.lastRefill = Date.now();
  }

  /**
   * Acquire a token, waiting if none are available.
   */
  async acquire(): Promise<void> {
    this.refill();

    if (this.tokens >= 1) {
      this.tokens -= 1;
      return;
    }

    // Wait until at least one token is available
    const waitMs = Math.ceil((1 - this.tokens) / this.refillRate);
    await new Promise<void>((resolve) => setTimeout(resolve, waitMs));
    this.refill();
    this.tokens -= 1;
  }

  private refill(): void {
    const now = Date.now();
    const elapsed = now - this.lastRefill;
    if (elapsed <= 0) return;

    this.tokens = Math.min(this.maxTokens, this.tokens + elapsed * this.refillRate);
    this.lastRefill = now;
  }
}
