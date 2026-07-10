/**
 * @autotix/sdk/environment — server-side environment reporter.
 *
 * Reports the running app's Node version + resolved npm dependency
 * versions to Autotix's ``/api/telemetry/env`` endpoint so the
 * Vulnerability Scanning feature can cross-reference them against
 * OSV.dev.  Node-only (reads ``node_modules``); never import this into
 * browser code.
 *
 * Reporting is deliberately cheap + infrequent: call ``reportEnvironment``
 * once at boot.  The helper computes a fingerprint, and the server
 * no-ops an unchanged report.  Pair with ``shouldReport`` + your own
 * persisted "last reported at" if you want to skip the network call
 * entirely between monthly checks.
 *
 * Requires the org's webhook token (the same one the error webhook
 * uses) — a SERVER secret.  Do not expose it to the browser.
 */

import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { join } from "node:path";

export interface ReportEnvironmentOptions {
  /** Org webhook token (server secret). */
  token: string;
  /** The site's public URL — used as the report key. */
  siteUrl: string;
  /** Optional Autotix project key to scope the report to a Project. */
  projectKey?: string;
  /** Override the ingest base. Defaults to https://app.autotix.io. */
  baseUrl?: string;
  /**
   * Directory whose package.json + node_modules describe the app.
   * Defaults to process.cwd().
   */
  cwd?: string;
  /**
   * Platform tag stored with the report.  Defaults to "nextjs"; pass
   * "javascript" for a non-Next Node app.
   */
  platform?: "nextjs" | "javascript";
  /** Injected for tests. Defaults to global fetch. */
  fetchImpl?: typeof fetch;
}

export interface EnvPackage {
  name: string;
  version: string;
  ecosystem: "npm";
}

export interface ReportEnvironmentResult {
  ok: boolean;
  status: number;
  stored?: boolean;
  changed?: boolean;
  nextCheckDays?: number;
  reason?: string;
  error?: string;
}

/**
 * Resolve the installed version of each declared dependency by reading
 * ``node_modules/<name>/package.json``.  Declared ranges (^, ~) are not
 * useful for CVE matching, so we read the actually-installed version.
 * Dependencies that can't be resolved (optional/peer not installed) are
 * skipped.
 */
export function collectNpmPackages(cwd: string): EnvPackage[] {
  let manifest: {
    dependencies?: Record<string, string>;
    devDependencies?: Record<string, string>;
  };
  try {
    manifest = JSON.parse(
      readFileSync(join(cwd, "package.json"), "utf8"),
    );
  } catch {
    return [];
  }

  const names = new Set<string>([
    ...Object.keys(manifest.dependencies ?? {}),
    // devDependencies are included — a vulnerable build-time tool still
    // matters, and CVEs are cheap to display + easy to dismiss.
    ...Object.keys(manifest.devDependencies ?? {}),
  ]);

  const req = createRequire(join(cwd, "package.json"));
  const out: EnvPackage[] = [];
  for (const name of names) {
    try {
      const pkgPath = req.resolve(`${name}/package.json`);
      const pkg = JSON.parse(readFileSync(pkgPath, "utf8")) as {
        version?: string;
      };
      if (pkg.version) {
        out.push({ name, version: pkg.version, ecosystem: "npm" });
      }
    } catch {
      // not resolvable from this cwd — skip
    }
  }
  return out;
}

/** Deterministic fingerprint — must match the server's computeFingerprint. */
export function fingerprintEnvironment(input: {
  platform: string;
  platformVersion: string | null;
  runtime: string | null;
  packages: EnvPackage[];
}): string {
  const sorted = [...input.packages].sort((a, b) =>
    a.name === b.name
      ? a.version.localeCompare(b.version)
      : a.name.localeCompare(b.name),
  );
  const parts = [
    input.platform,
    input.platformVersion ?? "",
    input.runtime ?? "",
    ...sorted.map((p) => `${p.ecosystem}:${p.name}@${p.version}`),
  ];
  return createHash("sha256").update(parts.join("\n")).digest("hex");
}

/**
 * Collect the environment and POST it to Autotix.  Resolves with the
 * server's response (or an error result — never throws, so a telemetry
 * hiccup can't take down app boot).
 */
export async function reportEnvironment(
  options: ReportEnvironmentOptions,
): Promise<ReportEnvironmentResult> {
  const {
    token,
    siteUrl,
    projectKey,
    baseUrl = "https://app.autotix.io",
    cwd = process.cwd(),
    platform = "nextjs",
    fetchImpl = fetch,
  } = options;

  if (!token) return { ok: false, status: 0, error: "token is required" };
  if (!siteUrl) return { ok: false, status: 0, error: "siteUrl is required" };

  const packages = collectNpmPackages(cwd);
  const runtime = `node ${process.versions.node}`;

  // Next.js version, when resolvable, is the "platform version".
  let platformVersion: string | null = null;
  const next = packages.find((p) => p.name === "next");
  if (next) platformVersion = next.version;

  const body = {
    siteUrl,
    platform,
    platformVersion,
    runtime,
    packages,
    projectKey: projectKey ?? null,
  };

  const url = `${baseUrl.replace(/\/$/, "")}/api/telemetry/env`;
  try {
    const res = await fetchImpl(url, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        "x-webhook-token": token,
      },
      body: JSON.stringify(body),
    });
    let json: Record<string, unknown> = {};
    try {
      json = (await res.json()) as Record<string, unknown>;
    } catch {
      // non-JSON response — leave json empty
    }
    return {
      ok: res.ok,
      status: res.status,
      stored: json.stored as boolean | undefined,
      changed: json.changed as boolean | undefined,
      nextCheckDays: json.nextCheckDays as number | undefined,
      reason: json.reason as string | undefined,
    };
  } catch (e) {
    return {
      ok: false,
      status: 0,
      error: e instanceof Error ? e.message : "network error",
    };
  }
}
