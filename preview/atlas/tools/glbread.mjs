// Чтение простого GLB (POSITION/NORMAL/indices, float32/uint32) — для анализа исходника Atlas.
import { readFileSync } from 'node:fs';
export function readGlb(path) {
  const b = readFileSync(path);
  const jl = b.readUInt32LE(12); const j = JSON.parse(b.slice(20, 20 + jl).toString());
  const binOff = 20 + jl + 8;
  const acc = (i) => {
    const a = j.accessors[i], bv = j.bufferViews[a.bufferView];
    const off = binOff + (bv.byteOffset || 0) + (a.byteOffset || 0);
    const n = a.count * ({ SCALAR: 1, VEC2: 2, VEC3: 3, VEC4: 4, MAT4: 16 }[a.type]);
    const C = { 5126: Float32Array, 5125: Uint32Array, 5123: Uint16Array, 5121: Uint8Array, 5122: Int16Array, 5120: Int8Array }[a.componentType];
    const out = new C(n); const src = new C(b.buffer.slice(b.byteOffset + off, b.byteOffset + off + n * C.BYTES_PER_ELEMENT)); out.set(src); return out;
  };
  return { json: j, acc };
}
