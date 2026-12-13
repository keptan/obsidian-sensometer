import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { readFileSync } from "node:fs";
import { runInNewContext } from "node:vm";
import test from "node:test";

const require = createRequire(import.meta.url);
const { EditorState, StateField } = require("@codemirror/state");
const editorInfoField = StateField.define({ create: () => ({ editor }), update: v => v });
const editor = {
  getValue: () => "The bitter taste of salt lingered on my tongue.\n\nI left.",
  offsetToPos: offset => offset,
  setCursor(offset) { this.cursor = offset; },
  scrollIntoView(range) { this.range = range; },
};

class Element {
  events = {};
  clientHeight = 400;
  win = { requestAnimationFrame: () => 1, cancelAnimationFrame() {} };
  createDiv() { return new Element(); }
  createEl() { return new Element(); }
  createSpan() { return new Element(); }
  createSvg(tag, options = {}) {
    const el = new Element();
    const classes = options.cls ?? [];
    el.tokens = Array.isArray(classes) ? classes : [classes];
    for (const token of el.tokens) {
      assert.ok(token && !/\s/.test(token), "Invalid SVG class token: " + token);
    }
    return el;
  }
  setAttribute(name, value) { this[name] = value; }
  setText(value) { this.text = value; }
  getBoundingClientRect() { return { top: 0, height: this.clientHeight }; }
  setPointerCapture() {}
  setCssProps() {}
  isShown() { return true; }
  empty() {}
  toggleClass() {}
  addClass() {}
}
class ItemView {
  constructor(leaf) { this.app = leaf.app; this.contentEl = new Element(); }
  registerDomEvent(el, name, cb) { el.events[name] = cb; }
  registerEvent() {}
}
class MarkdownView {
  file = { basename: "Test" };
  leaf = {};
  editor = editor;
  getMode() { return "source"; }
}
class Plugin {
  registerEditorExtension(ext) { this.extension = ext; }
  registerView(name, factory) { this.factory = factory; }
  register() {}
  addSettingTab() {}
  addCommand() {}
  addRibbonIcon() {}
  loadData() { return {}; }
}

test("map previews, jumps, clears and changes resolution without reclassification", async () => {
  const note = new MarkdownView();
  const module = {};
  const obsidian = {
    editorInfoField, MarkdownView, Plugin, ItemView, PluginSettingTab: class {},
    debounce: () => Object.assign(() => {}, { cancel() {} }),
  };
  runInNewContext(readFileSync(new URL("../main.js", import.meta.url), "utf8"), {
    module, atob, performance, require: name => name === "obsidian" ? obsidian : require(name),
  });
  const plugin = new module.exports();
  plugin.app = { loadLocalStorage() {}, workspace: {
    on() {}, getMostRecentLeaf: () => note.leaf, getActiveViewOfType: () => note,
    getLeavesOfType: () => [note.leaf],
  } };
  await plugin.onload();
  const cm = {
    state: EditorState.create({ doc: editor.getValue(), extensions: [editorInfoField, plugin.extension] }),
    dispatch(spec) { this.state = this.state.update(spec).state; },
  };
  plugin.editors.views.add(cm);
  const pane = plugin.factory({ app: plugin.app });
  await pane.onOpen();
  assert.equal(pane.paths.length, 7);
  assert.deepEqual([...pane.paths[0].tokens], ["sensometer-cue", "sensometer-sight"]);
  await pane.analyze();
  assert.ok(pane.ready);
  assert.ok(pane.rows[0][3] > 0);
  const initial = pane.paths[3].d;
  const cache = pane.cache;
  const move = { clientY: 5, pointerType: "mouse", button: 0, pointerId: 1 };
  const events = pane.plot.events;
  events.pointermove(move);
  const marks = () => cm.state.field(plugin.extension[0]).size;
  assert.ok(marks() > 0);
  events.pointerleave();
  assert.equal(marks(), 0);
  events.pointerdown(move);
  events.pointerup(move);
  assert.equal(editor.range.from, editor.cursor);
  assert.ok(editor.cursor < 10);
  events.pointerleave();
  pane.slider.valueAsNumber = 0;
  pane.slider.events.input();
  assert.equal(pane.smoothing, 30);
  assert.notEqual(pane.paths[3].d, initial);
  assert.equal(pane.cache, cache);
  pane.buttons[3].events.click();
  assert.equal(pane.paths[0].d, "");
  events.pointerdown(move);
  events.pointermove({ ...move, clientY: 390 });
  assert.ok(marks() > 0);
  await pane.onClose();
  assert.equal(marks(), 0);
  assert.equal(plugin.maps.size, 0);
  assert.equal(cm.state.doc.toString(), editor.getValue());
});
