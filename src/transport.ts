/**
 * HTTP transport for the Autotix SDK.
 *
 * Uses the global `fetch` (universal: browsers, Node 18+, edge runtimes,
 * Deno, Bun, Cloudflare Workers). Apps can inject a custom fetch via
 * `init({ fetch })` for testing.
 *
 * Failures are intentionally NOT thrown — error tracking that breaks the
 * app it's tracking is a footgun. Instead, send returns a boolean and the
 * SDK tracks in-flight promises so `flush()` can wait on them.
 */

import type { Event } from "./types.js";

export interface Transport {
  send(event: Event): Promise<boolean>;
  flush(timeoutMs: number): Promise<boolean>;
}

export interface TransportOptions {
  endpoint: string;
  token: string;
  fetch?: typeof fetch;
}

const DEFAULT_TIMEOUT_MS = 5_000;

/**
 * True when running in a real browser document. `keepalive` only means
 * something there (it lets a request outlive a page unload). On Workers
 * and other server runtimes it is at best ignored and at worst rejected
 * by the platform's fetch, so we only set it in browsers. Evaluated per
 * send so tests and unusual hosts can change the environment at runtime.
 */
export function isBrowserRuntime(): boolean {
  return typeof window !== "undefined" && typeof document !== "undefined";
}

export function createTransport(opts: TransportOptions): Transport {
  const fetchImpl = opts.fetch ?? globalThis.fetch;
  const inflight = new Set<Promise<boolean>>();

  async function send(event: Event): Promise<boolean> {
    if (typeof fetchImpl !== "function") {
      // Defensive: very old Node without polyfilled fetch.
      return false;
    }

    // Per-request abort so a hung server can't keep the page alive forever.
    const controller =
      typeof AbortController !== "undefined" ? new AbortController() : null;
    const timer = controller
      ? setTimeout(() => controller.abort(), DEFAULT_TIMEOUT_MS)
      : null;

    const promise = (async () => {
      try {
        const res = await fetchImpl(opts.endpoint, {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            "X-Ingest-Token": opts.token,
          },
          body: JSON.stringify(event),
          // `keepalive` lets the request survive a page unload — important
          // for capturing errors during navigation. Browsers cap the body
          // at 64KB, which matches the server's MAX_BODY_BYTES so we're fine.
          // Browser-only: see isBrowserRuntime().
          ...(isBrowserRuntime() ? { keepalive: true } : {}),
          signal: controller?.signal,
        });
        return res.ok;
      } catch {
        return false;
      } finally {
        if (timer) clearTimeout(timer);
      }
    })();

    inflight.add(promise);
    promise.finally(() => inflight.delete(promise));
    return promise;
  }

  async function flush(timeoutMs: number): Promise<boolean> {
    if (inflight.size === 0) return true;
    const all = Promise.all(inflight);
    const timeout = new Promise<false>((resolve) =>
      setTimeout(() => resolve(false), timeoutMs),
    );
    const results = await Promise.race([all, timeout]);
    if (results === false) return false;
    return results.every(Boolean);
  }

  return { send, flush };
}
