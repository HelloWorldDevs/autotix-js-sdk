import { describe, it, expect, beforeEach, vi } from "vitest";
import {
  init,
  capture,
  captureMessage,
  triggerTestError,
  setUser,
  setContext,
  setTag,
  flush,
  close,
} from "../src/client.js";

function mockFetch(): {
  fetch: typeof fetch;
  calls: Array<{ url: string; init: RequestInit }>;
  setResponse: (status: number) => void;
} {
  const calls: Array<{ url: string; init: RequestInit }> = [];
  let status = 202;
  const fetchImpl = vi.fn(async (url: string | URL | Request, init?: RequestInit) => {
    calls.push({ url: String(url), init: init ?? {} });
    return new Response("{}", { status });
  });
  return {
    fetch: fetchImpl as unknown as typeof fetch,
    calls,
    setResponse: (s: number) => {
      status = s;
    },
  };
}

describe("@autotix/sdk core", () => {
  beforeEach(() => {
    // Reset the singleton between tests by closing the previous one.
    close();
  });

  describe("init()", () => {
    it("throws without a token", () => {
      expect(() => init({ token: "" })).toThrow(/token/);
    });

    it("uses the default endpoint when none is provided", async () => {
      const m = mockFetch();
      init({ token: "iat_test", fetch: m.fetch });
      capture(new Error("boom"));
      await flush();
      expect(m.calls[0]?.url).toBe(
        "https://app.autotix.io/api/client-errors",
      );
    });

    it("respects a custom endpoint", async () => {
      const m = mockFetch();
      init({
        token: "iat_test",
        endpoint: "https://example.com/ingest",
        fetch: m.fetch,
      });
      capture(new Error("boom"));
      await flush();
      expect(m.calls[0]?.url).toBe("https://example.com/ingest");
    });
  });

  describe("capture()", () => {
    it("sends an Error with name + message + stack", async () => {
      const m = mockFetch();
      init({ token: "iat_test", fetch: m.fetch });

      const err = new TypeError("nope");
      capture(err);
      await flush();

      const body = JSON.parse(m.calls[0]!.init.body as string);
      expect(body.message).toBe("TypeError: nope");
      expect(body.stack).toContain("TypeError");
      expect(body.level).toBe("error");
      expect(typeof body.timestamp).toBe("number");
    });

    it("attaches the X-Ingest-Token header", async () => {
      const m = mockFetch();
      init({ token: "iat_my_token", fetch: m.fetch });
      capture(new Error("boom"));
      await flush();

      const headers = m.calls[0]!.init.headers as Record<string, string>;
      expect(headers["X-Ingest-Token"]).toBe("iat_my_token");
      expect(headers["Content-Type"]).toBe("application/json");
    });

    it("handles non-Error throws (string)", async () => {
      const m = mockFetch();
      init({ token: "iat_test", fetch: m.fetch });
      capture("string error");
      await flush();
      const body = JSON.parse(m.calls[0]!.init.body as string);
      expect(body.message).toBe("string error");
    });

    it("handles non-Error throws (object with .message)", async () => {
      const m = mockFetch();
      init({ token: "iat_test", fetch: m.fetch });
      capture({ message: "object error", stack: "fake stack" });
      await flush();
      const body = JSON.parse(m.calls[0]!.init.body as string);
      expect(body.message).toBe("object error");
      expect(body.stack).toBe("fake stack");
    });

    it("handles non-Error throws (null/undefined/number)", async () => {
      const m = mockFetch();
      init({ token: "iat_test", fetch: m.fetch });
      capture(null);
      capture(undefined);
      capture(42);
      await flush();
      expect(m.calls).toHaveLength(3);
      const messages = m.calls.map(
        (c) => JSON.parse(c.init.body as string).message,
      );
      expect(messages).toEqual(["null", "undefined", "42"]);
    });

    it("merges init-level + per-call tags (per-call wins)", async () => {
      const m = mockFetch();
      init({ token: "iat_test", fetch: m.fetch });
      setTag("module", "auth");
      setTag("version", 2);
      capture(new Error("x"), { tags: { module: "billing" } });
      await flush();
      const body = JSON.parse(m.calls[0]!.init.body as string);
      expect(body.tags).toEqual({ module: "billing", version: 2 });
    });

    it("merges init-level context + per-call extra", async () => {
      const m = mockFetch();
      init({ token: "iat_test", fetch: m.fetch });
      setContext("page", { path: "/checkout" });
      capture(new Error("x"), { extra: { requestId: "abc" } });
      await flush();
      const body = JSON.parse(m.calls[0]!.init.body as string);
      expect(body.extra).toEqual({
        page: { path: "/checkout" },
        requestId: "abc",
      });
    });

    it("attaches the user from setUser()", async () => {
      const m = mockFetch();
      init({ token: "iat_test", fetch: m.fetch });
      setUser({ id: "u_1", email: "a@b.com" });
      capture(new Error("x"));
      await flush();
      const body = JSON.parse(m.calls[0]!.init.body as string);
      expect(body.user).toEqual({ id: "u_1", email: "a@b.com" });
    });

    it("per-call user overrides setUser()", async () => {
      const m = mockFetch();
      init({ token: "iat_test", fetch: m.fetch });
      setUser({ id: "u_default" });
      capture(new Error("x"), { user: { id: "u_override" } });
      await flush();
      const body = JSON.parse(m.calls[0]!.init.body as string);
      expect(body.user).toEqual({ id: "u_override" });
    });

    it("includes environment + release from init", async () => {
      const m = mockFetch();
      init({
        token: "iat_test",
        environment: "staging",
        release: "v1.2.3",
        fetch: m.fetch,
      });
      capture(new Error("x"));
      await flush();
      const body = JSON.parse(m.calls[0]!.init.body as string);
      expect(body.environment).toBe("staging");
      expect(body.release).toBe("v1.2.3");
    });
  });

  describe("captureMessage()", () => {
    it("defaults to level=info", async () => {
      const m = mockFetch();
      init({ token: "iat_test", fetch: m.fetch });
      captureMessage("user clicked logout");
      await flush();
      const body = JSON.parse(m.calls[0]!.init.body as string);
      expect(body.message).toBe("user clicked logout");
      expect(body.level).toBe("info");
    });

    it("respects level option", async () => {
      const m = mockFetch();
      init({ token: "iat_test", fetch: m.fetch });
      captureMessage("hmm", { level: "warning" });
      await flush();
      const body = JSON.parse(m.calls[0]!.init.body as string);
      expect(body.level).toBe("warning");
    });
  });

  describe("beforeSend", () => {
    it("can transform the event", async () => {
      const m = mockFetch();
      init({
        token: "iat_test",
        fetch: m.fetch,
        beforeSend: (e) => ({ ...e, message: "redacted" }),
      });
      capture(new Error("secret"));
      await flush();
      const body = JSON.parse(m.calls[0]!.init.body as string);
      expect(body.message).toBe("redacted");
    });

    it("can drop the event by returning null", async () => {
      const m = mockFetch();
      init({ token: "iat_test", fetch: m.fetch, beforeSend: () => null });
      capture(new Error("dropped"));
      await flush();
      expect(m.calls).toHaveLength(0);
    });

    it("doesn't break delivery when beforeSend throws", async () => {
      const m = mockFetch();
      init({
        token: "iat_test",
        fetch: m.fetch,
        beforeSend: () => {
          throw new Error("buggy hook");
        },
      });
      capture(new Error("survives"));
      await flush();
      expect(m.calls).toHaveLength(1);
    });
  });

  describe("sampleRate", () => {
    it("drops events below the sample rate", async () => {
      const m = mockFetch();
      init({ token: "iat_test", fetch: m.fetch, sampleRate: 0 });
      for (let i = 0; i < 100; i++) capture(new Error(String(i)));
      await flush();
      expect(m.calls).toHaveLength(0);
    });

    it("ships events at sampleRate=1", async () => {
      const m = mockFetch();
      init({ token: "iat_test", fetch: m.fetch, sampleRate: 1 });
      capture(new Error("x"));
      await flush();
      expect(m.calls).toHaveLength(1);
    });
  });

  describe("close()", () => {
    it("stops capturing future events but lets in-flight finish", async () => {
      const m = mockFetch();
      init({ token: "iat_test", fetch: m.fetch });
      capture(new Error("before"));
      close();
      capture(new Error("after"));
      await flush();
      const messages = m.calls.map(
        (c) => JSON.parse(c.init.body as string).message,
      );
      // Plain `new Error("before")` ships as just "before" (we drop the
      // generic "Error" prefix; subclasses like TypeError keep their name).
      expect(messages).toEqual(["before"]);
    });
  });

  describe("calling capture before init", () => {
    it("is a no-op (doesn't throw)", () => {
      expect(() => capture(new Error("orphan"))).not.toThrow();
    });
  });

  describe("triggerTestError()", () => {
    it("ships a labeled, tagged test error and returns true", async () => {
      const m = mockFetch();
      init({ token: "iat_test", fetch: m.fetch });

      const sent = triggerTestError({ url: "https://app.example.com/x" });
      await flush();

      expect(sent).toBe(true);
      const body = JSON.parse(m.calls[0]!.init.body as string);
      expect(body.message).toMatch(/^AutotixTestError: /);
      expect(body.level).toBe("error");
      expect(body.url).toBe("https://app.example.com/x");
      expect(body.tags.autotix_test).toBe(true);
      expect(typeof body.stack).toBe("string");
    });

    it("uses a custom message when given one", async () => {
      const m = mockFetch();
      init({ token: "iat_test", fetch: m.fetch });
      triggerTestError({ message: "hello from CI" });
      await flush();
      const body = JSON.parse(m.calls[0]!.init.body as string);
      expect(body.message).toBe("AutotixTestError: hello from CI");
    });

    it("bypasses sampling — always arrives even at sampleRate 0", async () => {
      const m = mockFetch();
      init({ token: "iat_test", fetch: m.fetch, sampleRate: 0 });

      // A normal capture is dropped at sampleRate 0...
      capture(new Error("dropped"));
      // ...but the test trigger still ships.
      const sent = triggerTestError();
      await flush();

      expect(sent).toBe(true);
      expect(m.calls).toHaveLength(1);
      expect(
        JSON.parse(m.calls[0]!.init.body as string).message,
      ).toMatch(/^AutotixTestError: /);
    });

    it("returns false and warns when the SDK isn't initialized", () => {
      const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
      try {
        const sent = triggerTestError();
        expect(sent).toBe(false);
        expect(warn).toHaveBeenCalledOnce();
        expect(String(warn.mock.calls[0]![0])).toMatch(/isn't initialized/);
      } finally {
        warn.mockRestore();
      }
    });
  });
});

describe("project option", () => {
  beforeEach(() => close());

  function lastBody(m: ReturnType<typeof mockFetch>) {
    return JSON.parse(String(m.calls[m.calls.length - 1]?.init.body));
  }

  it("sends init({ project }) on every event", async () => {
    const m = mockFetch();
    init({ token: "iat_test", project: "OPS", fetch: m.fetch });
    capture(new Error("cron"));
    await flush();
    expect(lastBody(m).project).toBe("OPS");
  });

  it("per-call project overrides the init default", async () => {
    const m = mockFetch();
    init({ token: "iat_test", project: "OPS", fetch: m.fetch });
    capture(new Error("web"), { project: "WEB" });
    await flush();
    expect(lastBody(m).project).toBe("WEB");
  });

  it("omits the field when no project is configured", async () => {
    const m = mockFetch();
    init({ token: "iat_test", fetch: m.fetch });
    capture(new Error("x"));
    await flush();
    expect("project" in lastBody(m)).toBe(false);
  });
});

describe("runtime label", () => {
  beforeEach(() => close());

  it("stamps events captured outside a browser as server", async () => {
    const m = mockFetch();
    init({ token: "iat_test", fetch: m.fetch });
    capture(new Error("cron"));
    await flush();
    expect(JSON.parse(String(m.calls[0]?.init.body)).runtime).toBe("server");
  });
});
