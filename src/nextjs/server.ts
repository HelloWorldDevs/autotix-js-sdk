/**
 * Next.js server entry — drop-in for the user's `instrumentation.ts`.
 *
 * Usage:
 *   // instrumentation.ts (project root)
 *   export { register, onRequestError } from "@autotix/sdk/nextjs";
 *
 * Auto-reads token from AUTOTIX_INGEST_TOKEN (server-side preferred) or
 * NEXT_PUBLIC_AUTOTIX_INGEST_TOKEN (client-side fallback). On Vercel,
 * environment + release auto-populate from VERCEL_ENV + VERCEL_GIT_COMMIT_SHA.
 *
 * No-ops cleanly when:
 *   - no token is set (lets you ship the import without forcing config)
 *   - running in the edge runtime (init re-runs there per Next's design)
 *   - already initialized (idempotent across HMR + multiple imports)
 */

import { init, capture } from "../client.js";
import { warnOnce } from "../warn.js";

let booted = false;

export function register(): void {
  if (booted) return;
  // instrumentation.ts runs in BOTH "nodejs" and "edge" runtimes. We only
  // want the Node init here — edge needs the SDK loaded too but Next will
  // call register() separately in that runtime.
  if (typeof process !== "undefined" && process.env.NEXT_RUNTIME && process.env.NEXT_RUNTIME !== "nodejs") {
    return;
  }

  if (process.env.AUTOTIX_DISABLED === "true") {
    return;
  }

  const token = readToken();
  if (!token) {
    warnOnce(
      "missing-token-server",
      "[@autotix/sdk] register() called but no ingest token is set. " +
        "Set AUTOTIX_INGEST_TOKEN (server) or NEXT_PUBLIC_AUTOTIX_INGEST_TOKEN (server+client). " +
        "Server-side errors will NOT be reported until this is fixed. " +
        "Mint a token at https://app.autotix.io/admin/settings?tab=js-errors. " +
        "(Set AUTOTIX_DISABLED=true to silence this warning.)",
    );
    return;
  }

  init({
    token,
    environment: process.env.VERCEL_ENV ?? process.env.NODE_ENV,
    release: process.env.VERCEL_GIT_COMMIT_SHA ?? process.env.RELEASE,
  });
  booted = true;
}

/**
 * Next.js calls this on every request error (server components, route
 * handlers, server actions, middleware). Forwards the error to Autotix
 * with route metadata so dashboard rows have actionable context.
 *
 * Signature matches Next 15's Instrumentation.onRequestError contract.
 */
export function onRequestError(
  error: unknown,
  request: { path: string; method: string; headers?: Record<string, string | string[] | undefined> },
  context: {
    routerKind?: "Pages Router" | "App Router";
    routePath?: string;
    routeType?: "render" | "route" | "action" | "middleware";
    revalidateReason?: string;
    renderSource?: string;
  },
): void {
  // If register() never ran (no token), capture() is a no-op so this is safe.
  capture(error, {
    url: request.path,
    tags: {
      method: request.method,
      routerKind: context.routerKind ?? "(unknown)",
      routePath: context.routePath ?? "(unknown)",
      routeType: context.routeType ?? "(unknown)",
    },
  });
}

function readToken(): string | undefined {
  // Server-only token wins; falls back to the public token so apps can
  // share one env var across server + client. Both are valid — ingest
  // tokens are designed to be public-write keys (revokable per-token).
  return (
    process.env.AUTOTIX_INGEST_TOKEN ??
    process.env.NEXT_PUBLIC_AUTOTIX_INGEST_TOKEN
  );
}
