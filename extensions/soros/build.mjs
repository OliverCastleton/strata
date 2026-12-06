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
  entryPoints: ["src/background.ts", "src/popup.ts", "src/panel.ts", "src/blocked.ts", "src/options.ts"],
  bundle: true,
  format: "esm",
  target: "chrome116",
  outdir: "dist",
  logLevel: "info",
};
if (watch) {
  const ctx = await esbuild.context(options);
  await ctx.watch();
} else {
  await esbuild.build(options);
}
