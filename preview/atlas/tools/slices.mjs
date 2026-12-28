import { readGlb } from './glbread.mjs';
const { json, acc } = readGlb(process.argv[2]);
const pr = json.meshes[0].primitives[0];
const P = acc(pr.attributes.POSITION), I = acc(pr.indices);
const n = P.length / 3;
for (let y = 1.84; y >= 0; y -= 0.04) {
  const xs = [];
  for (let v = 0; v < n; v++) if (Math.abs(P[v * 3 + 1] - y) < 0.004) xs.push([P[v * 3], P[v * 3 + 2]]);
  xs.sort((a, b) => a[0] - b[0]);
  const segs = []; let s = null;
  for (const [x, z] of xs) { if (!s || x - s.x1 > 0.02) { s = { x0: x, x1: x, z0: z, z1: z }; segs.push(s); } else { s.x1 = x; s.z0 = Math.min(s.z0, z); s.z1 = Math.max(s.z1, z); } }
  console.log(y.toFixed(2), segs.map((s) => `[x ${s.x0.toFixed(3)}..${s.x1.toFixed(3)} z ${s.z0.toFixed(3)}..${s.z1.toFixed(3)}]`).join(' '));
}
// граничные рёбра (дыры)
const E = new Map();
for (let t = 0; t < I.length; t += 3) for (let k = 0; k < 3; k++) { const a = I[t + k], b = I[t + (k + 1) % 3]; const key = a < b ? a * 1e6 + b : b * 1e6 + a; E.set(key, (E.get(key) || 0) + 1); }
let bnd = 0, nm = 0; for (const c of E.values()) { if (c === 1) bnd++; if (c > 2) nm++; }
console.log('verts', n, 'tris', I.length / 3, 'boundary edges', bnd, 'nonmanifold', nm);
