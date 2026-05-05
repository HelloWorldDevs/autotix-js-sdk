/**
 * @vitest-environment jsdom
 */
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { render } from "@testing-library/react";

const initMock = vi.fn();
vi.mock("../../src/browser.js", () => ({
  init: (...args: unknown[]) => initMock(...args),
}));

import { AutotixProvider } from "../../src/nextjs/client.js";
import { _resetWarnings } from "../../src/warn.js";

describe("@autotix/sdk/nextjs/client (AutotixProvider)", () => {
  const envBackup: Record<string, string | undefined> = {};
  const KEYS = [
    "NEXT_PUBLIC_AUTOTIX_INGEST_TOKEN",
    "NEXT_PUBLIC_VERCEL_ENV",
    "NEXT_PUBLIC_VERCEL_GIT_COMMIT_SHA",
    "NODE_ENV",
  ];

  beforeEach(() => {
    initMock.mockClear();
    _resetWarnings();
    for (const k of KEYS) envBackup[k] = process.env[k];
    for (const k of KEYS) delete process.env[k];
  });

  afterEach(() => {
    for (const k of KEYS) {
      if (envBackup[k] === undefined) delete process.env[k];
      else process.env[k] = envBackup[k];
    }
  });

  it("renders nothing visible (returns null)", () => {
    const { container } = render(<AutotixProvider token="iat_x" />);
    expect(container.innerHTML).toBe("");
  });

  it("calls init with the explicit token prop", () => {
    render(<AutotixProvider token="iat_explicit" environment="prod" release="v1" />);
    expect(initMock).toHaveBeenCalledWith({
      token: "iat_explicit",
      environment: "prod",
      release: "v1",
      sampleRate: undefined,
      beforeSend: undefined,
    });
  });

  it("falls back to NEXT_PUBLIC_AUTOTIX_INGEST_TOKEN", () => {
    process.env.NEXT_PUBLIC_AUTOTIX_INGEST_TOKEN = "iat_from_env";
    render(<AutotixProvider />);
    expect(initMock).toHaveBeenCalledWith(
      expect.objectContaining({ token: "iat_from_env" }),
    );
  });

  it("auto-derives environment from NEXT_PUBLIC_VERCEL_ENV", () => {
    process.env.NEXT_PUBLIC_AUTOTIX_INGEST_TOKEN = "iat_x";
    process.env.NEXT_PUBLIC_VERCEL_ENV = "preview";
    render(<AutotixProvider />);
    expect(initMock).toHaveBeenCalledWith(
      expect.objectContaining({ environment: "preview" }),
    );
  });

  it("auto-derives release from NEXT_PUBLIC_VERCEL_GIT_COMMIT_SHA", () => {
    process.env.NEXT_PUBLIC_AUTOTIX_INGEST_TOKEN = "iat_x";
    process.env.NEXT_PUBLIC_VERCEL_GIT_COMMIT_SHA = "deadbeef";
    render(<AutotixProvider />);
    expect(initMock).toHaveBeenCalledWith(
      expect.objectContaining({ release: "deadbeef" }),
    );
  });

  it("explicit props beat env vars", () => {
    process.env.NEXT_PUBLIC_AUTOTIX_INGEST_TOKEN = "iat_env";
    process.env.NEXT_PUBLIC_VERCEL_ENV = "preview";
    render(
      <AutotixProvider token="iat_prop" environment="staging" />,
    );
    expect(initMock).toHaveBeenCalledWith(
      expect.objectContaining({
        token: "iat_prop",
        environment: "staging",
      }),
    );
  });

  it("warns once and no-ops when no token is available anywhere", () => {
    const warnSpy = vi.spyOn(console, "warn").mockImplementation(() => {});
    const { rerender } = render(<AutotixProvider />);
    rerender(<AutotixProvider />);
    rerender(<AutotixProvider />);
    expect(initMock).not.toHaveBeenCalled();
    expect(warnSpy).toHaveBeenCalledTimes(1);
    expect(warnSpy.mock.calls[0]?.[0]).toMatch(/no ingest token is set/i);
    warnSpy.mockRestore();
  });

  it("does NOT warn when NEXT_PUBLIC_AUTOTIX_DISABLED=true", () => {
    process.env.NEXT_PUBLIC_AUTOTIX_DISABLED = "true";
    const warnSpy = vi.spyOn(console, "warn").mockImplementation(() => {});
    render(<AutotixProvider />);
    expect(initMock).not.toHaveBeenCalled();
    expect(warnSpy).not.toHaveBeenCalled();
    warnSpy.mockRestore();
    delete process.env.NEXT_PUBLIC_AUTOTIX_DISABLED;
  });

  it("forwards sampleRate + beforeSend to init", () => {
    const beforeSend = vi.fn();
    render(
      <AutotixProvider token="iat_x" sampleRate={0.1} beforeSend={beforeSend} />,
    );
    expect(initMock).toHaveBeenCalledWith(
      expect.objectContaining({ sampleRate: 0.1, beforeSend }),
    );
  });
});
