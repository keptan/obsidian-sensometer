import type { Prediction } from "./classifier.ts";
import type { WorkerRequest, WorkerReply } from "./messages.ts";
import { requestUrl } from "obsidian";
import workerSource from "embedded:worker";

const url = "https://huggingface.co/Xenova/bge-base-en-v1.5/resolve/main/onnx/model_quantized.onnx";
const checksum = "c9729cc84cbd0e9fecc759505d2be65916c9fe05222d7ea26c65fcb3382af38d";

async function verified(bytes: ArrayBuffer) {
  if (!bytes) return false;
  const digest = new Uint8Array(await crypto.subtle.digest("SHA-256", bytes));
  return Array.from(digest, byte => byte.toString(16).padStart(2, "0")).join("") === checksum;
}

// Cache only public weights. IndexedDB keeps this large file outside vault sync.
function cache(mode: IDBTransactionMode, operation: (store: IDBObjectStore) => { readonly result: unknown }): Promise<unknown> {
  return new Promise((resolve, reject) => {
    const open = indexedDB.open("sensometer-models", 1);
    open.onupgradeneeded = () => open.result.createObjectStore("weights");
    open.onerror = () => reject(open.error ?? new Error("Could not open the model cache."));
    open.onsuccess = () => {
      const database = open.result;
      try {
        const transaction = database.transaction("weights", mode);
        transaction.onabort = () => reject(transaction.error ?? new Error("Model cache transaction aborted."));
        const request = operation(transaction.objectStore("weights"));
        transaction.oncomplete = () => resolve(request.result);
      } catch (error) {
        reject(error instanceof Error ? error : new Error("Model cache failed."));
      } finally {
        database.close();
      }
    };
  });
}

export class Runner {
  failed: () => void;
  pending = new Map<number, { resolve: (value: Prediction) => void; reject: (error: Error) => void }>();
  sequence = 0;
  closed = false;
  worker?: Worker;
  rejectStart?: (error: Error) => void;

  constructor(failed: () => void) {
    this.failed = failed;
  }

  async start(allowDownload: boolean, downloading: () => void) {
    const cached = await cache("readonly", store => store.get(checksum));
    let weights: ArrayBuffer;
    if (cached instanceof ArrayBuffer && await verified(cached)) {
      weights = cached;
    } else {
      if (this.closed) return;
      if (!allowDownload) throw new Error("Select the model again to download it.");
      downloading();
      weights = (await requestUrl({ url })).arrayBuffer;
      if (!await verified(weights)) throw new Error("The model checksum did not match.");
      if (this.closed) return;
      await cache("readwrite", store => store.put(weights, checksum));
    }
    if (this.closed) return;
    const source = URL.createObjectURL(new Blob([workerSource], { type: "text/javascript" }));
    try {
      this.worker = new Worker(source);
    } finally {
      URL.revokeObjectURL(source);
    }
    const worker = this.worker;
    await new Promise<void>((resolve, reject) => {
      this.rejectStart = reject;
      worker.onerror = () => {
        if (this.rejectStart) reject(new Error("Could not load the local model."));
        else if (!this.closed) this.failed();
      };
      worker.onmessage = ({ data }: MessageEvent<WorkerReply>) => {
        if ("ready" in data) {
          this.rejectStart = undefined;
          resolve();
          return;
        }
        this.pending.get(data.id)?.resolve(data.result);
        this.pending.delete(data.id);
      };
      worker.postMessage({ weights } satisfies WorkerRequest, [weights]);
    });
  }

  predict(text: string) {
    return new Promise<Prediction>((resolve, reject) => {
      if (this.closed || !this.worker) {
        reject(new Error("Model stopped"));
        return;
      }
      const id = ++this.sequence;
      this.pending.set(id, { resolve, reject });
      this.worker.postMessage({ id, text } satisfies WorkerRequest);
    });
  }

  close() {
    this.closed = true;
    this.worker?.terminate();
    const error = new Error("Model stopped");
    this.rejectStart?.(error);
    for (const request of this.pending.values()) request.reject(error);
    this.pending.clear();
  }
}
