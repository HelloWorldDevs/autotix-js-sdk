/**
 * @vitest-environment jsdom
 */
import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { init, flush, close, triggerTestError } from "../src/browser.js";

function mockFetch(): {
  fetch: typeof fetch;
  calls: Array<{ url: string; init: RequestInit }>;
} {
  const calls: Array<{ url: string; init: RequestInit }> = [];
  const fetchImpl = vi.fn(async (url: string | URL | Request, init?: RequestInit) => {
    calls.push({ url: String(url), init: init ?? {} });
    return new Response("{}", { status: 202 });
  });
  return { fetch: fetchImpl as unknown as typeof fetch, calls };
}

describe("@autotix/sdk/browser", () => {
  // Swallow ErrorEvents we synthesize so vitest doesn't report them as
  // unhandled. Real browsers show their default error UI here too — that's
  // expected behavior, not something the SDK should suppress.
  const swallow = (e: ErrorEvent) => e.preventDefault();

  beforeEach(() => {
    close();
    window.addEventListener("error", swallow);
  });
  afterEach(() => {
    close();
    window.removeEventListener("error", swallow);
  });

  describe("auto-capture: window 'error' event", () => {
    it("captures uncaught errors by default", async () => {
      const m = mockFetch();
      init({ token: "iat_test", fetch: m.fetch });

      const err = new Error("boom from window");
      window.dispatchEvent(
        new ErrorEvent("error", {
          error: err,
          message: err.message,
          filename: "https://example.com/app.js",
          lineno: 42,
          colno: 7,
          cancelable: true,
        }),
      );

      await flush();
      expect(m.calls).toHaveLength(1);
      const body = JSON.parse(m.calls[0]!.init.body as string);
      expect(body.message).toBe("boom from window");
      expect(body.url).toBe("http://localhost:3000/"); // jsdom default
    });

    it("can be disabled via captureUnhandledErrors=false", async () => {
      const m = mockFetch();
      init({
        token: "iat_test",
        fetch: m.fetch,
        captureUnhandledErrors: false,
      });

      window.dispatchEvent(
        new ErrorEvent("error", {
          error: new Error("ignored"),
          cancelable: true,
        }),
      );

      await flush();
      expect(m.calls).toHaveLength(0);
    });
  });

  describe("auto-capture: unhandled promise rejection", () => {
    it("captures rejected promises by default", async () => {
      const m = mockFetch();
      init({ token: "iat_test", fetch: m.fetch });

      // jsdom doesn't fire unhandledrejection automatically — synthesize.
      const reason = new Error("rejected");
      const event = new Event("unhandledrejection") as PromiseRejectionEvent;
      Object.defineProperty(event, "reason", { value: reason });
      Object.defineProperty(event, "promise", { value: Promise.resolve() });
      window.dispatchEvent(event);

      await flush();
      expect(m.calls).toHaveLength(1);
      const body = JSON.parse(m.calls[0]!.init.body as string);
      expect(body.message).toBe("rejected");
    });

    it("can be disabled via captureUnhandledRejections=false", async () => {
      const m = mockFetch();
      init({
        token: "iat_test",
        fetch: m.fetch,
        captureUnhandledRejections: false,
      });

      const event = new Event("unhandledrejection") as PromiseRejectionEvent;
      Object.defineProperty(event, "reason", { value: new Error("ignored") });
      Object.defineProperty(event, "promise", { value: Promise.resolve() });
      window.dispatchEvent(event);

      await flush();
      expect(m.calls).toHaveLength(0);
    });
  });

  describe("auto-capture: console.error", () => {
    it("is OFF by default", async () => {
      const m = mockFetch();
      init({ token: "iat_test", fetch: m.fetch });
      console.error("should not be captured");
      await flush();
      expect(m.calls).toHaveLength(0);
    });

    it("captures when enabled", async () => {
      const m = mockFetch();
      // Silence the actual console output during the test.
      const originalErr = console.error;
      console.error = vi.fn();
      try {
        init({
          token: "iat_test",
          fetch: m.fetch,
          captureConsoleError: true,
        });
        console.error("ouch");
        await flush();
      } finally {
        console.error = originalErr;
      }
      expect(m.calls).toHaveLength(1);
      const body = JSON.parse(m.calls[0]!.init.body as string);
      expect(body.message).toContain("ouch");
    });

    it("preserves the original console.error behavior when enabled", async () => {
      const m = mockFetch();
      const spy = vi.fn();
      const originalErr = console.error;
      console.error = spy;
      try {
        init({
          token: "iat_test",
          fetch: m.fetch,
          captureConsoleError: true,
        });
        console.error("hi", { detail: 1 });
        // Spy should have received the call AFTER being wrapped.
        expect(spy).toHaveBeenCalledWith("hi", { detail: 1 });
      } finally {
        console.error = originalErr;
      }
    });
  });

  describe("re-init() cleans up previous listeners", () => {
    it("doesn't double-capture after a second init()", async () => {
      const m = mockFetch();
      init({ token: "iat_test", fetch: m.fetch });
      init({ token: "iat_test", fetch: m.fetch });

      window.dispatchEvent(
        new ErrorEvent("error", {
          error: new Error("once"),
          cancelable: true,
        }),
      );
      await flush();
      expect(m.calls).toHaveLength(1);
    });
  });

  describe("triggerTestError()", () => {
    it("fills in the current page URL automatically", async () => {
      const m = mockFetch();
      init({ token: "iat_test", fetch: m.fetch });

      const sent = triggerTestError();
      await flush();

      expect(sent).toBe(true);
      const body = JSON.parse(m.calls[0]!.init.body as string);
      expect(body.url).toBe(window.location.href);
      expect(body.tags.autotix_test).toBe(true);
    });

    it("lets an explicit url override the page URL", async () => {
      const m = mockFetch();
      init({ token: "iat_test", fetch: m.fetch });
      triggerTestError({ url: "https://app.example.com/checkout" });
      await flush();
      const body = JSON.parse(m.calls[0]!.init.body as string);
      expect(body.url).toBe("https://app.example.com/checkout");
    });
  });
});

describe("runtime label in the browser build", () => {
  it("stamps events as browser", async () => {
    const m = mockFetch();
    init({ token: "iat_test", fetch: m.fetch, captureUnhandledErrors: false, captureUnhandledRejections: false });
    triggerTestError({ message: "rt" });
    await flush();
    const body = JSON.parse(String(m.calls[m.calls.length - 1]?.init.body));
    expect(body.runtime).toBe("browser");
    expect(m.calls[m.calls.length - 1]?.init.keepalive).toBe(true);
    close();
  });
});
