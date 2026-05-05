/**
 * One-time console warning helper.
 *
 * The SDK is wired into hot paths (every render, every server request).
 * Naive `console.warn` would spam the console on every re-render, drown
 * out other warnings, and look broken. This dedupes by key so each
 * misconfiguration warns exactly once per page load / process lifetime.
 */

const seen = new Set<string>();

export function warnOnce(key: string, ...args: unknown[]): void {
  if (seen.has(key)) return;
  seen.add(key);
  if (typeof console !== "undefined" && typeof console.warn === "function") {
    console.warn(...args);
  }
}

/** Test-only: forget all warnings so the next call warns again. */
export function _resetWarnings(): void {
  seen.clear();
}
