/**
 * Token-per-minute budget for Groq calls.
 *
 * The previous approach staggered requests by a fixed `150ms * index`, a delay derived from
 * nothing in particular. Measured against the free tier's 6000 TPM ceiling it did not hold:
 * two topK=5 queries exhausted the minute's allowance, after which every request served a
 * 429 and fell into exponential backoff. Sustained latency measured 16.8s against a 1.5s
 * target, and at higher topK the retries were exhausted entirely so results silently
 * degraded to fallback scoring.
 *
 * This limiter instead reserves an estimated token cost up front against a sliding window,
 * so callers wait exactly as long as the budget requires and no longer.
 */
import { log } from './logger.js';

const WINDOW_MS = 60_000;
/** Rough bytes-per-token ratio for English prose; deliberately conservative. */
const CHARS_PER_TOKEN = 3.5;

export class TokenBudget {
  /**
   * @param {number} tokensPerMinute Ceiling for the sliding window.
   * @param {number} maxConcurrency Simultaneous in-flight requests.
   */
  constructor(tokensPerMinute, maxConcurrency = 4) {
    this.limit = tokensPerMinute;
    this.maxConcurrency = maxConcurrency;
    this.spend = [];       // { at: epochMs, tokens: number }
    this.inFlight = 0;
    this.queue = Promise.resolve(); // serialises reservation decisions
  }

  /** Estimates the token cost of a request, including expected output. */
  static estimate(promptText, expectedOutputTokens = 300) {
    return Math.ceil(String(promptText).length / CHARS_PER_TOKEN) + expectedOutputTokens;
  }

  #prune(now) {
    this.spend = this.spend.filter(entry => now - entry.at < WINDOW_MS);
  }

  #used(now) {
    this.#prune(now);
    return this.spend.reduce((total, entry) => total + entry.tokens, 0);
  }

  /** Milliseconds until enough budget frees up for `tokens`, or 0 if available now. */
  #waitFor(tokens, now) {
    if (this.#used(now) + tokens <= this.limit) return 0;

    // Release oldest entries in order until the request would fit.
    let freed = 0;
    const needed = this.#used(now) + tokens - this.limit;
    for (const entry of this.spend) {
      freed += entry.tokens;
      if (freed >= needed) return Math.max(0, entry.at + WINDOW_MS - now) + 25;
    }
    return WINDOW_MS;
  }

  /**
   * Waits until the request fits inside the budget, then records the spend.
   * Resolves with a settle() callback to reconcile the estimate against reality.
   */
  async acquire(estimatedTokens) {
    // A single request larger than the whole window can never fit; let it through rather
    // than deadlock, and let the API decide.
    const tokens = Math.min(estimatedTokens, this.limit);

    const turn = this.queue.then(async () => {
      while (this.inFlight >= this.maxConcurrency) {
        await new Promise(resolve => setTimeout(resolve, 50));
      }
      for (;;) {
        const now = Date.now();
        const wait = this.#waitFor(tokens, now);
        if (wait === 0) break;
        log.debug(`token budget: waiting ${wait}ms (used ${this.#used(now)}/${this.limit})`);
        await new Promise(resolve => setTimeout(resolve, wait));
      }
      const entry = { at: Date.now(), tokens };
      this.spend.push(entry);
      this.inFlight++;
      return entry;
    });

    // Keep the chain alive even if a turn rejects, so one failure cannot wedge the queue.
    this.queue = turn.then(() => undefined, () => undefined);

    const entry = await turn;
    return {
      settle: (actualTokens) => {
        this.inFlight--;
        if (Number.isFinite(actualTokens) && actualTokens > 0) entry.tokens = actualTokens;
      }
    };
  }
}

let shared = null;

/** Process-wide budget, built lazily from config. */
export function getTokenBudget(config) {
  if (!shared) shared = new TokenBudget(config.groqTpm, config.groqMaxConcurrency);
  return shared;
}

/** Test hook. */
export function resetTokenBudget() {
  shared = null;
}
