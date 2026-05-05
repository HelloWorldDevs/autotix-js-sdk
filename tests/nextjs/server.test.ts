import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";

// Mock the core init/capture so we can assert what arrived without
// actually firing network requests.
const initMock = vi.fn();
const captureMock = vi.fn();
vi.mock("../../src/client.js", () => ({
  init: (...args: unknown[]) => initMock(...args),
  capture: (...args: unknown[]) => captureMock(...args),
}));

async function freshImport() {
  vi.resetModules();
  return await import("../../src/nextjs/server.js");
}

describe("@autotix/sdk/nextjs (server)", () => {
  // Snapshot envs we mutate per-test so other tests don't pick up our changes.
  const envBackup: Record<string, string | undefined> = {};
  const KEYS = [
    "AUTOTIX_INGEST_TOKEN",
    "NEXT_PUBLIC_AUTOTIX_INGEST_TOKEN",
    "AUTOTIX_DISABLED",
    "VERCEL_ENV",
    "NODE_ENV",
    "VERCEL_GIT_COMMIT_SHA",
    "RELEASE",
    "NEXT_RUNTIME",
  ];

  beforeEach(() => {
    initMock.mockClear();
    captureMock.mockClear();
    for (const k of KEYS) envBackup[k] = process.env[k];
    for (const k of KEYS) delete process.env[k];
  });

  afterEach(() => {
    for (const k of KEYS) {
      if (envBackup[k] === undefined) delete process.env[k];
      else process.env[k] = envBackup[k];
    }
  });

  describe("register()", () => {
    it("warns once and no-ops when no token is set", async () => {
      const warnSpy = vi.spyOn(console, "warn").mockImplementation(() => {});
      const { register } = await freshImport();
      register();
      register();
      register();
      expect(initMock).not.toHaveBeenCalled();
      // Warning fires exactly once even after multiple register() calls.
      expect(warnSpy).toHaveBeenCalledTimes(1);
      expect(warnSpy.mock.calls[0]?.[0]).toMatch(/no ingest token is set/i);
      warnSpy.mockRestore();
    });

    it("does NOT warn when AUTOTIX_DISABLED=true", async () => {
      process.env.AUTOTIX_DISABLED = "true";
      const warnSpy = vi.spyOn(console, "warn").mockImplementation(() => {});
      const { register } = await freshImport();
      register();
      expect(initMock).not.toHaveBeenCalled();
      expect(warnSpy).not.toHaveBeenCalled();
      warnSpy.mockRestore();
    });

    it("inits with AUTOTIX_INGEST_TOKEN when set", async () => {
      process.env.AUTOTIX_INGEST_TOKEN = "iat_server";
      process.env.NODE_ENV = "production";
      const { register } = await freshImport();
      register();
      expect(initMock).toHaveBeenCalledWith({
        token: "iat_server",
        environment: "production",
        release: undefined,
      });
    });

    it("falls back to NEXT_PUBLIC_AUTOTIX_INGEST_TOKEN", async () => {
      process.env.NEXT_PUBLIC_AUTOTIX_INGEST_TOKEN = "iat_public";
      const { register } = await freshImport();
      register();
      expect(initMock).toHaveBeenCalledWith(
        expect.objectContaining({ token: "iat_public" }),
      );
    });

    it("server-side token wins over public when both are set", async () => {
      process.env.AUTOTIX_INGEST_TOKEN = "iat_server";
      process.env.NEXT_PUBLIC_AUTOTIX_INGEST_TOKEN = "iat_public";
      const { register } = await freshImport();
      register();
      expect(initMock).toHaveBeenCalledWith(
        expect.objectContaining({ token: "iat_server" }),
      );
    });

    it("auto-derives environment + release from Vercel env vars", async () => {
      process.env.AUTOTIX_INGEST_TOKEN = "iat_x";
      process.env.VERCEL_ENV = "preview";
      process.env.VERCEL_GIT_COMMIT_SHA = "abc123";
      const { register } = await freshImport();
      register();
      expect(initMock).toHaveBeenCalledWith({
        token: "iat_x",
        environment: "preview",
        release: "abc123",
      });
    });

    it("is idempotent — second call doesn't re-init", async () => {
      process.env.AUTOTIX_INGEST_TOKEN = "iat_x";
      const { register } = await freshImport();
      register();
      register();
      register();
      expect(initMock).toHaveBeenCalledTimes(1);
    });

    it("skips when running in the edge runtime", async () => {
      process.env.AUTOTIX_INGEST_TOKEN = "iat_x";
      process.env.NEXT_RUNTIME = "edge";
      const { register } = await freshImport();
      register();
      expect(initMock).not.toHaveBeenCalled();
    });

    it("runs in nodejs runtime explicitly", async () => {
      process.env.AUTOTIX_INGEST_TOKEN = "iat_x";
      process.env.NEXT_RUNTIME = "nodejs";
      const { register } = await freshImport();
      register();
      expect(initMock).toHaveBeenCalled();
    });
  });

  describe("onRequestError()", () => {
    it("forwards the error to capture() with route metadata", async () => {
      const { onRequestError } = await freshImport();
      const err = new Error("server crash");
      onRequestError(
        err,
        { path: "/checkout", method: "POST" },
        {
          routerKind: "App Router",
          routePath: "/checkout/[id]",
          routeType: "route",
        },
      );

      expect(captureMock).toHaveBeenCalledWith(err, {
        url: "/checkout",
        tags: {
          method: "POST",
          routerKind: "App Router",
          routePath: "/checkout/[id]",
          routeType: "route",
        },
      });
    });

    it("handles missing context fields gracefully", async () => {
      const { onRequestError } = await freshImport();
      onRequestError(new Error("x"), { path: "/", method: "GET" }, {});
      const args = captureMock.mock.calls[0]![1] as { tags: Record<string, string> };
      expect(args.tags.routerKind).toBe("(unknown)");
      expect(args.tags.routePath).toBe("(unknown)");
      expect(args.tags.routeType).toBe("(unknown)");
    });

    it("safe to call before register() — capture is a no-op then", async () => {
      const { onRequestError } = await freshImport();
      // capture mock still records the attempt; in real usage capture()
      // returns silently when no client is initialized.
      expect(() =>
        onRequestError(new Error("orphan"), { path: "/", method: "GET" }, {}),
      ).not.toThrow();
    });
  });
});
