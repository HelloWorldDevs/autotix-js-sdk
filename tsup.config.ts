import { defineConfig } from "tsup";

export default defineConfig({
  // Two entry points so apps that only need the manual API don't pay the
  // cost of the browser auto-capture code:
  //   - `index`   — universal core (Node, browsers, edge); manual capture only
  //   - `browser` — re-exports core + auto-capture (window.onerror, etc.)
  entry: {
    index: "src/index.ts",
    browser: "src/browser.ts",
  },
  format: ["esm", "cjs"],
  dts: true,
  clean: true,
  sourcemap: true,
  minify: true,
  target: "es2020",
  // Keep the package zero-dep so the bundle size budget holds.
  external: [],
});
