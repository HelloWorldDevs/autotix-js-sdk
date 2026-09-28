import { describe, it, expect, vi } from "vitest";
import { createTransport } from "../src/transport.js";
import type { Event } from "../src/types.js";

const baseEvent: Event = {
  message: "test",
  level: "error",
  timestamp: 0,
};

describe("transport", () => {
  it("posts to the configured endpoint with the right headers", async () => {
    const fetchMock = vi.fn(async () => new Response("{}", { status: 202 }));
    const t = createTransport({
      endpoint: "https://example.com/i",
      token: "iat_x",
      fetch: fetchMock as unknown as typeof fetch,
    });
    const ok = await t.send(baseEvent);
    expect(ok).toBe(true);

    const [url, init] = fetchMock.mock.calls[0]!;
    expect(url).toBe("https://example.com/i");
    expect((init as RequestInit).method).toBe("POST");
    const headers = (init as RequestInit).headers as Record<string, string>;
    expect(headers["X-Ingest-Token"]).toBe("iat_x");
    expect(JSON.parse((init as RequestInit).body as string)).toEqual(baseEvent);
  });

  it("returns false on non-2xx without throwing", async () => {
    const fetchMock = vi.fn(async () => new Response("nope", { status: 401 }));
    const t = createTransport({
      endpoint: "https://example.com/i",
      token: "iat_x",
      fetch: fetchMock as unknown as typeof fetch,
    });
    const ok = await t.send(baseEvent);
    expect(ok).toBe(false);
  });

  it("returns false on network error without throwing", async () => {
    const fetchMock = vi.fn(async () => {
      throw new Error("ECONNREFUSED");
    });
    const t = createTransport({
      endpoint: "https://example.com/i",
      token: "iat_x",
      fetch: fetchMock as unknown as typeof fetch,
    });
    const ok = await t.send(baseEvent);
    expect(ok).toBe(false);
  });

  // keepalive is browser-only now; see the "keepalive is browser-only"
  // block below for both environments.

  describe("flush", () => {
    it("returns true immediately when nothing is in flight", async () => {
      const t = createTransport({
        endpoint: "https://example.com/i",
        token: "iat_x",
        fetch: vi.fn() as unknown as typeof fetch,
      });
      expect(await t.flush(100)).toBe(true);
    });

    it("waits for in-flight requests to complete", async () => {
      let resolveFetch: (r: Response) => void = () => {};
      const fetchMock = vi.fn(
        () =>
          new Promise<Response>((resolve) => {
            resolveFetch = resolve;
          }),
      );
      const t = createTransport({
        endpoint: "https://example.com/i",
        token: "iat_x",
        fetch: fetchMock as unknown as typeof fetch,
      });
      const sendPromise = t.send(baseEvent);

      // Without resolving fetch, flush(50) should time out and return false.
      const flushed = await t.flush(50);
      expect(flushed).toBe(false);

      // Resolve the in-flight fetch so the test can clean up.
      resolveFetch(new Response("{}", { status: 202 }));
      await sendPromise;
    });
  });
});

describe("transport — keepalive is browser-only", () => {
  it("omits keepalive on server runtimes (no window/document)", async () => {
    const fetchMock = vi.fn(async () => new Response("{}", { status: 202 }));
    const t = createTransport({ endpoint: "https://example.com/i", token: "iat_x", fetch: fetchMock as unknown as typeof fetch });
    await t.send(baseEvent);
    const init = fetchMock.mock.calls[0]![1] as RequestInit;
    expect("keepalive" in init).toBe(false);
  });

  it("sets keepalive when a browser document is present", async () => {
    const g = globalThis as unknown as Record<string, unknown>;
    g.window = {};
    g.document = {};
    try {
      const fetchMock = vi.fn(async () => new Response("{}", { status: 202 }));
      const t = createTransport({ endpoint: "https://example.com/i", token: "iat_x", fetch: fetchMock as unknown as typeof fetch });
      await t.send(baseEvent);
      const init = fetchMock.mock.calls[0]![1] as RequestInit;
      expect(init.keepalive).toBe(true);
    } finally {
      delete g.window;
      delete g.document;
    }
  });
});
