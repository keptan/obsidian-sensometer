import { build } from "esbuild";
import { readFile, mkdir, copyFile } from "node:fs/promises";

import { createHash } from "node:crypto";

// Fingerprint inference code and weights independently of the plugin version.
async function fingerprint(files) {
  const hash = createHash("sha256");
  for (const file of files) hash.update(await readFile(file));
  return hash.digest("hex");
}
const models = {
  compact: await fingerprint(["src/classifier.ts", "src/model.json", "src/features.bin"]),
  contextual: await fingerprint(["src/bge.ts", "src/dot.ts", "src/runner.ts", "weights/index.json",
    "weights/adapter.bin", "weights/vocab.txt", "weights/norms.json"]),
};
const thresholds = JSON.parse(await readFile("weights/index.json", "utf8")).head.thresholds;
const notice = await readFile("NOTICE.md", "utf8");
const common = {
  bundle: true,
  platform: "browser",
  target: "es2020",
  loader: { ".bin": "binary", ".txt": "text" },
};
const worker = await build({
  ...common,
  entryPoints: ["src/worker.ts"],
  format: "iife",
  write: false,
});
await build({
  ...common,
  entryPoints: ["src/main.ts"],
  format: "cjs",
  plugins: [{
    name: "embedded-worker",
    setup(builder) {
      builder.onResolve({ filter: /^embedded:models$/ }, () => ({ path: "models", namespace: "models" }));
      builder.onLoad({ filter: /.*/, namespace: "models" }, () => ({
        contents: JSON.stringify({ ...models, thresholds }),
        loader: "json",
      }));
      builder.onResolve({ filter: /^embedded:worker$/ }, () => ({ path: "worker", namespace: "inline" }));
      builder.onLoad({ filter: /.*/, namespace: "inline" }, () => ({
        contents: worker.outputFiles[0].text,
        loader: "text",
      }));
    },
  }],
  external: ["obsidian", "@codemirror/state", "@codemirror/view"],
  banner: { js: "/*!\n" + notice.trim() + "\n*/" },
  footer: { js: "module.exports = module.exports.default;" },
  outfile: "main.js",
});

// Keep the linked test vault isolated from source and development dependencies.
await mkdir("dist/sensometer", { recursive: true });
for (const file of ["main.js", "manifest.json", "styles.css"]) {
  await copyFile(file, "dist/sensometer/" + file);
}
