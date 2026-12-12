import assert from "node:assert/strict";
import test from "node:test";
import { createKernel } from "../src/dot.js";

for (const width of [768, 3072]) {
  test(`signed dot product at width ${width}`, () => {
    const { buffer, dot } = createKernel(width);
    const weights = new Int8Array(buffer, 0, width);
    const inputs = new Int16Array(buffer, width, width);
    let expected = 0;
    for (let i = 0; i < width; i++) {
      weights[i] = i * 43 - 128;
      inputs[i] = i % 555 - 320;
      expected += weights[i] * inputs[i];
    }
    assert.equal(dot(0, width, width), expected);
  });
}
