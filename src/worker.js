import { createEncoder } from "./bge.js";

let classify;
self.onmessage = ({ data }) => {
  if (data.weights) {
    classify = createEncoder(data.weights);
    self.postMessage({ ready: true });
  } else {
    self.postMessage({ id: data.id, result: classify(data.text) });
  }
};
