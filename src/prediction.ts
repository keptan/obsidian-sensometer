export type Prediction = {
  scores: number[];
  labels: number[];
  strongest: number;
} | null;

export type Predictions = Map<string, Prediction>;

export function prediction(scores: number[], thresholds: number[]): Prediction {
  const labels = scores.flatMap((score, i) => score >= thresholds[i] ? [i] : []);
  if (!labels.length) return null;
  const strongest = labels.reduce((a, b) => scores[b] > scores[a] ? b : a);
  return { scores, labels, strongest };
}
