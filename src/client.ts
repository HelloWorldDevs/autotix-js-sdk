/**
 * Universal Autotix client — works in browsers, Node, and edge runtimes.
 *
 * This module is intentionally environment-agnostic: NO `window` references,
 * NO `process.env` usage. Browser-only behavior (auto-capture, default URL
 * detection from `location.href`) lives in `./browser.ts`.
 */

import { createTransport, isBrowserRuntime, type Transport } from "./transport.js";
import type {
  CaptureOptions,
  Client,
  Event,
  InitOptions,
  Level,
  TriggerTestErrorOptions,
  User,
} from "./types.js";

const DEFAULT_ENDPOINT = "https://app.autotix.io/api/client-errors";

interface InternalState {
  options: InitOptions;
  transport: Transport;
  user: User | null;
  context: Record<string, unknown>;
  tags: Record<string, string | number | boolean>;
  closed: boolean;
}

let state: InternalState | null = null;

/**
 * Initialize the SDK. Calling `init()` again replaces the previous client.
 *
 * Returns the client so you can keep a reference for `flush()`/`close()`,
 * but most apps just rely on the module-level singleton via `capture()`.
 */
export function init(options: InitOptions): Client {
  if (!options.token) {
    throw new Error("[autotix] init({ token }) is required");
  }

  // Close any previous client so its in-flight events still finish but
  // future calls don't accidentally hit the old transport.
  if (state) state.closed = true;

  const transport = createTransport({
    endpoint: options.endpoint ?? DEFAULT_ENDPOINT,
    token: options.token,
    fetch: options.fetch,
  });

  state = {
    options,
    transport,
    user: null,
    context: {},
    tags: {},
    closed: false,
  };

  return clientApi();
}

/** Module-level singleton accessor. */
export function getClient(): Client | null {
  return state ? clientApi() : null;
}

function clientApi(): Client {
  return {
    capture,
    captureMessage,
    setUser,
    setContext,
    setTag,
    flush,
    close,
  };
}

// ---------------------------------------------------------------------------
// Public API — these are exported directly from index.ts as well so apps can
// `import { capture } from "@autotix/sdk"` instead of grabbing the singleton.
// ---------------------------------------------------------------------------

export function capture(error: unknown, options: CaptureOptions = {}): void {
  if (!state || state.closed) return;
  const event = buildEvent(error, options);
  if (!event) return;
  ship(event);
}

export function captureMessage(
  message: string,
  options: CaptureOptions = {},
): void {
  if (!state || state.closed) return;
  const event = buildEventFromMessage(message, options);
  if (!event) return;
  ship(event);
}

/**
 * Fire a single, clearly-labeled test error through the normal pipeline so
 * you can verify Autotix end-to-end. Unlike `capture()`, this bypasses
 * `sampleRate` (a test should always arrive) and tags the event
 * `autotix_test: true` so it's easy to filter out later.
 *
 * Returns `true` if an event was dispatched, `false` if the SDK isn't
 * initialized (in which case it warns — silently doing nothing would be
 * baffling for a deliberate test call).
 *
 * In the browser, import this from `@autotix/sdk/browser` so the current
 * page URL is attached automatically; otherwise pass `{ url }` so the test
 * error can route to a project.
 */
export function triggerTestError(options: TriggerTestErrorOptions = {}): boolean {
  if (!state || state.closed) {
    // Deliberate, low-frequency dev action — warn every time (not warnOnce)
    // so each uninitialized attempt gets feedback.
    if (typeof console !== "undefined" && typeof console.warn === "function") {
      console.warn(
        "[autotix] triggerTestError() did nothing — the SDK isn't initialized. " +
          "Call init({ token }) first (in Next.js, mount <AutotixProvider />).",
      );
    }
    return false;
  }

  const message =
    options.message ?? `Autotix test error — ${new Date().toISOString()}`;
  const err = new Error(message);
  err.name = "AutotixTestError";

  const event = finalizeEvent(
    {
      message: `AutotixTestError: ${message}`,
      stack: err.stack ?? null,
      level: "error",
    },
    {
      url: options.url,
      tags: { autotix_test: true, ...(options.tags ?? {}) },
    },
    { skipSampling: true },
  );
  if (!event) return false;
  ship(event);
  return true;
}

export function setUser(user: User | null): void {
  if (!state) return;
  state.user = user;
}

export function setContext(key: string, value: unknown): void {
  if (!state) return;
  state.context[key] = value;
}

export function setTag(key: string, value: string | number | boolean): void {
  if (!state) return;
  state.tags[key] = value;
}

export async function flush(timeoutMs = 2_000): Promise<boolean> {
  if (!state) return true;
  return state.transport.flush(timeoutMs);
}

export function close(): void {
  if (!state) return;
  state.closed = true;
}

// ---------------------------------------------------------------------------
// Internals
// ---------------------------------------------------------------------------

/**
 * Convert an arbitrary thrown value into an Event. Handles:
 *  - Error instances (the common case)
 *  - DOMException / ErrorEvent (browser quirks)
 *  - non-Error throws (`throw "string"`, `throw { foo: 1 }`, `throw null`)
 */
function buildEvent(value: unknown, options: CaptureOptions): Event | null {
  if (!state) return null;

  let message: string;
  let stack: string | null = null;
  const level: Level = options.level ?? "error";

  if (value instanceof Error) {
    message = value.name && value.name !== "Error"
      ? `${value.name}: ${value.message}`
      : value.message || value.name || "Error";
    stack = value.stack ?? null;
  } else if (
    typeof value === "object" &&
    value !== null &&
    "message" in value &&
    typeof (value as { message: unknown }).message === "string"
  ) {
    // ErrorEvent / DOMException / hand-rolled `{ message, stack }`.
    const v = value as { message: string; stack?: unknown };
    message = v.message;
    if (typeof v.stack === "string") stack = v.stack;
  } else if (typeof value === "string") {
    message = value;
  } else {
    try {
      message = String(value);
    } catch {
      message = "<unserializable error>";
    }
  }

  return finalizeEvent({ message, stack, level }, options);
}

function buildEventFromMessage(
  message: string,
  options: CaptureOptions,
): Event | null {
  if (!state) return null;
  return finalizeEvent(
    { message, stack: null, level: options.level ?? "info" },
    options,
  );
}

function finalizeEvent(
  base: { message: string; stack: string | null; level: Level },
  options: CaptureOptions,
  internal: { skipSampling?: boolean } = {},
): Event | null {
  if (!state) return null;

  // Sampling — done before any other work so dropped events cost ~nothing.
  // Test errors (triggerTestError) opt out: a deliberate test should always
  // arrive regardless of sampleRate.
  const rate = state.options.sampleRate;
  if (
    !internal.skipSampling &&
    typeof rate === "number" &&
    rate < 1 &&
    Math.random() >= rate
  ) {
    return null;
  }

  const event: Event = {
    message: base.message,
    level: base.level,
    timestamp: Date.now(),
    runtime: isBrowserRuntime() ? "browser" : "server",
  };
  if (base.stack) event.stack = base.stack;

  // Per-init tags get merged with per-call tags, with per-call winning.
  const mergedTags = { ...state.tags, ...(options.tags ?? {}) };
  if (Object.keys(mergedTags).length) event.tags = mergedTags;

  // Per-init context goes into `extra` so the server preserves it in `raw`.
  const mergedExtra = { ...state.context, ...(options.extra ?? {}) };
  if (Object.keys(mergedExtra).length) event.extra = mergedExtra;

  // User: per-call wins over per-init.
  const user = options.user ?? state.user;
  if (user) event.user = user;

  // Top-level fields.
  if (options.url) event.url = options.url;
  // Project pin: per-call wins over per-init. Lets server code route
  // without a URL, which is what queue and cron errors need.
  const project = options.project ?? state.options.project;
  if (project) event.project = project;
  if (state.options.environment) event.environment = state.options.environment;
  if (state.options.release) event.release = state.options.release;

  // beforeSend hook — silent on throw, dropping is allowed (return null).
  const beforeSend = state.options.beforeSend;
  if (beforeSend) {
    try {
      const result = beforeSend(event);
      if (!result) return null;
      return result;
    } catch {
      // Don't let a buggy beforeSend break delivery.
      return event;
    }
  }

  return event;
}

function ship(event: Event): void {
  if (!state) return;
  // Fire and (intentionally) forget. The promise is tracked inside the
  // transport so flush() can still wait on it.
  state.transport.send(event).catch(() => {
    // Already swallowed inside the transport; this catch is a defense
    // against future refactors that forget to swallow there.
  });
}
