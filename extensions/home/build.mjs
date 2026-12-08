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

const common = { bundle: true, target: "chrome116", outdir: "dist", logLevel: "info" };
const builds = [
  { ...common, entryPoints: ["src/newtab.ts", "src/yt-page.ts", "src/background.ts", "src/unhook-popup.ts"], format: "esm" },
  // Content scripts can't be modules.
  { ...common, entryPoints: ["src/yt-content.ts", "src/yt-bg.ts"], format: "iife" },
];
for (const options of builds) {
  if (watch) await (await esbuild.context(options)).watch();
  else await esbuild.build(options);
}
