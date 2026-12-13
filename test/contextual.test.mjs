import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import test from "node:test";
import { runInNewContext } from "node:vm";

const file = process.env.SENSOMETER_BGE;
const require = createRequire(import.meta.url);

// Exercise the built plugin including its embedded worker, without network access.
test("explicit download, offline reuse and checksum failure", { skip: !file }, async () => {
  let cached, downloads = 0;
  const indexedDB = {
    open() {
      const open = { result: {
        close() {},
        transaction() {
          const tx = { objectStore: () => ({
            get: () => ({ result: cached }),
            put(value) { cached = value; return {}; },
          }) };
          queueMicrotask(() => tx.oncomplete());
          return tx;
        },
      } };
      queueMicrotask(() => open.onsuccess());
      return open;
    },
  };
  let script;
  class Worker {
    constructor() {
      this.self = { postMessage: data => this.onmessage({ data }) };
      runInNewContext(script, { self: this.self, atob, TextDecoder });
    }
    postMessage(data) { this.self.onmessage({ data }); }
    terminate() {}
  }
  class Stub { hide() {} }
  const obsidian = {
    ItemView: Stub, Plugin: Stub, PluginSettingTab: Stub, Notice: Stub, Modal: Stub,
    async requestUrl({ url }) {
      assert.match(url, /^https:\/\/huggingface\.co\//);
      downloads++;
      return { arrayBuffer: downloads === 1 ? readFileSync(file).buffer : new ArrayBuffer(8) };
    },
  };
  const module = {};
  runInNewContext(readFileSync(new URL("../main.js", import.meta.url), "utf8"), {
    module, ArrayBuffer, crypto: globalThis.crypto, indexedDB, Worker, atob, TextDecoder,
    URL: { createObjectURL: () => "blob:test", revokeObjectURL() {} },
    Blob: class { constructor(parts) { script = parts[0]; } },
    require: name => name === "obsidian" ? obsidian : require(name),
  });
  const plugin = new module.exports();
  plugin.app = { saveLocalStorage() {} };
  plugin.updateEditors = () => {};
  await plugin.chooseModel("bge", false);
  assert.equal(downloads, 0);
  await plugin.chooseModel("bge", true);
  assert.equal(plugin.model, "bge");
  const result = await plugin.runner.predict("The bitter taste of salt lingered on my tongue.");
  assert.equal(result.strongest, 3);
  assert.equal(result.scores.length, 7);
  assert.ok(result.labels.includes(3));
  await plugin.chooseModel("compact", false);
  await plugin.chooseModel("bge", false);
  assert.equal(plugin.model, "bge");
  assert.equal(downloads, 1);
  await plugin.chooseModel("compact", false);
  cached = undefined;
  await plugin.chooseModel("bge", true);
  assert.equal(plugin.model, "compact");
  assert.equal(downloads, 2);
  assert.equal(cached, undefined);
});
