import type { Prediction } from "./classifier.ts";

export type WorkerRequest = { weights: ArrayBuffer } | { id: number; text: string };
export type WorkerReply = { ready: true } | { id: number; result: Prediction };
