
export type WorkerRequest = { weights: ArrayBuffer } | { id: number; text: string };
export type WorkerReply = { ready: true } | { id: number; result: number[] };
