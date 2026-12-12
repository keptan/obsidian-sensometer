import { requestUrl } from "obsidian";
import workerSource from "embedded:worker";

const url = "https://huggingface.co/Xenova/bge-base-en-v1.5/resolve/main/onnx/model_quantized.onnx";
const checksum = "c9729cc84cbd0e9fecc759505d2be65916c9fe05222d7ea26c65fcb3382af38d";

async function verified(bytes) {
  if (!bytes) return false;
  const digest = new Uint8Array(await crypto.subtle.digest("SHA-256", bytes));
  return Array.from(digest, byte => byte.toString(16).padStart(2, "0")).join("") === checksum;
}

// Cache only public weights. IndexedDB keeps this large file outside vault sync.
function cache(mode, operation) {
  return new Promise((resolve, reject) => {
    const open = indexedDB.open("sensometer-models", 1);
    open.onupgradeneeded = () => open.result.createObjectStore("weights");
    open.onerror = () => reject(open.error);
    open.onsuccess = () => {
      const database = open.result;
      try {
        const transaction = database.transaction("weights", mode);
        transaction.onabort = () => reject(transaction.error);
        const request = operation(transaction.objectStore("weights"));
        transaction.oncomplete = () => resolve(request.result);
      } catch (error) {
        reject(error);
      } finally {
        database.close();
      }
    };
  });
}

export class Runner {
  constructor(failed) {
    this.failed = failed;
    this.pending = new Map();
    this.sequence = 0;
    this.closed = false;
  }

  async start(allowDownload, downloading) {
    let weights = await cache("readonly", store => store.get(checksum));
    if (!await verified(weights)) {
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
    await new Promise((resolve, reject) => {
      this.rejectStart = reject;
      this.worker.onerror = () => {
        if (this.rejectStart) reject(new Error("Could not load the local model."));
        else if (!this.closed) this.failed();
      };
      this.worker.onmessage = ({ data }) => {
        if (data.ready) {
          this.rejectStart = null;
          resolve();
          return;
        }
        this.pending.get(data.id)?.resolve(data.result);
        this.pending.delete(data.id);
      };
      this.worker.postMessage({ weights }, [weights]);
    });
  }

  predict(text) {
    return new Promise((resolve, reject) => {
      if (this.closed) {
        reject(new Error("Model stopped"));
        return;
      }
      const id = ++this.sequence;
      this.pending.set(id, { resolve, reject });
      this.worker.postMessage({ id, text });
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
