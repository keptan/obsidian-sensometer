import type { App, DropdownComponent, SettingDefinitionItem } from "obsidian";
import type { Extension } from "@codemirror/state";
import type { ViewUpdate } from "@codemirror/view";
import type { Predictions, Summary } from "./classifier.ts";
import { MarkdownView, Modal, Notice, Plugin as ObsidianPlugin, PluginSettingTab, debounce, normalizePath } from "obsidian";
import { Facet, StateEffect } from "@codemirror/state";
import { Decoration, EditorView, ViewPlugin } from "@codemirror/view";
import { SENSES, sentenceSpans } from "./analysis.ts";
import { analyze, summarize } from "./classifier.ts";
import { readPalette } from "./palette.ts";
import { lineCues, overviewTicks } from "./overview.ts";

import { Runner } from "./runner.ts";

const predictionsUpdated = StateEffect.define<boolean>();
const modelKey = "sensometer-local-model";
const DEFAULTS = { enabled: true, text: true, overview: true, palette: "" };
type Settings = typeof DEFAULTS;
type EditorOptions = Settings & { runner?: Runner | null };
type Palette = Record<string, string>;
const editorOptions = Facet.define<EditorOptions, EditorOptions>({ combine: (values) => values[0] ?? DEFAULTS });

function visibleDecorations(view: EditorView, result: Summary, options: EditorOptions) {
  if (!options.text) return Decoration.none;
  const ranges = [];
  const cues = result.sentences;
  for (const visible of view.visibleRanges) {
    let low = 0;
    let high = cues.length;
    while (low < high) {
      const middle = Math.floor((low + high) / 2);
      if (cues[middle].to <= visible.from) low = middle + 1;
      else high = middle;
    }
    for (let i = low; i < cues.length && cues[i].from < visible.to; i++) {
      const cue = cues[i];
      const sense = SENSES[cue.strongest];
      const mark = Decoration.mark({
        class: `sensometer-cue sensometer-${sense.id}`,
        attributes: { title: sense.label },
      });
      ranges.push(mark.range(Math.max(cue.from, visible.from), Math.min(cue.to, visible.to)));
    }
  }
  return Decoration.set(ranges, true);
}

class SensoryBreakdown extends Modal {
  result: Summary;
  palette: Palette;

  constructor(app: App, result: Summary, palette: Palette) {
    super(app);
    this.result = result;
    this.palette = palette;
  }

  onOpen() {
    this.setTitle("Sensory breakdown");
    const { contentEl, result } = this;
    contentEl.createEl("p", {
      text: `${result.sentences.length} of ${result.sentenceCount} sentences have sensory cues.`,
    });
    const list = contentEl.createEl("ul", { cls: "sensometer-breakdown" });
    list.setCssProps(this.palette);
    SENSES.forEach(({ id, label }, index) => {
      const item = list.createEl("li", { cls: `sensometer-${id}` });
      item.createSpan({ text: label, cls: "sensometer-cue" });
      item.createSpan({ text: String(result.counts[index]), cls: "sensometer-count" });
    });
    contentEl.createEl("p", {
      cls: "setting-item-description",
      text: "Each colored sentence counts once, under its displayed sense.",
    });
  }
}

class SensometerSettings extends PluginSettingTab {
  sensometer: Sensometer;

  constructor(app: App, plugin: Sensometer) {
    super(app, plugin);
    this.sensometer = plugin;
  }

  setControlValue(key: string, value: unknown) {
    if ((key === "text" || key === "overview") && typeof value === "boolean") {
      return this.sensometer.changeSettings({ [key]: value });
    }
  }

  getSettingDefinitions(): SettingDefinitionItem[] {
    const plugin = this.sensometer;
    return [
      {
        name: "Sentence model",
        desc: "Compact is included. Contextual uses BGE-base with the v20 LoRA adapter and downloads 110 MB from Hugging Face on first use. Notes stay on your device.",
        render: (setting) => {
          setting.addDropdown((menu) => {
            menu.addOption("compact", "Compact (included)");
            menu.addOption("bge", "Contextual (download)");
            menu.setValue(plugin.model);
            menu.onChange((choice) => {
              if (choice === "compact" || choice === "bge") return plugin.chooseModel(choice, true);
            });
            plugin.modelMenu = menu;
          });
          return () => { plugin.modelMenu = null; };
        },
      },
      {
        name: "Color sentence text",
        control: { type: "toggle", key: "text" },
      },
      {
        name: "Scrollbar markers",
        desc: "Fill the space between marked lines with the nearest sense color.",
        control: { type: "toggle", key: "overview" },
      },
      {
        name: "Color palette",
        desc: "Use your current theme or borrow colors from another installed theme. Missing colors follow your current theme.",
        render: (setting) => {
          setting.addDropdown((dropdown) => {
            dropdown.addOption("", "Current theme").setDisabled(true);
            void plugin.installedThemes().then((themes) => {
              for (const name of themes.keys()) dropdown.addOption(name, name);
              dropdown.setValue(themes.has(plugin.settings.palette) ? plugin.settings.palette : "");
              dropdown.setDisabled(false).onChange(async (palette) => {
                await plugin.changeSettings({ palette });
                preview.removeAttribute("style");
                preview.setCssProps(plugin.palette);
              });
            });
          });
          const preview = setting.descEl.createDiv({ cls: "sensometer-palette-preview" });
          preview.setCssProps(plugin.palette);
          for (const { id, label } of SENSES) {
            preview.createSpan({ text: label, cls: `sensometer-cue sensometer-${id}` });
          }
        },
      },
      {
        name: "Data source",
        render: (setting) => {
          setting.descEl.createSpan({ text: "Offline sentence model trained with " });
          setting.descEl.createEl("a", { text: "Lancaster sensorimotor norms", href: "https://doi.org/10.3758/s13428-019-01316-z" });
          setting.descEl.createSpan({ text: " by Lynott et al. (2020), adapted into learned features under " });
          setting.descEl.createEl("a", { text: "CC BY 4.0", href: "https://creativecommons.org/licenses/by/4.0/" });
          setting.descEl.createSpan({ text: ", and BGE-base by BAAI." });
        },
      },
    ];
  }
}

export default class Sensometer extends ObsidianPlugin {
  settings = { ...DEFAULTS };
  pendingSave = Promise.resolve();
  model: "compact" | "bge" = "compact";
  modelMenu: DropdownComponent | null = null;
  runner: Runner | null = null;
  loading: Runner | null = null;
  downloadNotice: Notice | null = null;
  highlighter!: Extension;
  palette: Palette = {};
  extensions: Extension[] = [];
  ribbon!: HTMLElement;

  async onload() {
    const stored: unknown = await this.loadData();
    if (stored && typeof stored === "object") {
      for (const key of ["enabled", "text", "overview"] as const) {
        const value: unknown = Reflect.get(stored, key);
        if (typeof value === "boolean") this.settings[key] = value;
      }
      if ("palette" in stored && typeof stored.palette === "string") this.settings.palette = stored.palette;
    }
    this.register(() => {
      this.downloadNotice?.hide();
      this.loading?.close();
      this.runner?.close();
    });
    this.highlighter = this.editorExtension();
    this.palette = await this.themePalette(this.settings.palette);
    this.ribbon = this.addRibbonIcon("scan-eye", "Toggle sensory coloring", () => this.toggleColoring());
    this.refreshEditors();
    this.registerEditorExtension(this.extensions);
    this.addSettingTab(new SensometerSettings(this.app, this));
    if (this.app.loadLocalStorage(modelKey) === "bge") {
      void this.chooseModel("bge", false);
    }
    this.addCommand({
      id: "toggle-highlighting",
      name: "Toggle sensory coloring",
      callback: () => this.toggleColoring(),
    });
    this.addCommand({
      id: "show-breakdown",
      name: "Show sensory breakdown",
      callback: async () => {
        const view = this.app.workspace.getActiveViewOfType(MarkdownView);
        if (!view || view.getMode() !== "source") {
          new Notice("Open a Markdown note in editing view to see its sensory breakdown.");
          return;
        }
        const source = view.editor.getValue();
        const runner = this.runner;
        if (!runner) {
          new SensoryBreakdown(this.app, analyze(source), this.palette).open();
          return;
        }
        const spans = sentenceSpans(source);
        const predictions: Predictions = new Map();
        const progress = new Notice("Analyzing sensory detail…", 0);
        try {
          for (const { text } of spans) {
            if (runner !== this.runner || runner.closed) return;
            if (!predictions.has(text)) predictions.set(text, await runner.predict(text));
          }
          if (!runner.closed) new SensoryBreakdown(this.app, summarize(spans, predictions), this.palette).open();
        } catch {
          if (!runner.closed) new Notice("Could not analyze this note.");
        } finally {
          progress.hide();
        }
      },
    });
  }

  async chooseModel(choice: "compact" | "bge", allowDownload: boolean) {
    this.downloadNotice?.hide();
    this.loading?.close();
    this.loading = null;
    this.model = choice;
    this.modelMenu?.setValue(choice);
    if (choice === "compact") {
      this.runner?.close();
      this.runner = null;
      this.app.saveLocalStorage(modelKey, null);
      this.updateEditors();
      return;
    }
    const runner = new Runner(() => {
      if (this.runner !== runner) return;
      new Notice("The contextual model stopped. Using the compact model.");
      void this.chooseModel("compact", false);
    });
    this.loading = runner;
    let progress: Notice | undefined;
    try {
      await runner.start(allowDownload, () => {
        progress = this.downloadNotice = new Notice("Downloading the contextual model…", 0);
      });
      if (runner.closed) return;
      this.runner?.close();
      this.runner = runner;
      this.loading = null;
      this.app.saveLocalStorage(modelKey, "bge");
      this.updateEditors();
      if (allowDownload) new Notice("The contextual model is ready.");
    } catch {
      if (runner.closed) return;
      runner.close();
      await this.chooseModel("compact", false);
      new Notice("Using the compact model. Check connectivity and free space, then select the contextual model to retry.");
    } finally {
      if (progress === this.downloadNotice) {
        progress?.hide();
        this.downloadNotice = null;
      }
    }
  }

  async installedThemes() {
    const { adapter, configDir } = this.app.vault;
    const directory = normalizePath(`${configDir}/themes`);
    try {
      if (await adapter.exists(directory)) {
        const { folders } = await adapter.list(directory);
        folders.sort((a, b) => a.localeCompare(b));
        return new Map(folders.map((path) => [path.slice(path.lastIndexOf("/") + 1), path]));
      }
    } catch {
      // The current theme still supplies a palette if the themes folder is unavailable.
    }
    return new Map<string, string>();
  }

  async themePalette(name: string): Promise<Palette> {
    if (!name) return {};
    const directory = (await this.installedThemes()).get(name);
    if (!directory) return {};
    try {
      const css = await this.app.vault.adapter.read(normalizePath(`${directory}/theme.css`));
      // Never attach the stylesheet. Only extract supported literal color values.
      const stylesheet = new CSSStyleSheet();
      stylesheet.replaceSync(css);
      return readPalette(stylesheet.cssRules, (value) => CSS.supports("color", value));
    } catch {
      return {};
    }
  }

  editorExtension() {
    return ViewPlugin.fromClass(class {
      cache: Predictions = new Map();
      generation = 0;
      spans: ReturnType<typeof sentenceSpans> = [];
      lineCues: ReturnType<typeof lineCues> = [];
      result!: Summary;
      decorations = Decoration.none;
      track?: HTMLElement;
      schedule;

      constructor(view: EditorView) {
        this.schedule = debounce((generation: number) => {
          void this.predict(view, generation);
        }, 180, true);
        this.refresh(view, true);
      }

      async predict(view: EditorView, generation: number) {
        const { runner } = view.state.facet(editorOptions);
        if (!runner || generation !== this.generation) return;
        const missing = [...new Set(this.spans.map(span => span.text))].filter(text => !this.cache.has(text));
        try {
          for (let i = 0; i < missing.length; i++) {
            const text = missing[i];
            const prediction = await runner.predict(text);
            if (generation !== this.generation || runner.closed) return;
            this.cache.set(text, prediction);
            if (i % 6 === 0 || i === missing.length - 1) {
              view.dispatch({ effects: predictionsUpdated.of(true) });
            }
          }
        } catch {
          if (!runner.closed) runner.failed();
        }
      }

      update(update: ViewUpdate) {
        const before = update.startState.facet(editorOptions);
        const after = update.state.facet(editorOptions);
        const changed = before.runner !== after.runner;
        if (changed) this.cache.clear();
        const received = update.transactions.some(tr => tr.effects.some(effect => effect.is(predictionsUpdated)));
        if (received || changed || update.docChanged || before.text !== after.text || before.overview !== after.overview) {
          this.refresh(update.view, changed || update.docChanged);
          return;
        }
        if (update.viewportChanged) {
          this.decorations = visibleDecorations(update.view, this.result, after);
        }
        if (update.geometryChanged) this.measureOverview(update.view);
      }

      refresh(view: EditorView, needsAnalysis: boolean) {
        const options = view.state.facet(editorOptions);
        if (needsAnalysis) {
          this.generation++;
          this.schedule.cancel();
          const source = view.state.doc.toString();
          if (options.runner) {
            this.spans = sentenceSpans(source);
            this.schedule(this.generation);
          } else {
            this.result = analyze(source, this.cache);
          }
        }
        if (options.runner) this.result = summarize(this.spans, this.cache);
        this.decorations = visibleDecorations(view, this.result, options);
        if (!options.overview) {
          this.removeOverview();
          return;
        }
        this.track ??= view.dom.createDiv({
          cls: "sensometer-overview",
          attr: { "aria-hidden": "true" },
        });
        const cues = this.result.sentences;
        this.lineCues = lineCues(view.state.doc, cues);
        this.measureOverview(view);
      }

      measureOverview(view: EditorView) {
        const track = this.track;
        if (!track) return;
        view.requestMeasure({
          key: this,
          read: () => ({
            width: view.scrollDOM.offsetWidth - view.scrollDOM.clientWidth,
            top: view.scrollDOM.offsetTop,
            height: view.scrollDOM.clientHeight,
            ticks: overviewTicks(view, this.lineCues, view.scrollDOM.clientHeight),
          }),
          write: ({ width, top, height, ticks }) => {
            if (this.track !== track) return;
            track.setCssProps({
              "--sensometer-scrollbar-width": `${width}px`,
              "--sensometer-overview-top": `${top}px`,
              "--sensometer-overview-height": `${height}px`,
            });
            track.empty();
            for (const { top, size, sense } of ticks) {
              track.createDiv({ cls: `sensometer-cue sensometer-tick sensometer-${SENSES[sense].id}` })
                .setCssProps({ "--sensometer-tick-top": `${top}px`, "--sensometer-tick-size": `${size}px` });
            }
          },
        });
      }

      destroy() {
        this.generation++;
        this.schedule.cancel();
        this.cache.clear();
        this.removeOverview();
      }

      removeOverview() {
        this.track?.remove();
        this.track = undefined;
      }
    }, { decorations: (instance) => instance.decorations });
  }

  saveSettings() {
    const snapshot = { ...this.settings };
    this.pendingSave = this.pendingSave.catch(() => {}).then(() => this.saveData(snapshot));
    return this.pendingSave;
  }

  updateEditors() {
    this.refreshEditors();
    this.app.workspace.updateOptions();
  }

  refreshEditors() {
    const { enabled } = this.settings;
    this.ribbon.setAttribute("aria-pressed", String(enabled));
    this.ribbon.toggleClass("sensometer-ribbon-active", enabled);
    this.extensions.length = 0;
    if (enabled && (this.settings.text || this.settings.overview)) {
      const style = Object.entries(this.palette).map(([key, value]) => `${key}: ${value}`).join("; ");
      if (style) this.extensions.push(EditorView.editorAttributes.of({ style }));
      if (this.settings.overview) {
        this.extensions.push(EditorView.editorAttributes.of({ class: "sensometer-overview-enabled" }));
      }
      this.extensions.push(editorOptions.of({ ...this.settings, runner: this.runner }), this.highlighter);
    }
  }

  toggleColoring() {
    return this.changeSettings({ enabled: !this.settings.enabled });
  }

  async changeSettings(patch: Partial<Settings>) {
    Object.assign(this.settings, patch);
    const saved = this.saveSettings();

    if (typeof patch.palette === "string") {
      const palette = await this.themePalette(patch.palette);
      if (this.settings.palette === patch.palette) this.palette = palette;
    }
    this.updateEditors();
    await saved;
  }
}
