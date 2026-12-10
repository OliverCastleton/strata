// Bundle the extension into dist/ (load dist/ as an unpacked extension).
import * as esbuild from "esbuild";
import { cpSync, mkdirSync, rmSync } from "node:fs";

const watch = process.argv.includes("--watch");
rmSync("dist", { recursive: true, force: true });
mkdirSync("dist", { recursive: true });
cpSync("static", "dist", { recursive: true });
// The Strata design kit (tokens, components, bundled OFL fonts) from design/.
cpSync("../../design/css", "dist/kit/css", { recursive: true });
cpSync("../../design/fonts", "dist/kit/fonts", { recursive: true });

const options = {
  entryPoints: ["src/background.ts", "src/panel.ts", "src/sync-page.ts", "src/library-page.ts", "src/card-popup.ts", "src/shortcuts-page.ts"],
  bundle: true,
  format: "esm",
  target: "chrome116",
  outdir: "dist",
  logLevel: "info",
};
// Content scripts can't be modules: the DuckDuckGo skin is a classic script.
const content = { entryPoints: ["src/serp.ts"], bundle: true, format: "iife", target: "chrome116", outdir: "dist", logLevel: "info" };
if (watch) {
  const c2 = await esbuild.context(content);
  await c2.watch();
  const ctx = await esbuild.context(options);
  await ctx.watch();
} else {
  await esbuild.build(options);
  await esbuild.build(content);
}
