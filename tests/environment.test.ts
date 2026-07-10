import { describe, it, expect, vi } from "vitest";
import {
  fingerprintEnvironment,
  reportEnvironment,
  type EnvPackage,
} from "../src/environment";

describe("fingerprintEnvironment", () => {
  const pkgs: EnvPackage[] = [
    { name: "react", version: "19.0.0", ecosystem: "npm" },
    { name: "next", version: "16.0.0", ecosystem: "npm" },
  ];

  it("is a 64-char hex string", () => {
    const fp = fingerprintEnvironment({
      platform: "nextjs",
      platformVersion: "16.0.0",
      runtime: "node 22.20.0",
      packages: pkgs,
    });
    expect(fp).toMatch(/^[0-9a-f]{64}$/);
  });

  it("is order-independent (sorts packages)", () => {
    const a = fingerprintEnvironment({
      platform: "nextjs",
      platformVersion: "16.0.0",
      runtime: "node 22.20.0",
      packages: pkgs,
    });
    const b = fingerprintEnvironment({
      platform: "nextjs",
      platformVersion: "16.0.0",
      runtime: "node 22.20.0",
      packages: [...pkgs].reverse(),
    });
    expect(a).toBe(b);
  });

  it("changes when a package version changes", () => {
    const a = fingerprintEnvironment({
      platform: "nextjs",
      platformVersion: "16.0.0",
      runtime: "node 22.20.0",
      packages: pkgs,
    });
    const b = fingerprintEnvironment({
      platform: "nextjs",
      platformVersion: "16.0.0",
      runtime: "node 22.20.0",
      packages: [
        { name: "react", version: "19.0.1", ecosystem: "npm" },
        { name: "next", version: "16.0.0", ecosystem: "npm" },
      ],
    });
    expect(a).not.toBe(b);
  });
});

describe("reportEnvironment", () => {
  it("errors early without a token (no fetch call)", async () => {
    const fetchImpl = vi.fn();
    const res = await reportEnvironment({
      token: "",
      siteUrl: "https://x.com",
      fetchImpl: fetchImpl as unknown as typeof fetch,
    });
    expect(res.ok).toBe(false);
    expect(res.error).toMatch(/token/);
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it("errors early without a siteUrl", async () => {
    const res = await reportEnvironment({
      token: "t",
      siteUrl: "",
      fetchImpl: vi.fn() as unknown as typeof fetch,
    });
    expect(res.ok).toBe(false);
    expect(res.error).toMatch(/siteUrl/);
  });

  it("POSTs to the telemetry endpoint with the webhook-token header", async () => {
    const fetchImpl = vi.fn(async () => ({
      ok: true,
      status: 200,
      json: async () => ({ stored: true, changed: true, nextCheckDays: 30 }),
    }));

    const res = await reportEnvironment({
      token: "tok_abc",
      siteUrl: "https://acme.example.com",
      projectKey: "WEB",
      cwd: "/nonexistent-so-packages-is-empty",
      fetchImpl: fetchImpl as unknown as typeof fetch,
    });

    expect(res.ok).toBe(true);
    expect(res.stored).toBe(true);
    expect(fetchImpl).toHaveBeenCalledOnce();
    const [url, init] = fetchImpl.mock.calls[0] as [string, RequestInit];
    expect(url).toBe("https://app.autotix.io/api/telemetry/env");
    expect(
      (init.headers as Record<string, string>)["x-webhook-token"],
    ).toBe("tok_abc");
    const sent = JSON.parse(init.body as string);
    expect(sent.platform).toBe("nextjs");
    expect(sent.projectKey).toBe("WEB");
    expect(sent.runtime).toMatch(/^node /);
  });

  it("never throws on a network failure — returns an error result", async () => {
    const fetchImpl = vi.fn(async () => {
      throw new Error("ECONNREFUSED");
    });
    const res = await reportEnvironment({
      token: "t",
      siteUrl: "https://x.com",
      cwd: "/nonexistent",
      fetchImpl: fetchImpl as unknown as typeof fetch,
    });
    expect(res.ok).toBe(false);
    expect(res.error).toMatch(/ECONNREFUSED/);
  });

  it("respects a custom baseUrl", async () => {
    const fetchImpl = vi.fn(async () => ({
      ok: true,
      status: 200,
      json: async () => ({ stored: false, reason: "disabled" }),
    }));
    await reportEnvironment({
      token: "t",
      siteUrl: "https://x.com",
      baseUrl: "https://staging.autotix.io/",
      cwd: "/nonexistent",
      fetchImpl: fetchImpl as unknown as typeof fetch,
    });
    const [url] = fetchImpl.mock.calls[0] as [string];
    expect(url).toBe("https://staging.autotix.io/api/telemetry/env");
  });
});
