import { readGlb } from './glbread.mjs';
const { json, acc } = readGlb(process.argv[2]);
const pr = json.meshes[0].primitives[0];
const P = acc(pr.attributes.POSITION); const n = P.length / 3;
// arm: x > 0.215 and y < 1.40 (без торса), до запястья
function pca(pts) {
  const c = [0, 0, 0]; pts.forEach((p) => { c[0] += p[0]; c[1] += p[1]; c[2] += p[2]; }); c.forEach((_, i) => c[i] /= pts.length);
  const C = [[0, 0, 0], [0, 0, 0], [0, 0, 0]];
  pts.forEach((p) => { const d = [p[0] - c[0], p[1] - c[1], p[2] - c[2]]; for (let i = 0; i < 3; i++) for (let j = 0; j < 3; j++) C[i][j] += d[i] * d[j]; });
  let v = [0.3, -0.9, 0.1]; for (let k = 0; k < 50; k++) { const w = [0, 1, 2].map((i) => C[i][0] * v[0] + C[i][1] * v[1] + C[i][2] * v[2]); const l = Math.hypot(...w); v = w.map((x) => x / l); }
  return { c, v };
}
const arm = []; for (let i = 0; i < n; i++) { const x = P[i * 3], y = P[i * 3 + 1], z = P[i * 3 + 2]; if (x > 0.24 && y < 1.36 && y > 1.0) arm.push([x, y, z]); }
const { c, v } = pca(arm); console.log('arm axis c', c.map((x) => x.toFixed(3)), 'v', v.map((x) => x.toFixed(3)), 'deg below horiz', (Math.asin(-v[1]) * 180 / Math.PI).toFixed(1));
// profile along axis
const all = []; for (let i = 0; i < n; i++) { const p = [P[i * 3], P[i * 3 + 1], P[i * 3 + 2]]; if (p[0] > 0.2) all.push(p); }
for (let t = -0.30; t <= 0.42; t += 0.02) {
  let r = [], cz = 0, cnt = 0, cx = [0, 0, 0];
  for (const p of all) { const d = [p[0] - c[0], p[1] - c[1], p[2] - c[2]]; const tt = d[0] * v[0] + d[1] * v[1] + d[2] * v[2]; if (Math.abs(tt - t) < 0.006) { const q = [d[0] - v[0] * tt, d[1] - v[1] * tt, d[2] - v[2] * tt]; r.push(Math.hypot(...q)); cx[0] += p[0]; cx[1] += p[1]; cx[2] += p[2]; cnt++; } }
  if (!cnt) continue; r.sort((a, b) => a - b);
  console.log(t.toFixed(2), 'pt', [c[0] + v[0] * t, c[1] + v[1] * t, c[2] + v[2] * t].map((x) => x.toFixed(3)).join(','), 'centroid', cx.map((x) => (x / cnt).toFixed(3)).join(','), 'rmed', r[r.length >> 1].toFixed(3), 'rmax', r[r.length - 1].toFixed(3), 'n', cnt);
}
// legs: centroid per y slice x>0
for (let y = 0.98; y >= 0; y -= 0.03) { let cx = [0, 0, 0], cnt = 0, zmin = 9, zmax = -9; for (let i = 0; i < n; i++) { const yy = P[i * 3 + 1]; if (Math.abs(yy - y) < 0.004 && P[i * 3] > 0.005 && P[i * 3] < 0.25) { cx[0] += P[i * 3]; cx[2] += P[i * 3 + 2]; cnt++; zmin = Math.min(zmin, P[i * 3 + 2]); zmax = Math.max(zmax, P[i * 3 + 2]); } } console.log('leg y', y.toFixed(2), 'cx', (cx[0] / cnt).toFixed(3), 'cz', (cx[2] / cnt).toFixed(3), 'z', zmin.toFixed(3), zmax.toFixed(3)); }
