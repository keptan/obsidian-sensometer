import { ItemView, MarkdownView, debounce, type WorkspaceLeaf } from "obsidian";
import { Text } from "@codemirror/state";
import { Decoration, type EditorView } from "@codemirror/view";
import type Sensometer from "./main.ts";
import { SENSES } from "./analysis.ts";
import { classify } from "./classifier.ts";
import type { Predictions } from "./prediction.ts";
import { bands, clamp, density, offsetAt, passages, position, wordAt } from "./map.ts";

export const MAP_VIEW = "sensometer-map";
const logRange = Math.log(1000 / 30);
const percent = (n: number) => (clamp(n) * 100).toFixed(3) + "%";

export class SensoryMap extends ItemView {
  plugin: Sensometer;
  note: MarkdownView | null = null;
  doc = Text.empty;
  spans: ReturnType<typeof passages> = [];
  cache: Predictions = new Map();
  rows: number[][] = [];
  generation = 0;
  frame = 0;
  active = false;
  ready = false;
  smoothing = 200;
  solo: number | null = null;
  pinned: number | null = null;
  hover: number | null = null;
  anchor: number | null = null;
  marked?: EditorView;
  noteTitle!: HTMLElement;
  status!: HTMLElement;
  plot!: HTMLElement;
  svg!: SVGSVGElement;
  paths: SVGPathElement[] = [];
  buttons: HTMLButtonElement[] = [];
  viewport!: HTMLElement;
  cursor!: HTMLElement;
  selection!: HTMLElement;
  slider!: HTMLInputElement;
  readout!: HTMLElement;
  message!: HTMLElement;
  paletteKeys: string[] = [];

  constructor(leaf: WorkspaceLeaf, plugin: Sensometer) {
    super(leaf);
    this.plugin = plugin;
  }

  getViewType() { return MAP_VIEW; }
  getDisplayText() { return "Sensory map"; }
  getIcon() { return "chart-area"; }

  onOpen() {
    const root = this.contentEl;
    root.empty();
    root.addClass("sensometer-map");
    this.noteTitle = root.createDiv({ cls: "sensometer-title" });
    const legend = root.createDiv({ cls: "sensometer-legend" });
    this.buttons = SENSES.map(({ id, label }, i) => {
      const button = legend.createEl("button", { cls: ["clickable-icon", "sensometer-key"], attr: { "aria-pressed": "false" } });
      button.createSpan({ cls: ["sensometer-dot", "sensometer-cue", "sensometer-" + id] });
      button.createSpan({ text: label });
      this.registerDomEvent(button, "pointerenter", event => {
        if (event.pointerType === "mouse") this.isolate(i);
      });
      this.registerDomEvent(button, "pointerleave", () => this.isolate(this.pinned));
      this.registerDomEvent(button, "click", () => {
        this.pinned = this.pinned === i ? null : i;
        this.isolate(this.pinned);
      });
      return button;
    });
    this.plot = root.createDiv({ cls: "sensometer-plot", attr: {
      tabindex: "0", role: "slider", "aria-label": "Passage in note", "aria-orientation": "vertical",
      "aria-valuemin": "1", "aria-valuemax": "1", "aria-valuenow": "1",
    } });
    this.svg = this.plot.createSvg("svg", { attr: { preserveAspectRatio: "none", "aria-hidden": "true" } });
    this.paths = SENSES.map(({ id }) => this.svg.createSvg("path", { cls: ["sensometer-cue", "sensometer-" + id] }));
    this.viewport = this.plot.createDiv({ cls: "sensometer-viewport" });
    this.selection = this.plot.createDiv({ cls: "sensometer-selection" });
    this.cursor = this.plot.createDiv({ cls: "sensometer-cursor" });
    this.message = this.plot.createDiv({ cls: "sensometer-message" });
    this.status = root.createDiv({ cls: "sensometer-status" });
    const control = root.createDiv({ cls: "sensometer-control" });
    control.createSpan({ text: "Detail" });
    this.readout = control.createSpan();
    control.createSpan({ text: "Smooth" });
    this.slider = root.createEl("input", { type: "range", attr: {
      min: "0", max: "1000", step: "1", "aria-label": "Smoothing window in words",
    } });
    this.registerDomEvent(this.slider, "input", () => {
      this.smoothing = Math.round(30 * Math.exp(logRange * this.slider.valueAsNumber / 1000));
      this.draw();
    });
    this.registerDomEvent(this.slider, "change", () => {
      void this.plugin.changeSettings({ smoothing: this.smoothing });
    });
    this.bindPlot();
    this.active = true;
    this.plugin.maps.add(this);
    this.plugin.editors.listeners.add(this.queuePosition);
    this.settingsChanged();
    const workspace = this.app.workspace;
    this.registerEvent(workspace.on("active-leaf-change", this.sync));
    this.registerEvent(workspace.on("file-open", this.sync));
    this.registerEvent(workspace.on("layout-change", this.sync));
    this.registerEvent(workspace.on("editor-change", editor => {
      if (editor === this.note?.editor) {
        this.generation++;
        this.ready = false;
        this.clearHover();
        this.sync();
      }
    }));
    this.sync();
    return Promise.resolve();
  }

  onClose() {
    this.active = false;
    this.generation++;
    this.sync.cancel();
    this.clearHover();
    this.plugin.maps.delete(this);
    this.plugin.editors.listeners.delete(this.queuePosition);
    this.contentEl.win.cancelAnimationFrame(this.frame);
    this.cache.clear();
    this.note = null;
    return Promise.resolve();
  }

  onResize() {
    if (!this.active) return;
    this.sync();
    this.queuePosition();
  }

  settingsChanged() {
    for (const key of this.paletteKeys) this.contentEl.style.removeProperty(key);
    this.contentEl.setCssProps(this.plugin.palette);
    this.paletteKeys = Object.keys(this.plugin.palette);
    this.smoothing = this.plugin.settings.smoothing;
    this.slider.value = String(Math.round(1000 * Math.log(this.smoothing / 30) / logRange));
    this.draw();
  }

  resetModel() {
    this.generation++;
    this.ready = false;
    this.cache.clear();
    this.clearHover();
    this.sync();
  }

  sync = debounce(() => { void this.analyze(); }, 220, true);

  async analyze() {
    if (!this.active) return;
    if (!this.contentEl.isShown()) {
      this.clearHover();
      this.generation++;
      return;
    }
    const workspace = this.app.workspace;
    const recent = workspace.getMostRecentLeaf()?.view;
    const note = workspace.getActiveViewOfType(MarkdownView)
      ?? (recent instanceof MarkdownView ? recent : this.note);
    if (!note?.file || note.getMode() !== "source" || !workspace.getLeavesOfType("markdown").includes(note.leaf)) {
      this.generation++;
      this.clearHover();
      this.note = null;
      this.noteTitle.setText("Sensory map");
      this.cache.clear();
      this.spans = [];
      this.doc = Text.empty;
      this.ready = false;
      this.draw();
      this.showMessage("Open a note in editing view.");
      return;
    }
    const doc = this.plugin.editors.find(note.editor)?.state.doc ?? Text.of(note.editor.getValue().split("\n"));
    this.noteTitle.setText(note.file.basename);
    if (this.ready && this.note === note && this.doc.eq(doc)) {
      this.queuePosition();
      return;
    }
    const generation = ++this.generation;
    this.clearHover();
    this.ready = false;
    this.note = note;
    this.doc = doc;
    this.spans = passages(doc);
    const current = new Set(this.spans.map(span => span.text));
    for (const key of this.cache.keys()) if (!current.has(key)) this.cache.delete(key);
    const runner = this.plugin.runner;
    let last = performance.now();
    this.status.setText("");
    this.showMessage("Analyzing…");
    try {
      for (const text of current) {
        if (this.cache.has(text)) continue;
        const result = runner ? await runner.predict(text) : classify(text);
        if (generation !== this.generation || runner?.closed) return;
        this.cache.set(text, result);
        if (performance.now() - last > (runner ? 400 : 25)) {
          this.message.setText(`Analyzing ${Math.floor(this.cache.size * 100 / current.size)}%…`);
          if (!runner) await new Promise<void>(resolve => this.contentEl.win.setTimeout(resolve, 0));
          if (generation !== this.generation) return;
          last = performance.now();
        }
      }
    } catch {
      if (generation === this.generation) this.showMessage("Could not analyze this note.");
      return;
    }
    this.ready = true;
    this.draw();
    this.queuePosition();
  }

  showMessage(text: string) {
    this.message.setText(text);
    this.message.hidden = !text;
    this.svg.toggleClass("sensometer-hidden", Boolean(text));
    this.viewport.hidden = this.cursor.hidden = Boolean(text);
  }

  draw() {
    const words = this.smoothing + " words";
    this.readout.setText(words);
    this.slider.setAttribute("aria-valuetext", words);
    this.plot.setAttribute("aria-valuemax", String(this.doc.lines));
    this.plot.setAttribute("aria-valuenow", "1");
    if (!this.ready) {
      this.rows = [];
      this.status.setText("");
      this.showMessage(this.note ? "Analyzing…" : "Open a note in editing view.");
      return;
    }
    const steps = Math.min(1024, Math.max(200, Math.round(this.plot.clientHeight)));
    this.rows = density(this.doc, this.spans, this.cache, this.smoothing, steps);
    this.svg.setAttribute("viewBox", "0 0 1000 " + (steps * 2));
    this.paint();
    this.describe();
  }

  isolate(index: number | null) {
    this.solo = index;
    this.buttons.forEach((button, i) => {
      button.setAttribute("aria-pressed", String(i === this.pinned));
      button.toggleClass("sensometer-muted", index !== null && i !== index);
    });
    if (this.ready) this.paint();
  }

  paint() {
    const paths = bands(this.rows, this.solo);
    this.paths.forEach((path, i) => path.setAttribute("d", paths[i]));
    const any = this.rows.some(row => row.some((value, i) => value > 0 && (this.solo === null || i === this.solo)));
    this.showMessage(any ? "" : !this.spans.length ? "No prose to analyze." : "No matching sensory detail detected.");
    this.queuePosition();
  }

  queuePosition = () => {
    if (this.frame || !this.active) return;
    this.frame = this.contentEl.win.requestAnimationFrame(() => {
      this.frame = 0;
      if (!this.ready || !this.note || !this.contentEl.isShown()) return;
      const cm = this.plugin.editors.find(this.note.editor);
      if (!cm || !cm.state.doc.eq(this.doc)) return;
      const y = position(this.doc, cm.state.selection.main.head);
      this.cursor.setCssProps({ "--sensometer-y": percent(y) });
      if (this.hover === null) this.plot.setAttribute("aria-valuenow", String(this.doc.lineAt(cm.state.selection.main.head).number));
      const scroller = cm.scrollDOM;
      const top = scroller.getBoundingClientRect().top - cm.documentTop;
      const start = position(this.doc, cm.lineBlockAtHeight(Math.max(0, top)).from);
      const end = position(this.doc, cm.lineBlockAtHeight(Math.max(0, top + scroller.clientHeight)).to);
      this.viewport.setCssProps({ "--sensometer-y": percent(start), "--sensometer-span": percent(end - start) });
    });
  };

  describe() {
    if (this.hover === null) {
      this.status.setText(this.spans.length ? "Hover to preview · Click to jump · Drag to inspect" : "");
      return;
    }
    const line = this.doc.lineAt(offsetAt(this.doc, this.hover)).number;
    this.plot.setAttribute("aria-valuenow", String(line));
    const row = this.rows[Math.round(this.hover * (this.rows.length - 1))];
    const names = SENSES.filter((_, i) => row?.[i] > 0.01 && (this.solo === null || this.solo === i));
    this.status.setText("Line " + line + (names.length ? " · " + names.map(s => s.label).join(", ") : ""));
  }

  clearHover() {
    this.hover = this.anchor = null;
    this.selection.hidden = true;
    if (this.marked) this.plugin.editors.show(this.marked, this.doc, Decoration.none);
    this.marked = undefined;
    this.describe();
    this.queuePosition();
  }

  inspect(y: number) {
    if (!this.ready || !this.note) return;
    this.hover = y;
    this.describe();
    const from = offsetAt(this.doc, Math.min(y, this.anchor ?? y));
    const to = offsetAt(this.doc, Math.max(y, this.anchor ?? y));
    const center = wordAt(this.spans, from);
    const range = this.spans.filter(s => this.anchor !== null && from !== to
      ? s.to > from && s.from <= to
      : s.end > center - this.smoothing / 2 && s.start < center + this.smoothing / 2);
    this.selection.hidden = false;
    const start = position(this.doc, range[0]?.from ?? from);
    const end = position(this.doc, range.at(-1)?.to ?? to);
    this.selection.setCssProps({ "--sensometer-y": percent(start), "--sensometer-span": percent(end - start) });
    const cm = this.plugin.editors.find(this.note.editor);
    if (!cm) return;
    const style = Object.entries(this.plugin.palette).map(([key, value]) => key + ":" + value).join(";");
    const marks = range.flatMap(s => {
      const result = this.cache.get(s.text);
      if (!result || (this.solo !== null && !result.labels.includes(this.solo))) return [];
      const sense = SENSES[this.solo ?? result.strongest];
      return [Decoration.mark({
        class: "sensometer-cue sensometer-" + sense.id,
        attributes: { title: sense.label, style },
      }).range(s.from, s.to)];
    });
    this.marked = cm;
    this.plugin.editors.show(cm, this.doc, Decoration.set(marks));
  }

  jump(y: number) {
    if (!this.note || !this.ready) return;
    const editor = this.note.editor;
    if (this.note.getMode() !== "source" || editor.getValue() !== this.doc.toString()) return;
    const pos = editor.offsetToPos(offsetAt(this.doc, y));
    editor.setCursor(pos);
    editor.scrollIntoView({ from: pos, to: pos }, true);
  }

  bindPlot() {
    const at = (event: PointerEvent) => {
      const rect = this.plot.getBoundingClientRect();
      return clamp((event.clientY - rect.top) / rect.height);
    };
    this.selection.hidden = true;
    this.registerDomEvent(this.plot, "pointerdown", event => {
      if (!this.ready || event.button !== 0) return;
      this.plot.setPointerCapture(event.pointerId);
      this.anchor = at(event);
      this.inspect(this.anchor);
    });
    this.registerDomEvent(this.plot, "pointermove", event => this.inspect(at(event)));
    this.registerDomEvent(this.plot, "pointerup", event => {
      if (this.anchor === null) return;
      const y = at(event);
      if (Math.abs(y - this.anchor) * this.plot.clientHeight < 4) this.jump(y);
      else this.inspect(y);
      this.anchor = null;
      if (event.pointerType !== "mouse") this.clearHover();
    });
    this.registerDomEvent(this.plot, "pointerleave", () => { if (this.anchor === null) this.clearHover(); });
    this.registerDomEvent(this.plot, "pointercancel", () => this.clearHover());
    this.registerDomEvent(this.plot, "blur", () => this.clearHover());
    this.registerDomEvent(this.plot, "keydown", event => {
      if (event.key === "Escape") { this.clearHover(); return; }
      if (!this.ready || !this.note) return;
      const y = this.hover ?? position(this.doc, this.note.editor.posToOffset(this.note.editor.getCursor()));
      if (event.key === "Enter") this.jump(y);
      else if (event.key === "Home") this.inspect(0);
      else if (event.key === "End") this.inspect(1);
      else if (event.key === "ArrowDown" || event.key === "ArrowUp") {
        this.inspect(clamp(y + (event.key === "ArrowDown" ? 1 : -1) / this.doc.lines));
      } else return;
      event.preventDefault();
    });
  }
}
