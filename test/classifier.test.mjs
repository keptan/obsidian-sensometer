import { fileURLToPath } from "node:url";
import assert from "node:assert/strict";
import test from "node:test";
import { build } from "esbuild";

const bundle = await build({
  absWorkingDir: fileURLToPath(new URL("..", import.meta.url)),
  entryPoints: ["src/classifier.js"], bundle: true, format: "esm", write: false,
  platform: "browser", loader: { ".bin": "binary" },
});
const { analyze, classify } = await import("data:text/javascript;base64," + Buffer.from(bundle.outputFiles[0].contents).toString("base64"));

test("loads the embedded model and excludes non-prose", () => {
  const sentence = "The bitter taste of salt lingered on my tongue.";
  const source = ["---", "title: Music", "---", "```", sentence, "```", sentence].join("\n");
  const result = analyze(source);
  assert.equal(result.sentenceCount, 1);
  assert.equal(result.sentences.length, 1);
  assert.equal(source.slice(result.sentences[0].from, result.sentences[0].to), sentence);
  assert.equal(result.sentences[0].strongest, 3);
  assert.equal(classify("1234"), null);
});

test("drops removed prose from the editor cache", () => {
  const cache = new Map();
  analyze("We went home. We went home.", cache);
  assert.equal(cache.size, 1);
  analyze("", cache);
  assert.equal(cache.size, 0);
});
