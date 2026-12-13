import type { Text } from "@codemirror/state";
import { SENSES, sentenceSpans } from "./analysis.ts";
import type { Predictions } from "./prediction.ts";

export const clamp = (y: number) => Math.max(0, Math.min(1, y));

// Each source line occupies one row. Interpolate within it for long paragraphs.
export function position(doc: Text, offset: number) {
  const line = doc.lineAt(offset);
  return (line.number - 1 + (offset - line.from) / (line.length + 1)) / doc.lines;
}

export function offsetAt(doc: Text, y: number) {
  const row = clamp(y) * doc.lines;
  if (row >= doc.lines) return doc.length;
  const line = doc.line(Math.floor(row) + 1);
  return line.from + Math.min(line.length, Math.round((row % 1) * (line.length + 1)));
}

export function passages(doc: Text) {
  let words = 0;
  return sentenceSpans(doc.toString()).map(span => {
    const start = words;
    words += span.text.match(/[\p{L}\p{N}]+(?:['’][\p{L}\p{N}]+)*/gu)?.length || 1;
    return { ...span, start, end: words };
  });
}

type Passage = ReturnType<typeof passages>[number];

export function wordAt(spans: Passage[], offset: number) {
  let lo = 0, hi = spans.length;
  while (lo < hi) {
    const mid = (lo + hi) >>> 1;
    if (spans[mid].to <= offset) lo = mid + 1;
    else hi = mid;
  }
  const s = spans[lo];
  return s ? s.start + clamp((offset - s.from) / (s.to - s.from)) * (s.end - s.start)
    : spans.at(-1)?.end ?? 0;
}

// windowWords covers four standard deviations. Normalize at the document
// edges and count unclassified prose in the denominator, so gaps stay visible.
export function density(doc: Text, spans: Passage[], cache: Predictions, windowWords: number, steps: number) {
  const sigma = windowWords / 4;
  const radius = Math.ceil(3 * sigma);
  const kernel = Float64Array.from({ length: radius + 1 }, (_, i) => Math.exp(-0.5 * (i / sigma) ** 2));
  let first = 0;
  return Array.from({ length: steps + 1 }, (_, row) => {
    const center = wordAt(spans, offsetAt(doc, row / steps));
    const values = SENSES.map(() => 0);
    let total = 0;
    while (first < spans.length && spans[first].end < center - radius) first++;
    for (let j = first; j < spans.length && spans[j].start <= center + radius; j++) {
      const s = spans[j];
      let mass = 0;
      for (let w = Math.max(s.start, Math.ceil(center - radius - 0.5)); w < s.end && w + 0.5 <= center + radius; w++) {
        mass += kernel[Math.round(Math.abs(w + 0.5 - center))];
      }
      total += mass;
      const result = cache.get(s.text);
      if (!result) continue;
      // Split a sentence's area between passing senses without double counting.
      const sum = result.labels.reduce((a, i) => a + result.scores[i], 0);
      for (const i of result.labels) values[i] += mass * result.scores[i] / sum;
    }
    return values.map(value => total ? value / total : 0);
  });
}

// Quadratic curves through adjacent midpoints share boundaries between layers.
export function bands(rows: number[][], solo: number | null) {
  const edges = rows.map(() => 0);
  const point = (x: number, i: number) => Math.round(x * 1000) + " " + (i * 2);
  function trace(xs: number[], step: number) {
    const start = step > 0 ? 0 : xs.length - 1;
    let path = point(xs[start], start);
    for (let i = start; i + step >= 0 && i + step < xs.length; i += step) {
      path += "Q" + point(xs[i], i) + " " + point((xs[i] + xs[i + step]) / 2, i + step / 2);
    }
    const end = step > 0 ? xs.length - 1 : 0;
    return path + "L" + point(xs[end], end);
  }
  return SENSES.map((_, k) => {
    if (solo !== null && k !== solo) return "";
    const left = edges.slice();
    rows.forEach((row, i) => { edges[i] += row[k]; });
    return "M" + trace(edges, 1) + "L" + trace(left, -1) + "Z";
  });
}
