import type { WorkerRequest, WorkerReply } from "./messages.ts";
import { createEncoder } from "./bge.ts";

let classify: ReturnType<typeof createEncoder>;
self.onmessage = ({ data }: MessageEvent<WorkerRequest>) => {
  if ("weights" in data) {
    classify = createEncoder(data.weights);
    self.postMessage({ ready: true } satisfies WorkerReply);
  } else {
    self.postMessage({ id: data.id, result: classify(data.text) } satisfies WorkerReply);
  }
};
