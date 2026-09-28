/**
 * Public types for the Autotix SDK.
 *
 * These define the shape of the events the SDK ships and the configuration
 * apps pass to `init()` / `capture()`. Wire format mirrors the "raw" payload
 * the Autotix `/api/client-errors` endpoint accepts.
 */

export type Level = "fatal" | "error" | "warning" | "info" | "debug";

export interface User {
  id?: string | number;
  email?: string;
  username?: string;
  /** Anything else you want associated with the user. */
  [key: string]: unknown;
}

/**
 * The wire payload sent to the Autotix endpoint.
 *
 * Field names match the `detectRawErrorEvent` shape of the server-side
 * normalizer, so we get clean structured columns (no fallback to `source:
 * "unknown"`).
 */
export interface Event {
  message: string;
  stack?: string | null;
  level: Level;
  /**
   * Page URL in browsers. Used to match the event to a project when no
   * `project` is set: the server tests each project's URL patterns against
   * this string, so a bare path or a missing URL matches nothing. Server
   * code with no meaningful URL should set `project` instead.
   */
  url?: string;
  /**
   * Project key to route this event to (a Jira key or `owner/repo`).
   * Skips URL matching on the server. Set once via `init({ project })` or
   * per call. A project pinned to the ingest token in Settings overrides it.
   */
  project?: string;
  /**
   * Where the event was captured. Set automatically by the SDK so the
   * dashboard can tell server errors (`client:server`) from browser
   * errors (`client:browser`) instead of labeling both `client:raw`.
   */
  runtime?: "browser" | "server";
  userAgent?: string;
  release?: string;
  environment?: string;
  /** Unix milliseconds. Server falls back to receive-time if omitted. */
  timestamp?: number;
  /** Free-form key/value tags ("module", "feature flag", etc.). */
  tags?: Record<string, string | number | boolean>;
  /** Anything else worth attaching — request id, breadcrumbs, you name it. */
  extra?: Record<string, unknown>;
  user?: User;
}

export interface InitOptions {
  /**
   * Per-org ingest token, minted at /admin/settings → JS Errors. Required.
   */
  token: string;

  /**
   * Override the ingest endpoint. Defaults to https://app.autotix.io/api/client-errors.
   * Set this when self-hosting Autotix or pointing at a staging environment.
   */
  endpoint?: string;

  /** Tag every event with this environment ("production", "staging", ...). */
  environment?: string;

  /** Tag every event with the app version / build sha. */
  release?: string;

  /**
   * Route every event to this project (a Jira key or `owner/repo`) instead
   * of matching on the event URL. The right choice for queue consumers,
   * cron jobs, and any server code whose errors have no page URL. Can be
   * overridden per call with `capture(err, { project })`. If the ingest
   * token itself is pinned to a project in Settings, that pin wins.
   */
  project?: string;

  /**
   * Sample rate in [0, 1]. 1.0 = ship everything; 0.1 = ship 10% of events.
   * Sampling happens before the network request so dropped events cost nothing.
   */
  sampleRate?: number;

  /**
   * Synchronous filter/transform run on every event right before send.
   * Return `null` to drop the event. Throwing here is swallowed silently.
   */
  beforeSend?: (event: Event) => Event | null;

  // ---- Browser-only auto-capture flags. Ignored on Node/edge. ----

  /** Capture uncaught exceptions via `window.addEventListener("error")`. Default: true. */
  captureUnhandledErrors?: boolean;

  /** Capture rejected promises via `window.addEventListener("unhandledrejection")`. Default: true. */
  captureUnhandledRejections?: boolean;

  /**
   * Forward `console.error()` calls. Default: false (noisy).
   * Use this when you can't easily wrap third-party code that calls console.error.
   */
  captureConsoleError?: boolean;

  /**
   * Custom `fetch` implementation — useful for testing or for using
   * `node-fetch` on very old Node versions. Defaults to the global `fetch`.
   */
  fetch?: typeof fetch;
}

export interface Client {
  capture(error: unknown, options?: CaptureOptions): void;
  captureMessage(message: string, options?: CaptureOptions): void;
  setUser(user: User | null): void;
  setContext(key: string, value: unknown): void;
  setTag(key: string, value: string | number | boolean): void;
  /**
   * Wait for any in-flight requests to finish. Returns true if all requests
   * succeeded, false if at least one failed/timed out. Pass a `timeoutMs`
   * to bound the wait (defaults to 2000ms).
   */
  flush(timeoutMs?: number): Promise<boolean>;
  /** Stop processing future events. Existing in-flight requests still run. */
  close(): void;
}

export interface CaptureOptions {
  level?: Level;
  tags?: Record<string, string | number | boolean>;
  extra?: Record<string, unknown>;
  user?: User;
  /** Override the URL field (defaults to current page URL in browsers). */
  url?: string;
  /** Route this one event to a project, overriding `init({ project })`. */
  project?: string;
}

export interface TriggerTestErrorOptions {
  /** Override the default test error message. */
  message?: string;
  /**
   * URL to attribute the test error to. Routing uses this to pick the
   * project / repo, so set it to the page or route you're verifying. The
   * browser entry (`@autotix/sdk/browser`) fills this in from
   * `location.href` automatically.
   */
  url?: string;
  /** Extra tags merged onto the event (always includes `autotix_test: true`). */
  tags?: Record<string, string | number | boolean>;
}
