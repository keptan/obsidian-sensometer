import models from "embedded:models";
import type { Editor } from "obsidian";
import type { Text } from "@codemirror/state";
import { classify, thresholds } from "./classifier.ts";
import { passages } from "./map.ts";
import type { SentenceStore } from "./sentence-store.ts";
import { prediction, type Predictions } from "./prediction.ts";
import type { Runner } from "./runner.ts";

// A sidebar and its editor can request the same analysis concurrently.
export class Results {
  doc: Text;
  spans: ReturnType<typeof passages>;
  cache: Predictions;
  pending = new Map<string, Promise<number[]>>();
  store: SentenceStore;

  constructor(doc: Text, store: SentenceStore, previous?: Results) {
    this.store = store;
    this.doc = doc;
    this.spans = passages(doc);
    this.cache = new Map();
    if (previous) {
      for (const { text } of this.spans) {
        if (previous.cache.has(text)) this.cache.set(text, previous.cache.get(text) ?? null);
      }
    }
  }

  async fill(runner: Pick<Runner, "predict"> | null, cancelled: () => boolean, progress?: (value: number) => void) {
    let last = performance.now();
    const current = new Set(this.spans.map(s => s.text));
    const missing = [...current].filter(text => !this.cache.has(text));
    const model = runner ? models.contextual : models.compact;
    const limits = runner ? models.thresholds : thresholds;
    void this.store.sweep();
    // Bound outstanding digest and IndexedDB requests even for book-length notes.
    for (let start = 0; start < missing.length; start += 128) {
      if (cancelled()) return;
      const texts = missing.slice(start, start + 128);
      const { keys, hits } = await this.store.read(texts, model);
      const writes = new Map<string, number[]>();
      try {
        for (const [i, text] of texts.entries()) {
          if (cancelled()) return;
          if (this.cache.has(text)) continue;
          let scores = hits.get(i);
          if (!scores) {
            if (runner) {
              const work = this.pending.get(text) ?? runner.predict(text);
              this.pending.set(text, work);
              try {
                scores = await work;
              } finally {
                this.pending.delete(text);
              }
            } else {
              scores = classify(text);
            }
            const key = keys[i];
            if (key) writes.set(key, scores);
          }
          this.cache.set(text, prediction(scores, limits));
          if (!cancelled() && performance.now() - last > (runner ? 400 : 25)) {
            progress?.(Math.floor(this.cache.size * 100 / current.size));
            if (!runner) await new Promise<void>(resolve => window.setTimeout(resolve, 0));
            last = performance.now();
          }
          if (runner && writes.size >= 8) {
            await this.store.write(writes);
            writes.clear();
          }
        }
      } finally {
        await this.store.write(writes);
      }
    }
  }
}

export class AnalysisCache {
  entries = new WeakMap<Editor, Results>();
  store: SentenceStore;

  constructor(store: SentenceStore) {
    this.store = store;
  }

  get(editor: Editor, doc: Text) {
    const previous = this.entries.get(editor);
    if (previous?.doc.eq(doc)) return previous;
    const next = new Results(doc, this.store, previous);
    this.entries.set(editor, next);
    return next;
  }
}
