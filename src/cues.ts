import { watchVisibility } from "./visibility.ts";
import { editorInfoField } from "obsidian";
import { StateEffect, type Text } from "@codemirror/state";
import { Decoration, EditorView, ViewPlugin, type ViewUpdate } from "@codemirror/view";
import type Sensometer from "./main.ts";
import { SENSES } from "./analysis.ts";
import { bands, clamp, density, offsetAt, position } from "./map.ts";
import type { Predictions } from "./prediction.ts";
import type { Results } from "./results.ts";

const changed = StateEffect.define<boolean>();
let gradientId = 0;

export function sentenceMarks(spans: Results["spans"], cache: Predictions, palette: Record<string, string>, solo: number | null) {
  const style = Object.entries(palette).map(([key, value]) => key + ":" + value).join(";");
  return Decoration.set(spans.flatMap(s => {
    const result = cache.get(s.text);
    if (!result || (solo !== null && !result.labels.includes(solo))) return [];
    const sense = SENSES[solo ?? result.strongest];
    return [Decoration.mark({
      class: "sensometer-cue sensometer-" + sense.id,
      attributes: { title: sense.label, style },
    }).range(s.from, s.to)];
  }));
}

function drawStack(el: HTMLElement, rows: number[][]) {
  const svg = el.createSvg("svg", { attr: { viewBox: "0 0 1000 " + (2 * (rows.length - 1)), preserveAspectRatio: "none" } });
  bands(rows, null).forEach((d, i) => {
    svg.createSvg("path", { cls: ["sensometer-cue", "sensometer-" + SENSES[i].id], attr: { d, fill: "currentColor" } });
  });
}

function drawBlend(el: HTMLElement, rows: number[][]) {
  const svg = el.createSvg("svg", { cls: "sensometer-blend" });
  const defs = svg.createSvg("defs");
  // Add colors in proportion to local mass. Lift sparse passages slightly.
  const totals = rows.map(row => Math.sqrt(row.reduce((sum, value) => sum + value, 0)));
  SENSES.forEach(({ id }, i) => {
    const name = "sensometer-gradient-" + ++gradientId;
    const gradient = defs.createSvg("linearGradient", { cls: ["sensometer-cue", "sensometer-" + id],
      attr: { id: name, x1: 0, x2: 0, y1: 0, y2: 1 } });
    rows.forEach((row, j) => {
      gradient.createSvg("stop", { attr: {
        offset: j / (rows.length - 1), "stop-color": "currentColor", "stop-opacity": totals[j] ? row[i] / totals[j] : 0,
      } });
    });
    svg.createSvg("rect", { attr: { width: "100%", height: "100%", fill: "url(#" + name + ")" } });
  });
}

function drawMarkers(el: HTMLElement, result: Results) {
  const svg = el.createSvg("svg", { attr: { viewBox: "0 0 10 1000", preserveAspectRatio: "none" } });
  const paths = SENSES.map(() => "");
  for (const span of result.spans) {
    const label = result.cache.get(span.text);
    if (!label) continue;
    const start = Math.floor(position(result.doc, span.from) * 1000);
    const end = Math.ceil(position(result.doc, span.to) * 1000);
    paths[label.strongest] += "M0 " + start + "h10v" + Math.max(3, end - start) + "h-10Z";
  }
  paths.forEach((d, i) => {
    if (d) svg.createSvg("path", { cls: ["sensometer-cue", "sensometer-" + SENSES[i].id], attr: { d, fill: "currentColor" } });
  });
}

export class Cues {
  plugin: Sensometer;
  instances = new Set<EditorCues>();

  constructor(plugin: Sensometer) { this.plugin = plugin; }

  refresh() {
    for (const instance of this.instances) instance.refresh();
  }

  smooth(words: number) {
    for (const instance of this.instances) instance.paint(words);
  }

  extension() {
    return [ViewPlugin.define(view => new EditorCues(view, this), {
      decorations: instance => instance.decorations,
      eventHandlers: { scroll() { this.measure(); } },
    })];
  }
}

class EditorCues {
  view: EditorView;
  owner: Cues;
  decorations = Decoration.none;
  result?: Results;
  strip?: HTMLElement;
  corner?: HTMLElement;
  viewport?: HTMLElement;
  timer?: number;
  generation = 0;
  alive = true;
  visible = false;
  stopWatching?: () => void;

  constructor(view: EditorView, owner: Cues) {
    this.view = view;
    this.owner = owner;
    owner.instances.add(this);
    this.watch();
  }

  update(update: ViewUpdate) {
    if (!this.visible && this.decorations === Decoration.none) return;
    if (update.docChanged) {
      this.decorations = Decoration.none;
      this.removeMaps();
      this.schedule(250);
    } else if (update.transactions.some(tr => tr.effects.some(e => e.is(changed)))) {
      const plugin = this.owner.plugin;
      this.decorations = plugin.settings.textOn && this.result
        ? sentenceMarks(this.result.spans, this.result.cache, plugin.palette, null)
        : Decoration.none;
    }
    if (update.geometryChanged || update.viewportChanged) this.measure();
  }

  watch() {
    const plugin = this.owner.plugin;
    const { textOn, mapOn } = plugin.settings;
    if (!textOn && !mapOn) {
      this.stopWatching?.();
      this.stopWatching = undefined;
      this.visible = false;
      plugin.setVisible(this, false);
    } else {
      this.stopWatching ??= watchVisibility(this.view.dom, visible => {
        this.visible = visible;
        plugin.setVisible(this, visible);
        this.refresh();
      });
    }
  }

  refresh() {
    this.watch();
    this.removeMaps();
    this.schedule(0);
    if (this.decorations !== Decoration.none) this.view.dispatch({ effects: changed.of(true) });
  }

  schedule(delay: number) {
    const generation = ++this.generation;
    this.result = undefined;
    const win = this.view.dom.win;
    win.clearTimeout(this.timer);
    const { textOn, mapOn } = this.owner.plugin.settings;
    if (!this.visible || (!textOn && !mapOn)) return;
    this.timer = win.setTimeout(() => { void this.analyze(generation); }, delay);
  }

  async analyze(generation: number) {
    const { view } = this;
    const editor = view.state.field(editorInfoField, false)?.editor;
    if (!editor) return;
    const plugin = this.owner.plugin;
    const cancelled = () => generation !== this.generation || !this.visible || !this.alive;
    if (cancelled()) return;
    const runner = plugin.predictor();
    const result = plugin.analysis.get(editor, view.state.doc);
    try {
      await result.fill(runner, cancelled);
    } catch {
      if (!cancelled()) plugin.runner?.failed();
      return;
    }
    if (cancelled()) return;
    this.result = result;
    if (plugin.settings.textOn) view.dispatch({ effects: changed.of(true) });
    this.paint(plugin.settings.smoothing);
  }

  paint(words: number) {
    const result = this.result;
    const { settings, palette } = this.owner.plugin;
    if (!settings.mapOn || !result) return;
    const rows = settings.placement !== "scrollbar" || settings.strip === "map"
      ? density(result.doc, result.spans, result.cache, words, 400) : [];
    if (settings.placement !== "corner") {
      this.strip ??= this.view.dom.createDiv({ cls: "sensometer-strip", attr: { "aria-hidden": "true" } });
      this.strip.setCssProps(palette);
      this.strip.empty();
      if (settings.strip === "blend") drawBlend(this.strip, density(result.doc, result.spans, result.cache, words, 100));
      else if (settings.strip === "markers") drawMarkers(this.strip, result);
      else drawStack(this.strip, rows);
    }
    if (settings.placement !== "scrollbar") {
      this.corner ??= this.makeCorner(result.doc);
      this.corner.setCssProps(palette);
      this.corner.empty();
      drawStack(this.corner, rows);
      this.viewport = this.corner.createDiv({ cls: "sensometer-window" });
    }
    this.measure();
  }

  makeCorner(doc: Text) {
    const el = this.view.dom.createDiv({ cls: "sensometer-corner", attr: {
      role: "slider", tabindex: 0, "aria-label": "Scroll through sensory map", "aria-orientation": "vertical",
      "aria-valuemin": "1", "aria-valuemax": String(doc.lines), "aria-valuenow": "1",
    } });
    const scroll = (offset: number) => {
      if (!this.alive || !this.view.state.doc.eq(doc)) return;
      this.view.dispatch({ effects: EditorView.scrollIntoView(offset, { y: "center" }) });
    };
    const navigate = (event: PointerEvent) => {
      const box = el.getBoundingClientRect();
      scroll(offsetAt(doc, (event.clientY - box.top) / box.height));
    };
    el.onpointerdown = event => {
      if (event.button !== 0) return;
      event.preventDefault();
      el.setPointerCapture(event.pointerId);
      navigate(event);
    };
    el.onpointermove = event => {
      if (el.hasPointerCapture(event.pointerId)) navigate(event);
    };
    el.onkeydown = event => {
      const line = Number(el.getAttribute("aria-valuenow"));
      if (event.key === "Home") scroll(0);
      else if (event.key === "End") scroll(doc.length);
      else if (event.key === "ArrowUp") scroll(doc.line(Math.max(1, line - 1)).from);
      else if (event.key === "ArrowDown") scroll(doc.line(Math.min(doc.lines, line + 1)).from);
      else return;
      event.preventDefault();
    };
    return el;
  }

  measure() {
    if (!this.strip && !this.corner) return;
    const view = this.view;
    view.requestMeasure({
      key: this,
      read: () => {
        const scroller = view.scrollDOM;
        const top = scroller.getBoundingClientRect().top - view.documentTop;
        const start = view.lineBlockAtHeight(Math.max(0, top)).from;
        const end = view.lineBlockAtHeight(Math.max(0, top + scroller.clientHeight)).to;
        const doc = view.state.doc;
        const y = position(doc, start);
        return {
          top: scroller.offsetTop, height: scroller.clientHeight, width: scroller.offsetWidth - scroller.clientWidth,
          y, span: clamp((end === doc.length ? 1 : position(doc, end)) - y), line: doc.lineAt((start + end) >>> 1).number,
        };
      },
      write: ({ top, height, width, y, span, line }) => {
        this.strip?.setCssProps({ "--sensometer-top": top + "px", "--sensometer-height": height + "px",
          "--sensometer-width": Math.max(6, Math.min(width || 8, 14)) + "px" });
        this.corner?.setCssProps({ "--sensometer-top": top + 8 + "px", "--sensometer-right": Math.max(width, 8) + 6 + "px" });
        this.corner?.setAttribute("aria-valuenow", String(line));
        this.viewport?.setCssProps({ "--sensometer-y": y * 100 + "%", "--sensometer-span": span * 100 + "%" });
      },
    });
  }

  removeMaps() {
    this.strip?.remove();
    this.corner?.remove();
    this.strip = this.corner = this.viewport = undefined;
  }

  destroy() {
    this.alive = false;
    this.stopWatching?.();
    this.owner.plugin.setVisible(this, false);
    this.owner.instances.delete(this);
    this.view.dom.win.clearTimeout(this.timer);
    this.removeMaps();
  }
}
