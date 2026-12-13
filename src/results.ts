import type { Editor } from "obsidian";
import type { Text } from "@codemirror/state";
import { classify } from "./classifier.ts";
import { passages } from "./map.ts";
import type { Prediction, Predictions } from "./prediction.ts";
import type { Runner } from "./runner.ts";

// A sidebar and its editor can request the same analysis concurrently.
export class Results {
  doc: Text;
  spans: ReturnType<typeof passages>;
  cache: Predictions;
  pending = new Map<string, Promise<Prediction>>();

  constructor(doc: Text, previous?: Results) {
    this.doc = doc;
    this.spans = passages(doc);
    this.cache = new Map();
    if (previous) {
      for (const { text } of this.spans) {
        if (previous.cache.has(text)) this.cache.set(text, previous.cache.get(text) ?? null);
      }
    }
  }

  async fill(runner: Runner | null, cancelled: () => boolean, progress?: (value: number) => void) {
    let last = performance.now();
    const current = new Set(this.spans.map(s => s.text));
    for (const text of current) {
      if (cancelled()) return;
      if (this.cache.has(text)) continue;
      if (runner) {
        const work = this.pending.get(text) ?? runner.predict(text);
        this.pending.set(text, work);
        try {
          this.cache.set(text, await work);
        } finally {
          this.pending.delete(text);
        }
      } else {
        this.cache.set(text, classify(text));
      }
      if (!cancelled() && performance.now() - last > (runner ? 400 : 25)) {
        progress?.(Math.floor(this.cache.size * 100 / current.size));
        if (!runner) await new Promise<void>(resolve => window.setTimeout(resolve, 0));
        last = performance.now();
      }
    }
  }
}

export class AnalysisCache {
  entries = new WeakMap<Editor, Results>();

  get(editor: Editor, doc: Text) {
    const previous = this.entries.get(editor);
    if (previous?.doc.eq(doc)) return previous;
    const next = new Results(doc, previous);
    this.entries.set(editor, next);
    return next;
  }
}
