declare module "embedded:models" {
  const models: { compact: string; contextual: string; thresholds: number[] };
  export default models;
}

declare module "*.bin" {
  const bytes: Uint8Array;
  export default bytes;
}

declare module "*.txt" {
  const text: string;
  export default text;
}

declare module "embedded:worker" {
  const source: string;
  export default source;
}
