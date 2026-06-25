/**
 * Browser bundle — re-exports the universal core PLUS auto-capture wiring.
 *
 * Importing from `@autotix/sdk/browser` gives you the same API as
 * `@autotix/sdk` but `init()` will also attach `error` /
 * `unhandledrejection` listeners and (optionally) wrap `console.error`.
 *
 * Safe to import on the server: the auto-capture wiring no-ops when
 * `window` isn't defined, so frameworks that bundle the same code for
 * SSR + client (Next.js, Remix, Nuxt, SvelteKit) won't crash.
 */

import {
  init as coreInit,
  capture,
  captureMessage,
  triggerTestError as coreTriggerTestError,
  setUser,
  setContext,
  setTag,
  flush,
  close as coreClose,
  getClient,
} from "./client.js";
import type {
  Client,
  InitOptions,
  TriggerTestErrorOptions,
} from "./types.js";

let detached: (() => void) | null = null;

function detachIfAttached(): void {
  if (detached) {
    detached();
    detached = null;
  }
}

/**
 * Close — tears down browser auto-capture listeners AND closes the core
 * client. Important for HMR + tests; otherwise console.error wrapping and
 * window listeners leak across re-init / test boundaries.
 */
export function close(): void {
  detachIfAttached();
  coreClose();
}

export function init(options: InitOptions): Client {
  const client = coreInit(options);

  // Tear down any previously attached listeners before re-attaching.
  // Important for HMR in dev so we don't stack up dozens of listeners.
  detachIfAttached();

  if (typeof window === "undefined") {
    // SSR / Node — nothing to wire up. Manual capture() still works.
    return client;
  }

  // Defaults: capture both global error sources, leave console.error alone.
  const captureErrors = options.captureUnhandledErrors ?? true;
  const captureRejections = options.captureUnhandledRejections ?? true;
  const captureConsole = options.captureConsoleError ?? false;

  const teardowns: Array<() => void> = [];

  if (captureErrors) {
    const handler = (event: ErrorEvent) => {
      // Prefer the underlying Error if browser populated it (most modern
      // browsers do); fall back to the message + filename:line:col we have.
      const err =
        event.error ??
        Object.assign(new Error(event.message || "Unhandled error"), {
          fileName: event.filename,
          lineNumber: event.lineno,
          columnNumber: event.colno,
        });
      capture(err, { url: defaultUrl() });
    };
    window.addEventListener("error", handler);
    teardowns.push(() => window.removeEventListener("error", handler));
  }

  if (captureRejections) {
    const handler = (event: PromiseRejectionEvent) => {
      capture(event.reason, { url: defaultUrl() });
    };
    window.addEventListener("unhandledrejection", handler);
    teardowns.push(() =>
      window.removeEventListener("unhandledrejection", handler),
    );
  }

  if (captureConsole) {
    const original = console.error;
    console.error = function patched(...args: unknown[]) {
      try {
        // First Error arg gets captured as the event; everything else goes
        // into `extra.consoleArgs` so callers can still see what was logged.
        const errArg = args.find((a) => a instanceof Error);
        const message = args
          .map((a) =>
            typeof a === "string" ? a : safeStringify(a),
          )
          .join(" ");
        capture(errArg ?? new Error(message), {
          level: "error",
          url: defaultUrl(),
          extra: { consoleArgs: args.map(safeStringify) },
        });
      } catch {
        // Never break the host's console.error.
      }
      return original.apply(this, args);
    };
    teardowns.push(() => {
      console.error = original;
    });
  }

  detached = () => teardowns.forEach((fn) => fn());
  return client;
}

function defaultUrl(): string | undefined {
  if (typeof location !== "undefined") return location.href;
  return undefined;
}

function safeStringify(value: unknown): string {
  if (typeof value === "string") return value;
  if (value instanceof Error) return value.stack ?? value.message;
  try {
    return JSON.stringify(value);
  } catch {
    return String(value);
  }
}

/**
 * Browser `triggerTestError` — same as the core helper but fills in the
 * current page URL by default, so the test error routes to the right
 * project without the caller having to pass one.
 */
export function triggerTestError(
  options: TriggerTestErrorOptions = {},
): boolean {
  return coreTriggerTestError({ url: defaultUrl(), ...options });
}

export {
  capture,
  captureMessage,
  setUser,
  setContext,
  setTag,
  flush,
  getClient,
};
export type {
  Client,
  CaptureOptions,
  Event,
  InitOptions,
  Level,
  TriggerTestErrorOptions,
  User,
} from "./types.js";
