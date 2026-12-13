import { sentenceSpans } from "../src/analysis.ts";
import { fileURLToPath } from "node:url";
import assert from "node:assert/strict";
import test from "node:test";
import { build } from "esbuild";

const bundle = await build({
  absWorkingDir: fileURLToPath(new URL("..", import.meta.url)),
  entryPoints: ["src/classifier.ts"], bundle: true, format: "esm", write: false,
  platform: "browser", loader: { ".bin": "binary" },
});
const { classify } = await import("data:text/javascript;base64," + Buffer.from(bundle.outputFiles[0].contents).toString("base64"));

test("loads the embedded model and excludes non-prose", () => {
  const sentence = "The bitter taste of salt lingered on my tongue.";
  const source = ["---", "title: Music", "---", "```", sentence, "```", sentence].join("\n");
  const spans = sentenceSpans(source);
  assert.equal(spans.length, 1);
  assert.equal(source.slice(spans[0].from, spans[0].to), sentence);
  const result = classify(spans[0].text);
  assert.equal(result.strongest, 3);
  assert.equal(result.scores.length, 7);
  assert.ok(result.labels.includes(3));
  assert.equal(classify("1234"), null);
});
