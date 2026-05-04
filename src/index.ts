/**
 * Universal entry — works in browsers, Node, edge, Lambdas.
 *
 * Apps that ALSO want browser auto-capture (window.onerror, unhandledrejection)
 * should import from `@autotix/sdk/browser` instead. That module re-exports
 * everything here AND wires up the global handlers when init() is called.
 */

export { init, capture, captureMessage, setUser, setContext, setTag, flush, close, getClient } from "./client.js";
export type {
  Client,
  CaptureOptions,
  Event,
  InitOptions,
  Level,
  User,
} from "./types.js";
