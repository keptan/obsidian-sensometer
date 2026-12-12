import model from "../weights/index.json" with { type: "json" };
import ratings from "../weights/norms.json" with { type: "json" };
import vocab from "../weights/vocab.txt";
import adapter from "../weights/adapter.bin";
import { createKernel } from "./dot.ts";

const norms: Record<string, number[]> = ratings;
const dictionary = new Map(vocab.trimEnd().split("\n").map((word, i) => [word, i]));
const width = 768;
const headSize = 64;

function tokenize(text: string) {
  const ids = [101];
  const normalized = text.toLowerCase().normalize("NFD").replace(/\p{Mn}/gu, "");
  for (const word of normalized.match(/[\p{L}]+|[\p{N}]+|[^\s\p{L}\p{N}]/gu) ?? []) {
    let start = 0;
    const pieces = [];
    while (start < word.length && word.length <= 100) {
      let end = word.length;
      for (; end > start; end--) {
        const token = (start ? "##" : "") + word.slice(start, end);
        const id = dictionary.get(token);
        if (id !== undefined) {
          pieces.push(id);
          break;
        }
      }
      if (end === start) break;
      start = end;
    }
    if (start === word.length) ids.push(...pieces);
    else ids.push(100);
    if (ids.length >= 255) break;
  }
  return [...ids.slice(0, 255), 102];
}

function sensoryFeatures(text: string) {
  const features = new Float32Array(18);
  for (const word of text.toLowerCase().match(/\p{L}+/gu) ?? []) {
    if (!Object.hasOwn(norms, word)) continue;
    const values = norms[word];
    const mean = values.reduce((sum, x) => sum + x, 0) / 6;
    for (let i = 0; i < 6; i++) {
      const value = values[i] / 500;
      features[i + 6] = Math.max(features[i + 6], Math.min(features[i], value));
      features[i] = Math.max(features[i], value);
      features[i + 12] = Math.max(features[i + 12], (values[i] - mean) / 500);
    }
  }
  return features;
}

function normalize(input: Float32Array, scale: Float32Array, bias: Float32Array, residual?: Float32Array) {
  for (let offset = 0; offset < input.length; offset += width) {
    let sum = 0;
    let squares = 0;
    for (let j = offset; j < offset + width; j++) {
      if (residual) input[j] += residual[j];
      sum += input[j];
      squares += input[j] * input[j];
    }
    const mean = sum / width;
    const inverse = 1 / Math.sqrt(Math.max(0, squares / width - mean * mean) + 1e-12);
    for (let j = 0; j < width; j++) {
      input[offset + j] = (input[offset + j] - mean) * inverse * scale[j] + bias[j];
    }
  }
  return input;
}

function attention(query: Float32Array, key: Float32Array, value: Float32Array) {
  const count = key.length / width;
  const scores = new Float32Array(count);
  const context = new Float32Array(query.length);
  for (let q = 0; q < query.length; q += headSize) {
    const head = q % width;
    let peak = -Infinity;
    for (let t = 0; t < count; t++) {
      const start = t * width + head;
      let sum = 0;
      for (let i = 0; i < headSize; i++) sum += query[q + i] * key[start + i];
      scores[t] = sum / 8;
      peak = Math.max(peak, scores[t]);
    }
    let total = 0;
    for (let t = 0; t < count; t++) {
      scores[t] = Math.exp(scores[t] - peak);
      total += scores[t];
    }
    for (let t = 0; t < count; t++) {
      const weight = scores[t] / total;
      const start = t * width + head;
      for (let i = 0; i < headSize; i++) context[q + i] += weight * value[start + i];
    }
  }
  return context;
}

// The offsets describe only the checksum-pinned Xenova ONNX file. Read its
// numeric tensors as data. No code or graph instructions come from the network.
export function createEncoder(bytes: ArrayBuffer) {
  if (bytes.byteLength !== model.size) throw new Error("Incorrect BGE model size");
  const scratch = Math.ceil(bytes.byteLength / 4) * 4;
  const { buffer, dot } = createKernel(scratch);
  const inputs = new Int16Array(buffer, scratch, 3072);
  const tensors: Record<string, Float32Array> = {};
  const matrices: Record<string, { offset: number; rows: number; cols: number; scale: Float32Array }> = {};
  const embeddings: Record<string, { values: Uint8Array; zero: number; scale: number }> = {};
  const signed = new Int8Array(bytes);
  const packed = new Int8Array(buffer);
  const floats = (start: number, length: number) => new Float32Array(bytes.slice(start, start + length * 4));
  for (const [name, [offset, cols, rows, scaling, zero]] of Object.entries(model.tensors)) {
    if (!rows) {
      tensors[name] = floats(offset, cols);
    } else if (zero !== undefined) {
      const values = new Uint8Array(buffer, offset, cols * rows);
      values.set(new Uint8Array(bytes, offset, values.length));
      embeddings[name] = { values, zero, scale: scaling };
    } else {
      const scale = floats(scaling, rows);
      // Convert ONNX input-major matrices into contiguous dot products.
      for (let row = 0; row < rows; row++) {
        for (let i = 0; i < cols; i++) packed[offset + row * cols + i] = signed[offset + i * rows + row];
      }
      matrices[name] = { offset, rows, cols, scale };
    }
  }
  for (const [name, offset] of Object.entries(model.adapter)) {
    tensors[name] = new Float32Array(adapter.buffer, adapter.byteOffset + offset, 8 * width);
  }

  function dense(x: Float32Array, name: string) {
    const { offset, rows, cols, scale } = matrices[name + ".weight"];
    const bias = tensors[name + ".bias"];
    const left = tensors[name + ".left"];
    const right = tensors[name + ".right"];
    const out = new Float32Array(x.length / cols * rows);
    for (let start = 0; start < x.length; start += cols) {
      const cursor = start / cols * rows;
      // 3072 products of 4095 by 127 fit in a signed 32-bit accumulator.
      let peak = 1e-9;
      for (let i = 0; i < cols; i++) peak = Math.max(peak, Math.abs(x[start + i]));
      const unit = peak / 4095;
      for (let i = 0; i < cols; i++) inputs[i] = Math.round(x[start + i] / unit);
      for (let row = 0; row < rows; row++) {
        out[cursor + row] = bias[row] + dot(offset + row * cols, scratch, cols) * unit * scale[row];
      }
      if (left) {
        for (let rank = 0; rank < 8; rank++) {
          let low = 0;
          for (let i = 0; i < cols; i++) low += x[start + i] * left[rank * cols + i];
          for (let row = 0; row < rows; row++) out[cursor + row] += low * right[row * 8 + rank];
        }
      }
    }
    return out;
  }

  function layerNorm(x: Float32Array, name: string, residual?: Float32Array) {
    return normalize(x, tensors[name + ".weight"], tensors[name + ".bias"], residual);
  }

  return function classify(text: string) {
    const ids = tokenize(text);
    let x: Float32Array = new Float32Array(ids.length * width);
    for (const kind of ["word", "position", "token_type"]) {
      const table = embeddings["embeddings." + kind + "_embeddings.weight"];
      for (let t = 0; t < ids.length; t++) {
        const row = kind === "word" ? ids[t] : kind === "position" ? t : 0;
        for (let j = 0; j < width; j++) {
          x[t * width + j] += (table.values[row * width + j] - table.zero) * table.scale;
        }
      }
    }
    layerNorm(x, "embeddings.LayerNorm");
    for (let layer = 0; layer < 12; layer++) {
      const prefix = "encoder.layer." + layer + ".";
      const self = prefix + "attention.self.";
      // At the last layer only the classification token needs an output.
      const residual = layer === 11 ? x.subarray(0, width) : x;
      const context = attention(dense(residual, self + "query"), dense(x, self + "key"), dense(x, self + "value"));
      const attended = layerNorm(dense(context, prefix + "attention.output.dense"),
        prefix + "attention.output.LayerNorm", residual);
      const hidden = dense(attended, prefix + "intermediate.dense");
      for (let i = 0; i < hidden.length; i++) {
        const z = hidden[i];
        hidden[i] = 0.5 * z * (1 + Math.tanh(0.79788456 * (z + 0.044715 * z ** 3)));
      }
      x = layerNorm(dense(hidden, prefix + "output.dense"), prefix + "output.LayerNorm", attended);
    }
    const norm = Math.hypot(...x);
    const cues = sensoryFeatures(text);
    const { head } = model;
    let best = null;
    for (let k = 0; k < head.bias.length; k++) {
      let logit = head.bias[k];
      for (let i = 0; i < width; i++) logit += x[i] * head.weights[k][i] / norm;
      for (let i = 0; i < cues.length; i++) logit += cues[i] * head.norm_weights[k][i];
      const score = 1 / (1 + Math.exp(-logit));
      if (score >= head.thresholds[k] && score > (best?.score ?? 0)) best = { strongest: k, score };
    }
    return best;
  };
}
