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

class IntersectionObserver {
  constructor(callback) { this.callback = callback; }
  observe(el) {
    this.el = el;
    el.show = value => this.callback([{ isIntersecting: value, intersectionRatio: Number(value) }]);
    queueMicrotask(() => el.show(el.shown));
  }
  disconnect() { this.el.show = () => {}; }
}

class Element {
  shown = true;
  ownerDocument = new EventTarget();
  events = {};
  clientHeight = 400;
  win = { setTimeout, clearTimeout, requestAnimationFrame: () => 1, cancelAnimationFrame() {} };
  remove() { this.removed = true; }
  createDiv() { return new Element(); }
  createEl() { return new Element(); }
  createSpan() { return new Element(); }
  createSvg(tag, options = {}) {
    const el = new Element();
    this.lastTag = tag;
    this.lastChild = el;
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
  addSettingTab(tab) { this.tab = tab; }
  addCommand() {}
  addRibbonIcon(icon, label, click) { return Object.assign(new Element(), { click }); }
  async saveData() {}
  loadData() { return {}; }
}

async function setup(model = null) {
  const note = new MarkdownView();
  const module = {};
  const obsidian = {
    editorInfoField, MarkdownView, Plugin, ItemView, PluginSettingTab: class {},
    debounce: () => Object.assign(() => {}, { cancel() {} }),
  };
  runInNewContext(readFileSync(new URL("../main.js", import.meta.url), "utf8"), {
    module, atob, performance, IntersectionObserver, window: { setTimeout, clearTimeout }, require: name => name === "obsidian" ? obsidian : require(name),
  });
  const plugin = new module.exports();
  plugin.app = { loadLocalStorage() { return model; }, workspace: {
    on() {}, getMostRecentLeaf: () => note.leaf, getActiveViewOfType: () => note,
    getLeavesOfType: () => [note.leaf],
  } };
  await plugin.onload();
  const cm = {
    state: EditorState.create({ doc: editor.getValue(), extensions: [editorInfoField, plugin.extension] }),
    dispatch(spec) { this.state = this.state.update(spec).state; },
  };
  plugin.editors.views.add(cm);
  return { plugin, cm };
}

test("map previews, jumps, clears and changes resolution without reclassification", async () => {
  const { plugin, cm } = await setup();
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

test("ribbon controls work without the sidebar and corner navigation preserves selection", async () => {
  const { plugin, cm } = await setup();
  cm.dom = new Element();
  cm.requestMeasure = () => {};
  const cues = plugin.extension.at(-1).create(cm);
  cm.dispatch = function (spec) {
    const transaction = this.state.update(spec);
    this.state = transaction.state;
    this.lastEffects = transaction.effects;
    cues.update({ transactions: [transaction] });
  };
  const settle = () => new Promise(resolve => setTimeout(resolve, 12));
  assert.equal(plugin.textRibbon, undefined);
  assert.equal(plugin.mapRibbon, undefined);
  await plugin.tab.setControlValue("textButton", true);
  await plugin.tab.setControlValue("mapButton", true);
  assert.equal(plugin.textRibbon["aria-pressed"], "false");
  await plugin.textRibbon.click();
  await plugin.mapRibbon.click();
  await plugin.tab.setControlValue("placement", "both");
  await settle();
  assert.ok(cues.decorations.size > 0);
  assert.ok(cues.corner && cues.strip);
  assert.equal(cues.strip.lastChild.lastTag, "path");
  const cache = cues.result.cache;
  const cursor = cm.state.selection.main.head;
  cues.corner.onpointerdown({ button: 0, clientY: 399, pointerId: 2, preventDefault() {} });
  assert.equal(cm.state.selection.main.head, cursor);
  assert.ok(cm.lastEffects[0].value.range.head > cursor);
  await plugin.tab.setControlValue("strip", "blend");
  await settle();
  assert.equal(cues.strip.lastChild.lastTag, "rect");
  assert.equal(cues.result.cache, cache);
  await plugin.tab.setControlValue("strip", "markers");
  await plugin.tab.setControlValue("placement", "scrollbar");
  await settle();
  assert.equal(cues.strip.lastChild.lastTag, "path");
  assert.equal(cues.corner, undefined);
  await plugin.tab.setControlValue("placement", "corner");
  await plugin.tab.setControlValue("textButton", false);
  await settle();
  assert.equal(cues.decorations.size, 0);
  assert.equal(cues.strip, undefined);
  assert.ok(cues.corner);
  await plugin.mapRibbon.click();
  assert.equal(cues.corner, undefined);
  cues.destroy();
  assert.equal(plugin.cues.instances.size, 0);
});

test("invisible editors skip analysis and resume with the latest text", async () => {
  const { plugin, cm } = await setup();
  cm.dom = new Element();
  cm.dom.shown = false;
  const cues = plugin.extension.at(-1).create(cm);
  const settle = () => new Promise(resolve => setTimeout(resolve, 15));
  await plugin.tab.setControlValue("textButton", true);
  await plugin.textRibbon.click();
  await settle();
  assert.equal(plugin.analysis.entries.has(editor), false);
  cm.dom.show(true);
  await settle();
  assert.ok(cues.result);
  cm.dom.ownerDocument.hidden = true;
  cm.dom.ownerDocument.dispatchEvent(new Event("visibilitychange"));
  const previous = plugin.analysis.entries.get(editor);
  cm.state = cm.state.update({ changes: { from: 0, insert: "I heard a scream. " } }).state;
  cues.update({ docChanged: true });
  await settle();
  assert.equal(plugin.analysis.entries.get(editor), previous);
  assert.equal(cues.result, undefined);
  cm.dom.ownerDocument.hidden = false;
  cm.dom.ownerDocument.dispatchEvent(new Event("visibilitychange"));
  await settle();
  assert.equal(cues.result.doc, cm.state.doc);
  cues.destroy();
});

test("sidebar hides during inference and stops before starting another sentence", async () => {
  const { plugin } = await setup("bge");
  assert.equal(plugin.model, "bge");
  assert.equal(plugin.runner, null);
  assert.equal(plugin.loading, null);
  const pane = plugin.factory({ app: plugin.app });
  pane.contentEl.shown = false;
  await pane.onOpen();
  await pane.analyze();
  assert.equal(plugin.analysis.entries.has(editor), false);
  assert.equal(plugin.editors.listeners.size, 0);
  let calls = 0;
  const scores = [0,0,0,1,0,0,0];
  plugin.runner = { predict() {
    calls++;
    if (calls === 1) pane.contentEl.show(false);
    return Promise.resolve(scores);
  } };
  pane.contentEl.show(true);
  await pane.analyze();
  assert.equal(calls, 1);
  assert.equal(pane.ready, false);
  assert.equal(plugin.editors.listeners.size, 0);
  pane.contentEl.show(true);
  await pane.analyze();
  assert.equal(calls, 2);
  assert.ok(pane.ready);
  plugin.runner = null;
  await pane.onClose();
});
