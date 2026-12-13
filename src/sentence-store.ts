import type { App } from "obsidian";

const day = 86_400_000;
const lifetime = 30 * day;
const saltKey = "sensometer-sentence-salt";
const storeName = "scores";

export type ScoreRow = { scores: number[]; used: number };

function valid(row: unknown, now: number): row is ScoreRow {
  return !!row && typeof row === "object" && "used" in row && typeof row.used === "number"
    && row.used > now - lifetime && row.used <= now
    && "scores" in row && Array.isArray(row.scores) && row.scores.length === 7
    && row.scores.every((x: unknown) => typeof x === "number" && x >= 0 && x <= 1);
}

function connect(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open("sensometer-sentences", 1);
    request.onupgradeneeded = () => {
      request.result.createObjectStore(storeName).createIndex("used", "used");
    };
    request.onerror = () => reject(request.error ?? new Error("Sentence storage unavailable"));
    request.onsuccess = () => resolve(request.result);
  });
}

function transaction(db: IDBDatabase, mode: IDBTransactionMode, run: (store: IDBObjectStore) => void) {
  return new Promise<void>((resolve, reject) => {
    const tx = db.transaction(storeName, mode);
    tx.oncomplete = () => resolve();
    tx.onabort = () => reject(tx.error ?? new Error("Sentence cache transaction aborted"));
    run(tx.objectStore(storeName));
  });
}

// Only hashes, scores and timestamps cross the storage boundary. Keep the salt
// in Obsidian's device-local vault settings, outside the shared database.
export class SentenceStore {
  private salt = "";
  private connection?: Promise<IDBDatabase>;
  private nextSweep = 0;
  private disabled = false;

  init(app: App) {
    try {
      if (typeof indexedDB === "undefined" || typeof crypto === "undefined" || !crypto.subtle) return;
      const saved: unknown = app.loadLocalStorage(saltKey);
      if (typeof saved === "string" && saved.length >= 32) this.salt = saved;
      else {
        this.salt = crypto.randomUUID();
        app.saveLocalStorage(saltKey, this.salt);
      }
      void this.sweep();
    } catch {
      this.disabled = true;
    }
  }

  close() {
    this.disabled = true;
    void this.connection?.then(db => db.close(), () => {});
  }

  private async database() {
    this.connection ??= connect();
    const db = await this.connection;
    db.onversionchange = () => this.close();
    return db;
  }

  async sweep() {
    const now = Date.now();
    if (!this.salt || this.disabled || now < this.nextSweep) return;
    this.nextSweep = now + day;
    try {
      await transaction(await this.database(), "readwrite", store => {
        const request = store.index("used").openCursor(IDBKeyRange.upperBound(now - lifetime));
        request.onsuccess = () => {
          const cursor = request.result;
          if (!cursor) return;
          cursor.delete();
          cursor.continue();
        };
      });
    } catch {
      this.close();
    }
  }

  async read(texts: string[], model: string) {
    const keys: string[] = [];
    const hits = new Map<number, number[]>();
    if (!this.salt || this.disabled || !texts.length) return { keys, hits };
    try {
      const encoder = new TextEncoder();
      const hashes = await Promise.all(texts.map(text =>
        crypto.subtle.digest("SHA-256", encoder.encode(this.salt + "/" + model + "/" + text))));
      for (const hash of hashes) {
        keys.push(Array.from(new Uint8Array(hash), byte => byte.toString(16).padStart(2, "0")).join(""));
      }
      const now = Date.now();
      await transaction(await this.database(), "readwrite", store => {
        keys.forEach((key, i) => {
          const request: IDBRequest<unknown> = store.get(key);
          request.onsuccess = () => {
            const row = request.result;
            if (!valid(row, now)) {
              if (row !== undefined) store.delete(key);
              return;
            }
            hits.set(i, row.scores);
            store.put({ scores: row.scores, used: now }, key);
          };
        });
      });
    } catch {
      this.close();
    }
    return { keys, hits };
  }

  async write(entries: Map<string, number[]>) {
    if (this.disabled || !entries.size) return;
    try {
      const used = Date.now();
      await transaction(await this.database(), "readwrite", store => {
        for (const [key, scores] of entries) store.put({ scores, used }, key);
      });
    } catch {
      // Quota limits or private browsing must not interrupt classification.
      this.close();
    }
  }
}
