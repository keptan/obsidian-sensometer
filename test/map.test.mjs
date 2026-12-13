import assert from "node:assert/strict";
import test from "node:test";
import { Text } from "@codemirror/state";
import { position, offsetAt, bands, density, wordAt, passages } from "../src/map.ts";
import { prediction } from "../src/prediction.ts";

const doc = Text.of(["Wind howled.", "", "Nothing happened. ".repeat(90), "Snow fell."]);
const spans = passages(doc);
const cache = new Map([
  ["Wind howled.", prediction([0, 0.8, 0, 0, 0.6, 0, 0], Array(7).fill(0.5))],
  ["Snow fell.", prediction([0.8, 0, 0, 0, 0, 0, 0], Array(7).fill(0.5))],
]);

test("line mapping round trips through blank lines, long lines and end of file", () => {
  for (let i = 0; i <= doc.length; i++) assert.equal(offsetAt(doc, position(doc, i)), i);
  assert.equal(offsetAt(doc, 1), doc.length);
  assert.equal(wordAt(spans, doc.length), 184);
  assert.equal(wordAt(spans, doc.line(2).from), 2);
});

test("each sentence contributes at most once across the stack and retains secondary senses", () => {
  const short = Text.of(["Wind howled."]);
  const rows = density(short, passages(short), cache, 200, 30);
  for (const row of rows) {
    assert.ok(Math.abs(row[1] - 4/7) < 1e-8);
    assert.ok(Math.abs(row[4] - 3/7) < 1e-8);
    assert.ok(Math.abs(row.reduce((a,b) => a+b) - 1) < 1e-8);
  }
  const solo = bands(rows, 4);
  assert.equal(solo.filter(Boolean).length, 1);
  assert.match(solo[4], /^M429 /);
  assert.ok(!solo[4].includes("NaN"));
});

test("droughts are visible, smoothing broadens peaks without running the model again", () => {
  const fine = density(doc, spans, cache, 30, 100);
  const smooth = density(doc, spans, cache, 1000, 100);
  assert.equal(fine[62].reduce((a,b) => a+b), 0);
  assert.ok(fine[0][1] > smooth[0][1]);
  assert.ok(fine[100][0] > smooth[100][0]);
  assert.ok(smooth[62][0] > 0);
  assert.equal(cache.size, 2);
  assert.deepEqual(density(Text.empty, [], cache, 30, 1)[0], Array(7).fill(0));
});

test("only senses clearing their respective thresholds contribute", () => {
  assert.equal(prediction([0.5, 0.7], [0.6, 0.8]), null);
  const p = prediction([0.5, 0.7], [0.5, 0.8]);
  assert.deepEqual(p.labels, [0]);
  assert.equal(p.strongest, 0);
  assert.deepEqual(p.scores, [0.5, 0.7]);
});
