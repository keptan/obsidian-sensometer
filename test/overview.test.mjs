import assert from "node:assert/strict";
import test from "node:test";
import { Text } from "@codemirror/state";
import { lineCues, overviewTicks } from "../src/overview.ts";

test("keeps the highest score on each line, including multiline sentences", () => {
  const doc = Text.of(["One. Two", "more."]);
  const cues = [{ from: 0, to: 4, strongest: 1, score: 0.9 }, { from: 5, to: 14, strongest: 3, score: 0.7 }];
  assert.deepEqual(lineCues(doc, cues).map(cue => cue.sense), [1, 3]);
});

test("fills only gaps between markers, joining neighbors with the same color", () => {
  const view = { contentHeight: 100, lineBlockAt: from => ({ top: from }) };
  const cues = [10, 30, 31, 70].map((from, index) => ({ from, score: [1, 3, 1, 1][index], sense: index < 2 ? 2 : 4 }));
  assert.deepEqual(overviewTicks(view, cues, 100), [
    { top: 10, size: 41, sense: 2 }, { top: 51, size: 21, sense: 4 },
  ]);
  assert.deepEqual(overviewTicks(view, cues.slice(0, 1), 100), [{ top: 10, size: 2, sense: 2 }]);
  assert.deepEqual(overviewTicks(view, [], 100), []);
  assert.deepEqual(overviewTicks(view, cues, 0), []);
});
