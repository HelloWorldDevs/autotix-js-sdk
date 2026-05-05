/**
 * Next.js client entry — drop-in <AutotixProvider /> for app/layout.tsx.
 *
 * Usage:
 *   // app/layout.tsx
 *   import { AutotixProvider } from "@autotix/sdk/nextjs/client";
 *
 *   <body>
 *     <AutotixProvider />
 *     {children}
 *   </body>
 *
 * Renders nothing visible. Calls init() once on mount with the public
 * ingest token. No-ops cleanly when the token isn't set (lets you ship
 * the component without forcing config in every environment).
 *
 * To tag events with the signed-in user, also call setUser() from your
 * auth provider — `import { setUser } from "@autotix/sdk"`.
 */

"use client";

import { useEffect } from "react";
import { init } from "../browser.js";
import { warnOnce } from "../warn.js";

interface Props {
  /**
   * Public ingest token. Defaults to NEXT_PUBLIC_AUTOTIX_INGEST_TOKEN.
   * Pass explicitly only if you need to share the component across
   * environments with different tokens.
   */
  token?: string;
  /** Override environment tag. Defaults to NEXT_PUBLIC_VERCEL_ENV. */
  environment?: string;
  /** Override release tag. Defaults to NEXT_PUBLIC_VERCEL_GIT_COMMIT_SHA. */
  release?: string;
  /** Pass-through to init() — same shape as InitOptions. */
  sampleRate?: number;
  /** Pass-through to init() — return null from beforeSend to drop. */
  beforeSend?: Parameters<typeof init>[0]["beforeSend"];
}

export function AutotixProvider({
  token,
  environment,
  release,
  sampleRate,
  beforeSend,
}: Props = {}): null {
  useEffect(() => {
    if (process.env.NEXT_PUBLIC_AUTOTIX_DISABLED === "true") return;

    const resolvedToken =
      token ?? process.env.NEXT_PUBLIC_AUTOTIX_INGEST_TOKEN;
    if (!resolvedToken) {
      warnOnce(
        "missing-token-client",
        "[@autotix/sdk] <AutotixProvider /> mounted but no ingest token is set. " +
          "Set NEXT_PUBLIC_AUTOTIX_INGEST_TOKEN in your env (it must be public so the browser can read it). " +
          "Browser errors will NOT be reported until this is fixed. " +
          "Mint a token at https://app.autotix.io/admin/settings?tab=js-errors. " +
          "(Set NEXT_PUBLIC_AUTOTIX_DISABLED=true to silence this warning.)",
      );
      return;
    }

    init({
      token: resolvedToken,
      environment:
        environment ?? process.env.NEXT_PUBLIC_VERCEL_ENV ?? process.env.NODE_ENV,
      release:
        release ?? process.env.NEXT_PUBLIC_VERCEL_GIT_COMMIT_SHA,
      sampleRate,
      beforeSend,
    });
    // Intentionally no cleanup — init() is idempotent and we want the
    // SDK alive for the full lifetime of the app. Re-running on prop
    // changes is fine because the underlying client.init handles
    // re-initialization (closes the previous client, attaches new
    // listeners, tears down old ones).
  }, [token, environment, release, sampleRate, beforeSend]);

  return null;
}
