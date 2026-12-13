import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { runInNewContext } from "node:vm";
import test from "node:test";

const require = createRequire(import.meta.url);
const { Text } = require("@codemirror/state");
const bundle = readFileSync(new URL("../main.js", import.meta.url), "utf8");
const day = 86_400_000;

// Only the backing store and vault settings survive a simulated restart.
function start(rows, salt = "a".repeat(36), source = bundle, fail = false) {
  class Stub {}
  const obsidian = { Plugin: Stub, PluginSettingTab: Stub, ItemView: Stub };
  const indexedDB = {
    open(name) {
      assert.equal(name, "sensometer-sentences");
      const open = { result: {
        close() {},
        transaction() {
          if (fail) throw new Error("Storage disabled");
          const tx = { objectStore: () => ({
            get(key) {
              const req = { result: structuredClone(rows.get(key)) };
              queueMicrotask(() => req.onsuccess());
              return req;
            },
            put(value, key) { rows.set(key, structuredClone(value)); },
            delete(key) { rows.delete(key); },
            index: () => ({ openCursor(limit) {
              const req = {};
              const expired = [...rows].filter(([, row]) => row.used <= limit);
              const next = () => {
                const item = expired.shift();
                req.result = item ? { delete: () => rows.delete(item[0]), continue: next } : null;
                req.onsuccess();
              };
              queueMicrotask(next);
              return req;
            } }),
          }) };
          setImmediate(() => tx.oncomplete());
          return tx;
        },
      } };
      queueMicrotask(() => open.onsuccess());
      return open;
    },
  };
  const module = {};
  runInNewContext(source, {
    module, indexedDB, TextEncoder, atob, performance, crypto: globalThis.crypto, window: { setTimeout },
    IDBKeyRange: { upperBound: n => n },
    require: name => name === "obsidian" ? obsidian : require(name),
  });
  const plugin = new module.exports();
  plugin.sentences.init({ loadLocalStorage: () => salt });
  return plugin;
}

const sentence = "The bitter taste of salt lingered on my tongue.";
const low = Array(7).fill(0.001);
const high = [...low];
high[3] = 0.998;
function counter() {
  return {
    calls: 0,
    async predict(text) {
      this.calls++;
      return text === sentence ? high : low;
    },
  };
}

async function analyze(plugin, lines, runner, editor = {}) {
  const result = plugin.analysis.get(editor, Text.of(lines));
  await result.fill(runner, () => false);
  return result;
}

test("long notes reuse scores across restarts, edits and notes without persisting text", async () => {
  const rows = new Map();
  const runner = counter();
  const lines = [sentence, ...Array.from({ length: 260 }, (_, i) => "This is sentence " + i + ".")];
  const first = start(rows);
  await analyze(first, lines, runner);
  assert.equal(runner.calls, lines.length);
  assert.equal(rows.size, lines.length);
  for (const [key, row] of rows) {
    assert.match(key, /^[0-9a-f]{64}$/);
    assert.deepEqual(Object.keys(row).sort(), ["scores", "used"]);
    assert.equal(row.scores.length, 7);
    assert.equal(typeof row.used, "number");
  }
  first.sentences.close();
  const next = start(rows);
  runner.calls = 0;
  const result = await analyze(next, lines, runner);
  assert.equal(runner.calls, 0);
  assert.equal(result.cache.get(sentence).strongest, 3);
  assert.equal(result.cache.get(lines[1]), null);
  await analyze(next, [sentence, sentence, "A new sentence."], runner);
  assert.equal(runner.calls, 1);
  lines[100] = "Just one edit.";
  await analyze(next, lines, runner);
  assert.equal(runner.calls, 2);
});

test("vault, model, and fingerprint boundaries prevent false hits", async () => {
  const rows = new Map();
  const runner = counter();
  const plugin = start(rows);
  await analyze(plugin, [sentence], null);
  await analyze(plugin, [sentence], runner);
  assert.equal(rows.size, 2);
  assert.equal(runner.calls, 1);
  await analyze(start(rows, "b".repeat(36)), [sentence], runner);
  assert.equal(runner.calls, 2);
  const updated = bundle.replace(/contextual: "[0-9a-f]{64}"/, 'contextual: "next-version"');
  assert.notEqual(updated === bundle, true);
  await analyze(start(rows, undefined, updated), [sentence], runner);
  assert.equal(runner.calls, 3);
});

test("expire stale entries, refresh hits, tolerate corrupt data and unavailable storage", async () => {
  const rows = new Map();
  const runner = counter();
  await analyze(start(rows), [sentence], runner);
  const [key] = rows.keys();
  rows.get(key).used -= 29 * day;
  rows.set("unused", { scores: low, used: Date.now() - 31 * day });
  await analyze(start(rows), [sentence], runner);
  assert.equal(rows.size, 1);
  assert.ok(rows.get(key).used > Date.now() - day);
  assert.equal(runner.calls, 1);
  rows.get(key).used -= 31 * day;
  await analyze(start(rows), [sentence], runner);
  assert.equal(runner.calls, 2);
  rows.get(key).scores = [NaN];
  await analyze(start(rows), [sentence], runner);
  assert.equal(runner.calls, 3);
  const result = await analyze(start(rows, undefined, bundle, true), [sentence], runner);
  assert.equal(runner.calls, 4);
  assert.equal(result.cache.get(sentence).strongest, 3);
});
