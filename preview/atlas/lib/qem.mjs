// Прореживание сетки по квадрикам ошибки (Garland–Heckbert), без зависимостей.
// simplify(P, T, target) → { P, T }   P: Float64Array(n*3), T: Uint32Array(m*3)
// Границы (дыры) сохраняются (плоскости-ограничители вдоль граничных рёбер), сгибы нормалей запрещены,
// условие связности (link condition) не даёт сетке стать немногообразной.

class Heap {
  constructor() { this.c = []; this.a = []; this.b = []; this.s = []; }
  get size() { return this.c.length; }
  push(cost, a, b, stamp) {
    const { c } = this; let i = c.length;
    c.push(cost); this.a.push(a); this.b.push(b); this.s.push(stamp);
    while (i > 0) { const p = (i - 1) >> 1; if (c[p] <= c[i]) break; this.swap(i, p); i = p; }
  }
  swap(i, j) {
    for (const k of ['c', 'a', 'b', 's']) { const x = this[k], t = x[i]; x[i] = x[j]; x[j] = t; }
  }
  pop() {
    const { c } = this; const top = [c[0], this.a[0], this.b[0], this.s[0]];
    const last = c.length - 1;
    if (last > 0) { this.swap(0, last); }
    c.pop(); this.a.pop(); this.b.pop(); this.s.pop();
    let i = 0; const n = c.length;
    for (;;) { const l = 2 * i + 1, r = l + 1; let m = i; if (l < n && c[l] < c[m]) m = l; if (r < n && c[r] < c[m]) m = r; if (m === i) break; this.swap(i, m); i = m; }
    return top;
  }
}

function addPlane(Q, o, a, b, c, d, w) {
  Q[o] += w * a * a; Q[o + 1] += w * a * b; Q[o + 2] += w * a * c; Q[o + 3] += w * a * d;
  Q[o + 4] += w * b * b; Q[o + 5] += w * b * c; Q[o + 6] += w * b * d;
  Q[o + 7] += w * c * c; Q[o + 8] += w * c * d; Q[o + 9] += w * d * d;
}
function qErr(q, x, y, z) {
  return q[0] * x * x + 2 * q[1] * x * y + 2 * q[2] * x * z + 2 * q[3] * x + q[4] * y * y + 2 * q[5] * y * z + 2 * q[6] * y + q[7] * z * z + 2 * q[8] * z + q[9];
}

export function simplify(Pin, Tin, target, opt = {}) {
  const n = Pin.length / 3; let m = Tin.length / 3;
  const P = Float64Array.from(Pin), T = Uint32Array.from(Tin);
  const alive = new Uint8Array(m).fill(1), valive = new Uint8Array(n).fill(1), stamp = new Uint32Array(n);
  const Q = new Float64Array(n * 10);
  const VF = Array.from({ length: n }, () => []);
  const bndW = opt.boundaryWeight ?? 1000;
  const maxEdge = opt.maxEdge ?? Infinity; // не делать рёбра длиннее (м)
  for (let f = 0; f < m; f++) {
    const a = T[f * 3], b = T[f * 3 + 1], c = T[f * 3 + 2];
    VF[a].push(f); VF[b].push(f); VF[c].push(f);
    const ux = P[b * 3] - P[a * 3], uy = P[b * 3 + 1] - P[a * 3 + 1], uz = P[b * 3 + 2] - P[a * 3 + 2];
    const vx = P[c * 3] - P[a * 3], vy = P[c * 3 + 1] - P[a * 3 + 1], vz = P[c * 3 + 2] - P[a * 3 + 2];
    let nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx; const l = Math.hypot(nx, ny, nz);
    if (l < 1e-20) continue; nx /= l; ny /= l; nz /= l; const d = -(nx * P[a * 3] + ny * P[a * 3 + 1] + nz * P[a * 3 + 2]);
    const w = l / 2;
    for (const v of [a, b, c]) addPlane(Q, v * 10, nx, ny, nz, d, w);
  }
  // граничные рёбра
  const edgeCount = new Map();
  const ek = (a, b) => (a < b ? a * n + b : b * n + a);
  for (let f = 0; f < m; f++) for (let k = 0; k < 3; k++) { const a = T[f * 3 + k], b = T[f * 3 + (k + 1) % 3]; const key = ek(a, b); edgeCount.set(key, (edgeCount.get(key) || 0) + 1); }
  const isB = new Uint8Array(n);
  for (let f = 0; f < m; f++) for (let k = 0; k < 3; k++) {
    const a = T[f * 3 + k], b = T[f * 3 + (k + 1) % 3]; if (edgeCount.get(ek(a, b)) !== 1) continue;
    isB[a] = isB[b] = 1;
    const c = T[f * 3 + (k + 2) % 3];
    const ex = P[b * 3] - P[a * 3], ey = P[b * 3 + 1] - P[a * 3 + 1], ez = P[b * 3 + 2] - P[a * 3 + 2];
    const ux = P[c * 3] - P[a * 3], uy = P[c * 3 + 1] - P[a * 3 + 1], uz = P[c * 3 + 2] - P[a * 3 + 2];
    let fx = ey * uz - ez * uy, fy = ez * ux - ex * uz, fz = ex * uy - ey * ux; // нормаль грани
    let px = fy * ez - fz * ey, py = fz * ex - fx * ez, pz = fx * ey - fy * ex; // перпендикуляр к ребру в плоскости
    const l = Math.hypot(px, py, pz); if (l < 1e-20) continue; px /= l; py /= l; pz /= l;
    const d = -(px * P[a * 3] + py * P[a * 3 + 1] + pz * P[a * 3 + 2]); const w = bndW * Math.hypot(ex, ey, ez) ** 2;
    addPlane(Q, a * 10, px, py, pz, d, w); addPlane(Q, b * 10, px, py, pz, d, w);
  }
  const lockB = opt.lockBoundary !== false;
  const qs = new Float64Array(10), out = [0, 0, 0];
  function best(a, b) {
    for (let i = 0; i < 10; i++) qs[i] = Q[a * 10 + i] + Q[b * 10 + i];
    // решить A x = -b
    const A00 = qs[0], A01 = qs[1], A02 = qs[2], A11 = qs[4], A12 = qs[5], A22 = qs[7];
    const det = A00 * (A11 * A22 - A12 * A12) - A01 * (A01 * A22 - A12 * A02) + A02 * (A01 * A12 - A11 * A02);
    let cost;
    if (Math.abs(det) > 1e-14 * Math.max(1e-30, (A00 + A11 + A22) ** 3) && !(lockB && (isB[a] || isB[b]))) {
      const b0 = -qs[3], b1 = -qs[6], b2 = -qs[8];
      const x = (b0 * (A11 * A22 - A12 * A12) - A01 * (b1 * A22 - A12 * b2) + A02 * (b1 * A12 - A11 * b2)) / det;
      const y = (A00 * (b1 * A22 - A12 * b2) - b0 * (A01 * A22 - A12 * A02) + A02 * (A01 * b2 - b1 * A02)) / det;
      const z = (A00 * (A11 * b2 - b1 * A12) - A01 * (A01 * b2 - b1 * A02) + b0 * (A01 * A12 - A11 * A02)) / det;
      // не уводить точку далеко от ребра
      const mx = (P[a * 3] + P[b * 3]) / 2, my = (P[a * 3 + 1] + P[b * 3 + 1]) / 2, mz = (P[a * 3 + 2] + P[b * 3 + 2]) / 2;
      const el = Math.hypot(P[a * 3] - P[b * 3], P[a * 3 + 1] - P[b * 3 + 1], P[a * 3 + 2] - P[b * 3 + 2]);
      if (Math.hypot(x - mx, y - my, z - mz) < el * 1.5) { out[0] = x; out[1] = y; out[2] = z; return Math.max(0, qErr(qs, x, y, z)); }
    }
    cost = Infinity;
    const cand = lockB && isB[a] && !isB[b] ? [a] : lockB && isB[b] && !isB[a] ? [b] : null;
    const pts = cand ? [[P[cand[0] * 3], P[cand[0] * 3 + 1], P[cand[0] * 3 + 2]]] : [
      [P[a * 3], P[a * 3 + 1], P[a * 3 + 2]], [P[b * 3], P[b * 3 + 1], P[b * 3 + 2]],
      [(P[a * 3] + P[b * 3]) / 2, (P[a * 3 + 1] + P[b * 3 + 1]) / 2, (P[a * 3 + 2] + P[b * 3 + 2]) / 2]];
    for (const p of pts) { const e = qErr(qs, p[0], p[1], p[2]); if (e < cost) { cost = e; out[0] = p[0]; out[1] = p[1]; out[2] = p[2]; } }
    return Math.max(0, cost);
  }
  const heap = new Heap();
  function pushEdge(a, b) {
    if (a === b) return;
    const el = Math.hypot(P[a * 3] - P[b * 3], P[a * 3 + 1] - P[b * 3 + 1], P[a * 3 + 2] - P[b * 3 + 2]);
    let c = best(a, b);
    if (el > maxEdge) c += 1e3 * (el - maxEdge);
    heap.push(c + 1e-12 * el, a, b, stamp[a] * 65536 + stamp[b]);
  }
  for (const key of edgeCount.keys()) { const a = Math.floor(key / n), b = key % n; pushEdge(a, b); }

  const nb = (v) => { const s = new Set(); for (const f of VF[v]) if (alive[f]) for (let k = 0; k < 3; k++) { const w = T[f * 3 + k]; if (w !== v) s.add(w); } return s; };
  function faceNormal(f, sub, x, y, z) {
    const i = [T[f * 3], T[f * 3 + 1], T[f * 3 + 2]].map((v) => (v === sub ? [x, y, z] : [P[v * 3], P[v * 3 + 1], P[v * 3 + 2]]));
    const u = [i[1][0] - i[0][0], i[1][1] - i[0][1], i[1][2] - i[0][2]], w = [i[2][0] - i[0][0], i[2][1] - i[0][1], i[2][2] - i[0][2]];
    return [u[1] * w[2] - u[2] * w[1], u[2] * w[0] - u[0] * w[2], u[0] * w[1] - u[1] * w[0]];
  }
  let faces = 0; for (let f = 0; f < m; f++) if (alive[f]) faces++;
  while (faces > target && heap.size) {
    const [cost, a, b, st] = heap.pop();
    if (!valive[a] || !valive[b] || st !== stamp[a] * 65536 + stamp[b]) continue;
    if (!isFinite(cost)) break;
    // проверка связности
    const na = nb(a), nbb = nb(b); let common = 0; for (const v of na) if (nbb.has(v)) common++;
    let shared = 0; for (const f of VF[a]) if (alive[f] && (T[f * 3] === b || T[f * 3 + 1] === b || T[f * 3 + 2] === b)) shared++;
    if (shared === 0 || common !== shared) continue;
    best(a, b); const x = out[0], y = out[1], z = out[2];
    // запрет переворота граней
    let bad = false;
    for (const [v, o] of [[a, b], [b, a]]) {
      for (const f of VF[v]) {
        if (!alive[f]) continue; if (T[f * 3] === o || T[f * 3 + 1] === o || T[f * 3 + 2] === o) continue;
        const n0 = faceNormal(f, -1), n1 = faceNormal(f, v, x, y, z);
        const l0 = Math.hypot(...n0), l1 = Math.hypot(...n1);
        if (l1 < 1e-14 || (n0[0] * n1[0] + n0[1] * n1[1] + n0[2] * n1[2]) < 0.25 * l0 * l1) { bad = true; break; }
      }
      if (bad) break;
    }
    if (bad) continue; // ребро снова попадёт в очередь, когда изменится соседняя вершина
    // схлопнуть a → b
    P[b * 3] = x; P[b * 3 + 1] = y; P[b * 3 + 2] = z;
    for (let i = 0; i < 10; i++) Q[b * 10 + i] += Q[a * 10 + i];
    isB[b] = isB[a] | isB[b];
    for (const f of VF[a]) {
      if (!alive[f]) continue;
      if (T[f * 3] === b || T[f * 3 + 1] === b || T[f * 3 + 2] === b) { alive[f] = 0; faces--; continue; }
      for (let k = 0; k < 3; k++) if (T[f * 3 + k] === a) T[f * 3 + k] = b;
      VF[b].push(f);
    }
    VF[b] = VF[b].filter((f) => alive[f]);
    valive[a] = 0; VF[a] = [];
    stamp[b]++;
    for (const v of nb(b)) pushEdge(b, v);
  }
  // упаковать
  const remap = new Int32Array(n).fill(-1); let nv = 0; const outT = [];
  for (let f = 0; f < m; f++) if (alive[f]) for (let k = 0; k < 3; k++) { const v = T[f * 3 + k]; if (remap[v] < 0) remap[v] = nv++; outT.push(remap[v]); }
  const outP = new Float64Array(nv * 3);
  for (let v = 0; v < n; v++) if (remap[v] >= 0) { outP[remap[v] * 3] = P[v * 3]; outP[remap[v] * 3 + 1] = P[v * 3 + 1]; outP[remap[v] * 3 + 2] = P[v * 3 + 2]; }
  return { P: outP, T: Uint32Array.from(outT) };
}
