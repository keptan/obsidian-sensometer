// One SIMD dot product of signed byte weights and signed 16-bit activations.
// The encoder's dense layers have widths 768 and 3072, both multiples of 32.
// Emit the tiny module locally so the full kernel is reviewable without a compiler.
function unsigned(value: number) {
  const bytes = [];
  while (value >= 128) {
    bytes.push((value & 127) | 128);
    value >>>= 7;
  }
  return [...bytes, value];
}

function section(id: number, payload: number[]) {
  return [id, ...unsigned(payload.length), ...payload];
}

function dotModule() {
  const get = (index: number) => [0x20, index];
  const set = (index: number) => [0x21, index];
  const simd = (opcode: number) => [0xfd, ...unsigned(opcode)];
  const body = [
    1, 1, 0x7b, // One v128 accumulator, initially zero
    0x03, 0x40, // loop
    ...get(3),
  ];
  for (let lane = 0; lane < 4; lane++) {
    body.push(
      ...get(0), ...simd(1), 0, lane * 8, // v128.load8x8_s
      ...get(1), ...simd(0), 0, lane * 16, // v128.load
      ...simd(186), // i32x4.dot_i16x8_s
      ...simd(174), // i32x4.add
    );
  }
  body.push(
    ...set(3),
    ...get(0), 0x41, 32, 0x6a, ...set(0),
    ...get(1), 0x41, 0xc0, 0, 0x6a, ...set(1),
    ...get(2), 0x41, 32, 0x6b, 0x22, 2, // length -= 32
    0x0d, 0, 0x0b, // br_if loop, end
  );
  for (let i = 0; i < 4; i++) {
    body.push(...get(3), ...simd(27), i); // i32x4.extract_lane
    if (i) body.push(0x6a);
  }
  body.push(0x0b);
  return Uint8Array.from([
    0, 97, 115, 109, 1, 0, 0, 0,
    ...section(1, [1, 0x60, 3, 127, 127, 127, 1, 127]),
    ...section(2, [1, 1, 109, 1, 98, 2, 0, 1]), // import m.b memory
    ...section(3, [1, 0]),
    ...section(7, [1, 3, 100, 111, 116, 0, 0]), // export dot
    ...section(10, [1, ...unsigned(body.length), ...body]),
  ]);
}

export function createKernel(bytes: number) {
  const size = bytes + 6144;
  if (typeof WebAssembly !== "undefined") {
    try {
      const memory = new WebAssembly.Memory({ initial: Math.ceil(size / 65536) });
      const module = new WebAssembly.Module(dotModule());
      const { dot } = new WebAssembly.Instance(module, { m: { b: memory } }).exports;
      if (typeof dot !== "function") throw new Error("Missing dot product");
      return { buffer: memory.buffer, dot: dot as (offset: number, input: number, length: number) => number };
    } catch {
      // WebViews without SIMD use the equivalent scalar loop.
    }
  }
  const buffer = new ArrayBuffer(size);
  const weights = new Int8Array(buffer);
  const values = new Int16Array(buffer);
  function dot(offset: number, input: number, length: number) {
    let sum = 0;
    for (let i = 0; i < length; i++) sum += weights[offset + i] * values[input / 2 + i];
    return sum;
  }
  return { buffer, dot };
}
