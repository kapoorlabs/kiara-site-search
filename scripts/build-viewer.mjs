#!/usr/bin/env node
/**
 * Builds the kiara-viz browser client into src/viz/assets/ (git-ignored):
 * viewer.js (bundled + minified), app.css, reader.css and fonts.css
 * (OFL web fonts inlined as base64 so the generated page stays one offline file).
 */
import { build, transform } from "esbuild";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const client = join(root, "src/viz/client");
const out = join(root, "src/viz/assets");
const require = createRequire(import.meta.url);
mkdirSync(out, { recursive: true });

const js = await build({
  entryPoints: [join(client, "main.ts")],
  bundle: true,
  minify: true,
  format: "iife",
  target: "es2020",
  platform: "browser",
  legalComments: "none",
  write: false,
  logLevel: "warning",
});
writeFileSync(join(out, "viewer.js"), js.outputFiles[0].text);

for (const name of ["app.css", "reader.css"]) {
  const css = await transform(readFileSync(join(client, name), "utf8"), { loader: "css", minify: true });
  writeFileSync(join(out, name), css.code);
}

const FONTS = [
  ["Literata", "@fontsource/literata", "literata-latin-400-normal.woff2", 400, "normal"],
  ["Literata", "@fontsource/literata", "literata-latin-400-italic.woff2", 400, "italic"],
  ["Literata", "@fontsource/literata", "literata-latin-600-normal.woff2", 600, "normal"],
  ["Literata", "@fontsource/literata", "literata-latin-700-normal.woff2", 700, "normal"],
  ["Young Serif", "@fontsource/young-serif", "young-serif-latin-400-normal.woff2", 400, "normal"],
];
const faces = FONTS.map(([family, pkg, file, weight, style]) => {
  const path = join(dirname(require.resolve(`${pkg}/package.json`)), "files", file);
  const data = readFileSync(path).toString("base64");
  return `@font-face{font-family:"${family}";font-style:${style};font-weight:${weight};font-display:swap;src:url(data:font/woff2;base64,${data}) format("woff2")}`;
});
writeFileSync(join(out, "fonts.css"), faces.join("\n"));

const kb = (text) => `${Math.round(Buffer.byteLength(text) / 1024)} KB`;
console.log(
  `kiara-viz client: viewer.js ${kb(js.outputFiles[0].text)}, fonts.css ${kb(faces.join("\n"))}`,
);
