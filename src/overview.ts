import type { Text } from "@codemirror/state";
import type { EditorView } from "@codemirror/view";
import type { Summary } from "./classifier.ts";

type LineCue = { from: number; sense: number; score: number };

// Choose one color per source line, even when several words or sentences share it.
export function lineCues(doc: Text, cues: Summary["sentences"]) {
  const lines = new Map<number, LineCue>();
  for (const cue of cues) {
    const first = doc.lineAt(cue.from).number;
    const last = doc.lineAt(cue.to - 1).number;
    const score = cue.score;
    for (let line = first; line <= last; line++) {
      if ((lines.get(line)?.score ?? -1) < score) {
        lines.set(line, { from: doc.line(line).from, sense: cue.strongest, score });
      }
    }
  }
  return [...lines.values()];
}

// There may be many more source lines than available pixels in a long note.
export function overviewTicks(view: EditorView, cues: LineCue[], trackHeight: number) {
  const slots = Math.floor(trackHeight / 2);
  if (!slots) return [];
  const height = Math.max(1, view.contentHeight);
  const ticks = new Map<number, LineCue>();
  for (const cue of cues) {
    const fraction = view.lineBlockAt(cue.from).top / height;
    const slot = Math.min(slots - 1, Math.max(0, Math.floor(fraction * slots)));
    if ((ticks.get(slot)?.score ?? -1) < cue.score) ticks.set(slot, cue);
  }
  // Extend adjacent markers to their midpoint, leaving the outer margins blank.
  const points = [...ticks].map(([slot, cue]) => ({ top: slot * 2, sense: cue.sense }));
  const bands = [];
  let top = points[0]?.top;
  for (let i = 0; i < points.length; i++) {
    const point = points[i];
    const next = points[i + 1];
    if (next?.sense === point.sense) continue;
    const bottom = next ? (point.top + next.top) / 2 + 1 : point.top + 2;
    bands.push({ top, size: bottom - top, sense: point.sense });
    top = bottom;
  }
  return bands;
}
