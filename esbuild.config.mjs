import { build } from "esbuild";
import { readFile, mkdir, copyFile } from "node:fs/promises";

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
