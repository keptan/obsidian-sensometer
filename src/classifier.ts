import { sentenceSpans, SENSES } from "./analysis.ts";
import model from "./model.json" with { type: "json" };
import features from "./features.bin";

export type Prediction = { strongest: number; score: number } | null;
export type Predictions = Map<string, Prediction>;
export type Summary = ReturnType<typeof summarize>;

const width = 24;
const vocabulary = new Map(model.terms.split(" ").map((term, index) => [term, index]));

function lookup(word: string) {
  const exact = vocabulary.get(word);
  if (exact !== undefined) return exact;
  for (const suffix of ["ies", "ing", "ed", "es", "s", "ly"]) {
    if (!word.endsWith(suffix)) continue;
    const stem = word.slice(0, -suffix.length);
    const forms = [stem, stem + "e", stem + "y"];
    if (stem.length > 2 && stem.at(-1) === stem.at(-2)) forms.push(stem.slice(0, -1));
    for (const form of forms) {
      const index = vocabulary.get(form);
      if (index !== undefined) return index;
    }
  }
  return vocabulary.size;
}

// The last row represents an unknown word. Quantization scales are folded into
// the output weights, so the hot path only reads bytes from the feature table.
export function classify(text: string): Prediction {
  const tokens = (text.toLowerCase().match(/[a-z]+/g) ?? []).slice(0, 128);
  if (!tokens.length) return null;
  const pooled = new Float64Array(width * 3);
  for (const token of tokens) {
    const offset = lookup(token) * width;
    for (let i = 0; i < width; i++) {
      const value = features[offset + i];
      if (value > pooled[i]) {
        pooled[i + width] = pooled[i];
        pooled[i] = value;
      } else if (value > pooled[i + width]) {
        pooled[i + width] = value;
      }
      pooled[i + 2 * width] += value;
    }
  }
  const divisor = Math.sqrt(tokens.length);
  for (let i = width * 2; i < pooled.length; i++) pooled[i] /= divisor;
  let strongest = -1;
  let score = 0;
  for (let label = 0; label < SENSES.length; label++) {
    const weights = model.weights[label];
    let logit = model.bias[label];
    for (let i = 0; i < pooled.length; i++) logit += weights[i] * pooled[i];
    const probability = 1 / (1 + Math.exp(-logit));
    if (probability >= model.thresholds[label] && probability > score) {
      strongest = label;
      score = probability;
    }
  }
  return strongest < 0 ? null : { strongest, score };
}

export function analyze(source: string, cache: Predictions = new Map()) {
  const spans = sentenceSpans(source);
  for (const { text } of spans) {
    if (!cache.has(text)) cache.set(text, classify(text));
  }
  return summarize(spans, cache);
}

export function summarize(spans: ReturnType<typeof sentenceSpans>, cache: Predictions) {
  const sentences = [];
  const counts = SENSES.map(() => 0);
  const current = new Set<string>();
  for (const { from, to, text } of spans) {
    current.add(text);
    const result = cache.get(text);
    if (result) {
      counts[result.strongest]++;
      sentences.push({ from, to, ...result });
    }
  }
  for (const text of cache.keys()) {
    if (!current.has(text)) cache.delete(text);
  }
  return { sentences, counts, sentenceCount: spans.length };
}
