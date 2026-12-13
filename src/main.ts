import type { App, DropdownComponent, SettingDefinitionItem } from "obsidian";
import { Notice, Plugin as ObsidianPlugin, PluginSettingTab, normalizePath } from "obsidian";
import { SENSES } from "./analysis.ts";
import { readPalette } from "./palette.ts";
import { Runner } from "./runner.ts";
import { MAP_VIEW, SensoryMap } from "./view.ts";
import { Editors } from "./preview.ts";

const modelKey = "sensometer-local-model";
type Palette = Record<string, string>;

class SensometerSettings extends PluginSettingTab {
  sensometer: Sensometer;

  constructor(app: App, plugin: Sensometer) {
    super(app, plugin);
    this.sensometer = plugin;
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
  settings = { palette: "", smoothing: 200 };
  pendingSave = Promise.resolve();
  model: "compact" | "bge" = "compact";
  modelMenu: DropdownComponent | null = null;
  runner: Runner | null = null;
  loading: Runner | null = null;
  downloadNotice: Notice | null = null;
  palette: Palette = {};
  editors = new Editors();
  maps = new Set<SensoryMap>();

  async onload() {
    const stored: unknown = await this.loadData();
    if (stored && typeof stored === "object") {
      if ("palette" in stored && typeof stored.palette === "string") this.settings.palette = stored.palette;
      if ("smoothing" in stored && typeof stored.smoothing === "number" && stored.smoothing >= 30 && stored.smoothing <= 1000) {
        this.settings.smoothing = stored.smoothing;
      }
    }
    this.register(() => {
      this.downloadNotice?.hide();
      this.loading?.close();
      this.runner?.close();
    });
    this.palette = await this.themePalette(this.settings.palette);
    this.registerEditorExtension(this.editors.extension());
    this.registerView(MAP_VIEW, leaf => new SensoryMap(leaf, this));
    this.addRibbonIcon("chart-area", "Open sensory map", () => this.openMap());
    this.addCommand({ id: "open-map", name: "Open sensory map", callback: () => this.openMap() });
    this.addSettingTab(new SensometerSettings(this.app, this));
    if (this.app.loadLocalStorage(modelKey) === "bge") void this.chooseModel("bge", false);
  }

  async openMap() {
    const workspace = this.app.workspace;
    let leaf = workspace.getLeavesOfType(MAP_VIEW)[0];
    if (!leaf) {
      const target = workspace.getRightLeaf(false) ?? workspace.getLeaf("tab");
      await target.setViewState({ type: MAP_VIEW, active: true });
      leaf = target;
    }
    await workspace.revealLeaf(leaf);
  }

  refreshModel() {
    for (const map of this.maps) map.resetModel();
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
      this.refreshModel();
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
      this.refreshModel();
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

  async changeSettings(patch: Partial<typeof this.settings>) {
    Object.assign(this.settings, patch);
    const snapshot = { ...this.settings };
    this.pendingSave = this.pendingSave.catch(() => {}).then(() => this.saveData(snapshot));
    if (patch.palette !== undefined) {
      const palette = await this.themePalette(patch.palette);
      if (this.settings.palette === patch.palette) this.palette = palette;
    }
    for (const map of this.maps) map.settingsChanged();
    await this.pendingSave;
  }
}
