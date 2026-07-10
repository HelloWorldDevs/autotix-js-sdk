import { defineConfig } from "tsup";

export default defineConfig({
  // Two entry points so apps that only need the manual API don't pay the
  // cost of the browser auto-capture code:
  //   - `index`   — universal core (Node, browsers, edge); manual capture only
  //   - `browser` — re-exports core + auto-capture (window.onerror, etc.)
  entry: {
    index: "src/index.ts",
    browser: "src/browser.ts",
    // Node-only server-side environment reporter for the vuln-scan feature.
    environment: "src/environment.ts",
    "nextjs/server": "src/nextjs/server.ts",
    "nextjs/client": "src/nextjs/client.tsx",
  },
  format: ["esm", "cjs"],
  dts: true,
  clean: true,
  sourcemap: true,
  minify: true,
  target: "es2020",
  // React is a peer dep — must NOT be bundled or two copies will collide.
  external: ["react"],
});
