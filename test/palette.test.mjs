import assert from "node:assert/strict";
import test from "node:test";
import { readPalette } from "../src/palette.ts";

function rule(selectorText, properties) {
  const names = Object.keys(properties);
  return {
    selectorText,
    style: { length: names.length, item: (i) => names[i], getPropertyValue: (name) => properties[name] },
  };
}

test("reads independent scheme palettes and resolves literal theme color aliases", () => {
  const rules = [
    rule("body", { "--color-blue": "#557799", "--color-green": "var(--green, #27834b)" }),
    rule(".theme-dark, .theme-light", { "--color-purple": "rgb(var(--purple-rgb))", "--purple-rgb": "127, 72, 230" }),
    rule("body.theme-light", { "--color-blue": "#112244" }),
    rule(".theme-dark", { "--green": "#45ab67", "--color-pink": "var(--missing)" }),
    rule(".theme-dark .callout", { "--color-blue": "#ffffff" }),
  ];
  assert.deepEqual(readPalette(rules, () => true), {
    "--sensometer-sight-light": "#112244",
    "--sensometer-sound-light": "rgb(127, 72, 230)",
    "--sensometer-smell-light": "#27834b",
    "--sensometer-sight-dark": "#557799",
    "--sensometer-sound-dark": "rgb(127, 72, 230)",
    "--sensometer-smell-dark": "#45ab67",
  });
});

test("omits unresolved cycles and non-color values outside the allowlist", () => {
  const rules = [rule(".theme-dark", {
    "--color-blue": "var(--a)",
    "--a": "var(--color-blue)",
    "--color-green": "rgb(url(example))",
    "--color-yellow": "#abcde",
    "--color-orange": "#ff00ff; background: url(example)",
  })];
  assert.deepEqual(readPalette(rules, (value) => value !== "#abcde"), {});
});
