// Сетки расстояний и извлечение поверхности (surface nets) для одежды Atlas. Без зависимостей.

export function makeGrid(min, max, h) {
  const nx = Math.ceil((max[0] - min[0]) / h) + 1, ny = Math.ceil((max[1] - min[1]) / h) + 1, nz = Math.ceil((max[2] - min[2]) / h) + 1;
  return { min, h, nx, ny, nz, n: nx * ny * nz };
}
export const gIdx = (g, i, j, k) => i + g.nx * (j + g.ny * k);
export const gPos = (g, i, j, k) => [g.min[0] + i * g.h, g.min[1] + j * g.h, g.min[2] + k * g.h];

// Внутри/снаружи замкнутой сетки: чётность пересечений луча вдоль +X для каждой строки (y, z) сетки.
export function insideGrid(g, P, T) {
  const rows = Array.from({ length: g.ny * g.nz }, () => null);
  const ey = 1.37e-7, ez = 2.11e-7; // сдвиг лучей, чтобы не попадать ровно в вершины/рёбра
  for (let f = 0; f < T.length; f += 3) {
    const a = T[f] * 3, b = T[f + 1] * 3, c = T[f + 2] * 3;
    const y0 = Math.min(P[a + 1], P[b + 1], P[c + 1]), y1 = Math.max(P[a + 1], P[b + 1], P[c + 1]);
    const z0 = Math.min(P[a + 2], P[b + 2], P[c + 2]), z1 = Math.max(P[a + 2], P[b + 2], P[c + 2]);
    const j0 = Math.max(0, Math.ceil((y0 - g.min[1]) / g.h)), j1 = Math.min(g.ny - 1, Math.floor((y1 - g.min[1]) / g.h));
    const k0 = Math.max(0, Math.ceil((z0 - g.min[2]) / g.h)), k1 = Math.min(g.nz - 1, Math.floor((z1 - g.min[2]) / g.h));
    if (j0 > j1 || k0 > k1) continue;
    const ay = P[a + 1], az = P[a + 2], by = P[b + 1], bz = P[b + 2], cy = P[c + 1], cz = P[c + 2];
    const det = (by - ay) * (cz - az) - (cy - ay) * (bz - az);
    if (Math.abs(det) < 1e-18) continue;
    for (let k = k0; k <= k1; k++) for (let j = j0; j <= j1; j++) {
      const y = g.min[1] + j * g.h + ey, z = g.min[2] + k * g.h + ez;
      const u = ((y - ay) * (cz - az) - (cy - ay) * (z - az)) / det;
      const v = ((by - ay) * (z - az) - (y - ay) * (bz - az)) / det;
      if (u < 0 || v < 0 || u + v > 1) continue;
      const x = P[a] + u * (P[b] - P[a]) + v * (P[c] - P[a]);
      const r = j + g.ny * k; (rows[r] || (rows[r] = [])).push(x);
    }
  }
  const IN = new Uint8Array(g.n);
  for (let k = 0; k < g.nz; k++) for (let j = 0; j < g.ny; j++) {
    const xs = rows[j + g.ny * k]; if (!xs) continue; xs.sort((p, q) => p - q);
    for (let s = 0; s + 1 < xs.length; s += 2) {
      const i0 = Math.max(0, Math.ceil((xs[s] - g.min[0]) / g.h)), i1 = Math.min(g.nx - 1, Math.floor((xs[s + 1] - g.min[0]) / g.h));
      for (let i = i0; i <= i1; i++) IN[gIdx(g, i, j, k)] = 1;
    }
  }
  return IN;
}

// Векторное расстояние до облака точек (двухпроходная развёртка по 13 соседям, 2 раунда).
// Возвращает { D: Float32Array (м, до band), S: Int32Array индекс ближайшей точки или -1 }
export function distField(g, pts, band) {
  const D = new Float32Array(g.n).fill(band), S = new Int32Array(g.n).fill(-1);
  const np = pts.length / 3;
  for (let p = 0; p < np; p++) {
    const x = pts[p * 3], y = pts[p * 3 + 1], z = pts[p * 3 + 2];
    const fi = (x - g.min[0]) / g.h, fj = (y - g.min[1]) / g.h, fk = (z - g.min[2]) / g.h;
    const i0 = Math.floor(fi), j0 = Math.floor(fj), k0 = Math.floor(fk);
    for (let dk = -1; dk <= 2; dk++) for (let dj = -1; dj <= 2; dj++) for (let di = -1; di <= 2; di++) {
      const i = i0 + di, j = j0 + dj, k = k0 + dk; if (i < 0 || j < 0 || k < 0 || i >= g.nx || j >= g.ny || k >= g.nz) continue;
      const q = gIdx(g, i, j, k); const d = Math.hypot(g.min[0] + i * g.h - x, g.min[1] + j * g.h - y, g.min[2] + k * g.h - z);
      if (d < D[q]) { D[q] = d; S[q] = p; }
    }
  }
  const off = [];
  for (let dk = -1; dk <= 1; dk++) for (let dj = -1; dj <= 1; dj++) for (let di = -1; di <= 1; di++) {
    if (dk < 0 || (dk === 0 && dj < 0) || (dk === 0 && dj === 0 && di < 0)) off.push([di, dj, dk]);
  }
  const sweep = (dir) => {
    const ks = dir > 0 ? [0, g.nz, 1] : [g.nz - 1, -1, -1], js = dir > 0 ? [0, g.ny, 1] : [g.ny - 1, -1, -1], is = dir > 0 ? [0, g.nx, 1] : [g.nx - 1, -1, -1];
    const O = off.map(([a, b, c]) => [a * dir, b * dir, c * dir]);
    for (let k = ks[0]; k !== ks[1]; k += ks[2]) for (let j = js[0]; j !== js[1]; j += js[2]) for (let i = is[0]; i !== is[1]; i += is[2]) {
      const q = gIdx(g, i, j, k); const x = g.min[0] + i * g.h, y = g.min[1] + j * g.h, z = g.min[2] + k * g.h;
      let best = D[q], bs = S[q];
      for (const [di, dj, dk] of O) {
        const ii = i + di, jj = j + dj, kk = k + dk; if (ii < 0 || jj < 0 || kk < 0 || ii >= g.nx || jj >= g.ny || kk >= g.nz) continue;
        const s = S[gIdx(g, ii, jj, kk)]; if (s < 0 || s === bs) continue;
        const d = Math.hypot(pts[s * 3] - x, pts[s * 3 + 1] - y, pts[s * 3 + 2] - z);
        if (d < best) { best = d; bs = s; }
      }
      if (bs !== S[q] && best < band) { D[q] = best; S[q] = bs; }
    }
  };
  for (let r = 0; r < 2; r++) { sweep(1); sweep(-1); }
  return { D, S };
}

// Трилинейная выборка поля и градиент
export function sample(g, F, p) {
  let fi = (p[0] - g.min[0]) / g.h, fj = (p[1] - g.min[1]) / g.h, fk = (p[2] - g.min[2]) / g.h;
  fi = Math.min(Math.max(fi, 0), g.nx - 1.001); fj = Math.min(Math.max(fj, 0), g.ny - 1.001); fk = Math.min(Math.max(fk, 0), g.nz - 1.001);
  const i = Math.floor(fi), j = Math.floor(fj), k = Math.floor(fk), u = fi - i, v = fj - j, w = fk - k;
  const c = (a, b, cc) => F[gIdx(g, i + a, j + b, k + cc)];
  const x00 = c(0, 0, 0) * (1 - u) + c(1, 0, 0) * u, x10 = c(0, 1, 0) * (1 - u) + c(1, 1, 0) * u;
  const x01 = c(0, 0, 1) * (1 - u) + c(1, 0, 1) * u, x11 = c(0, 1, 1) * (1 - u) + c(1, 1, 1) * u;
  return (x00 * (1 - v) + x10 * v) * (1 - w) + (x01 * (1 - v) + x11 * v) * w;
}
export function grad(g, F, p) {
  const e = g.h * 0.5;
  return [sample(g, F, [p[0] + e, p[1], p[2]]) - sample(g, F, [p[0] - e, p[1], p[2]]),
    sample(g, F, [p[0], p[1] + e, p[2]]) - sample(g, F, [p[0], p[1] - e, p[2]]),
    sample(g, F, [p[0], p[1], p[2] + e]) - sample(g, F, [p[0], p[1], p[2] - e])].map((v) => v / (2 * e));
}

// Surface nets: F < 0 внутри. Возвращает { P: Float64Array, T: Uint32Array } (нормали наружу).
export function surfaceNets(g, F) {
  const { nx, ny, nz } = g;
  const vid = new Int32Array((nx - 1) * (ny - 1) * (nz - 1)).fill(-1);
  const cIdx = (i, j, k) => i + (nx - 1) * (j + (ny - 1) * k);
  const P = [];
  const E = [[0, 1], [2, 3], [4, 5], [6, 7], [0, 2], [1, 3], [4, 6], [5, 7], [0, 4], [1, 5], [2, 6], [3, 7]];
  const C = [[0, 0, 0], [1, 0, 0], [0, 1, 0], [1, 1, 0], [0, 0, 1], [1, 0, 1], [0, 1, 1], [1, 1, 1]];
  const val = new Float64Array(8);
  for (let k = 0; k < nz - 1; k++) for (let j = 0; j < ny - 1; j++) for (let i = 0; i < nx - 1; i++) {
    let neg = 0;
    for (let c = 0; c < 8; c++) { val[c] = F[gIdx(g, i + C[c][0], j + C[c][1], k + C[c][2])]; if (val[c] < 0) neg++; }
    if (neg === 0 || neg === 8) continue;
    let sx = 0, sy = 0, sz = 0, cnt = 0;
    for (const [a, b] of E) {
      if ((val[a] < 0) === (val[b] < 0)) continue;
      const t = val[a] / (val[a] - val[b]);
      sx += C[a][0] + t * (C[b][0] - C[a][0]); sy += C[a][1] + t * (C[b][1] - C[a][1]); sz += C[a][2] + t * (C[b][2] - C[a][2]); cnt++;
    }
    vid[cIdx(i, j, k)] = P.length / 3;
    P.push(g.min[0] + (i + sx / cnt) * g.h, g.min[1] + (j + sy / cnt) * g.h, g.min[2] + (k + sz / cnt) * g.h);
  }
  const T = [];
  const quad = (a, b, c, d, flip) => {
    if (a < 0 || b < 0 || c < 0 || d < 0) return;
    if (flip) { const t = b; b = d; d = t; }
    // делим по более короткой диагонали
    const dac = Math.hypot(P[a * 3] - P[c * 3], P[a * 3 + 1] - P[c * 3 + 1], P[a * 3 + 2] - P[c * 3 + 2]);
    const dbd = Math.hypot(P[b * 3] - P[d * 3], P[b * 3 + 1] - P[d * 3 + 1], P[b * 3 + 2] - P[d * 3 + 2]);
    if (dac <= dbd) T.push(a, b, c, a, c, d); else T.push(a, b, d, b, c, d);
  };
  for (let k = 1; k < nz - 1; k++) for (let j = 1; j < ny - 1; j++) for (let i = 0; i < nx - 1; i++) { // рёбра вдоль X
    const v0 = F[gIdx(g, i, j, k)], v1 = F[gIdx(g, i + 1, j, k)]; if ((v0 < 0) === (v1 < 0)) continue;
    quad(vid[cIdx(i, j - 1, k - 1)], vid[cIdx(i, j, k - 1)], vid[cIdx(i, j, k)], vid[cIdx(i, j - 1, k)], v0 >= 0);
  }
  for (let k = 1; k < nz - 1; k++) for (let j = 0; j < ny - 1; j++) for (let i = 1; i < nx - 1; i++) { // вдоль Y
    const v0 = F[gIdx(g, i, j, k)], v1 = F[gIdx(g, i, j + 1, k)]; if ((v0 < 0) === (v1 < 0)) continue;
    quad(vid[cIdx(i - 1, j, k - 1)], vid[cIdx(i - 1, j, k)], vid[cIdx(i, j, k)], vid[cIdx(i, j, k - 1)], v0 >= 0);
  }
  for (let k = 0; k < nz - 1; k++) for (let j = 1; j < ny - 1; j++) for (let i = 1; i < nx - 1; i++) { // вдоль Z
    const v0 = F[gIdx(g, i, j, k)], v1 = F[gIdx(g, i, j, k + 1)]; if ((v0 < 0) === (v1 < 0)) continue;
    quad(vid[cIdx(i - 1, j - 1, k)], vid[cIdx(i, j - 1, k)], vid[cIdx(i, j, k)], vid[cIdx(i - 1, j, k)], v0 >= 0);
  }
  // уточнение: шаг Ньютона к нулевому уровню (трилинейно)
  const out = Float64Array.from(P);
  for (let v = 0; v < out.length / 3; v++) {
    const p = [out[v * 3], out[v * 3 + 1], out[v * 3 + 2]];
    for (let it = 0; it < 2; it++) {
      const f = sample(g, F, p), gr = grad(g, F, p), l2 = gr[0] ** 2 + gr[1] ** 2 + gr[2] ** 2; if (l2 < 1e-8) break;
      const s = Math.max(-g.h * 0.5, Math.min(g.h * 0.5, f / l2 * Math.sqrt(l2))) / Math.sqrt(l2);
      p[0] -= gr[0] * s; p[1] -= gr[1] * s; p[2] -= gr[2] * s;
    }
    out[v * 3] = p[0]; out[v * 3 + 1] = p[1]; out[v * 3 + 2] = p[2];
  }
  return { P: out, T: Uint32Array.from(T) };
}

// Оставить только самую большую связную компоненту (по треугольникам)
export function largestComponent(m, keepMin = 0) {
  const n = m.P.length / 3, par = Int32Array.from({ length: n }, (_, i) => i);
  const find = (x) => { while (par[x] !== x) { par[x] = par[par[x]]; x = par[x]; } return x; };
  for (let f = 0; f < m.T.length; f += 3) { const a = find(m.T[f]), b = find(m.T[f + 1]), c = find(m.T[f + 2]); par[b] = a; par[find(c)] = a; }
  const cnt = new Map(); for (let f = 0; f < m.T.length; f += 3) { const r = find(m.T[f]); cnt.set(r, (cnt.get(r) || 0) + 1); }
  let best = -1, bc = 0; for (const [r, c] of cnt) if (c > bc) { bc = c; best = r; }
  const keep = new Set([best]); if (keepMin) for (const [r, c] of cnt) if (c >= keepMin) keep.add(r);
  const T = []; for (let f = 0; f < m.T.length; f += 3) if (keep.has(find(m.T[f]))) T.push(m.T[f], m.T[f + 1], m.T[f + 2]);
  return compact({ P: m.P, T: Uint32Array.from(T) });
}
export function compact(m) {
  const n = m.P.length / 3, map = new Int32Array(n).fill(-1); let k = 0;
  const T = new Uint32Array(m.T.length);
  for (let i = 0; i < m.T.length; i++) { const v = m.T[i]; if (map[v] < 0) map[v] = k++; T[i] = map[v]; }
  const P = new Float64Array(k * 3); for (let v = 0; v < n; v++) if (map[v] >= 0) P.set([m.P[v * 3], m.P[v * 3 + 1], m.P[v * 3 + 2]], map[v] * 3);
  return { P, T, map };
}
// Сглаживание Таубина (без усадки)
export function taubin(m, iters = 4, lam = 0.5, mu = -0.53, fixed = null) {
  const n = m.P.length / 3, nb = Array.from({ length: n }, () => new Set());
  for (let f = 0; f < m.T.length; f += 3) for (let k = 0; k < 3; k++) { const a = m.T[f + k], b = m.T[f + (k + 1) % 3]; nb[a].add(b); nb[b].add(a); }
  const P = m.P, tmp = new Float64Array(P.length);
  for (let it = 0; it < iters * 2; it++) {
    const f = it % 2 ? mu : lam;
    for (let v = 0; v < n; v++) {
      if (fixed && fixed[v]) { tmp[v * 3] = P[v * 3]; tmp[v * 3 + 1] = P[v * 3 + 1]; tmp[v * 3 + 2] = P[v * 3 + 2]; continue; }
      let sx = 0, sy = 0, sz = 0; for (const w of nb[v]) { sx += P[w * 3]; sy += P[w * 3 + 1]; sz += P[w * 3 + 2]; }
      const c = nb[v].size || 1;
      tmp[v * 3] = P[v * 3] + f * (sx / c - P[v * 3]); tmp[v * 3 + 1] = P[v * 3 + 1] + f * (sy / c - P[v * 3 + 1]); tmp[v * 3 + 2] = P[v * 3 + 2] + f * (sz / c - P[v * 3 + 2]);
    }
    P.set(tmp);
  }
  return m;
}
export function vertexNormals(m) {
  const n = m.P.length / 3, N = new Float64Array(n * 3), P = m.P;
  for (let f = 0; f < m.T.length; f += 3) {
    const a = m.T[f], b = m.T[f + 1], c = m.T[f + 2];
    const ux = P[b * 3] - P[a * 3], uy = P[b * 3 + 1] - P[a * 3 + 1], uz = P[b * 3 + 2] - P[a * 3 + 2];
    const vx = P[c * 3] - P[a * 3], vy = P[c * 3 + 1] - P[a * 3 + 1], vz = P[c * 3 + 2] - P[a * 3 + 2];
    const nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx; // вес = площадь
    for (const v of [a, b, c]) { N[v * 3] += nx; N[v * 3 + 1] += ny; N[v * 3 + 2] += nz; }
  }
  for (let v = 0; v < n; v++) { const l = Math.hypot(N[v * 3], N[v * 3 + 1], N[v * 3 + 2]) || 1; N[v * 3] /= l; N[v * 3 + 1] /= l; N[v * 3 + 2] /= l; }
  return N;
}

// Размытие поля (разделимый бокс-фильтр, passes раз): ткань перекрывает мелкие впадины тела (рельеф груди, пресса, ложбину спины)
export function blurField(g, F, r, passes = 2) {
  let A = Float32Array.from(F), B = new Float32Array(F.length);
  const dims = [[1, g.nx], [g.nx, g.ny], [g.nx * g.ny, g.nz]];
  for (let p = 0; p < passes; p++) for (const [stride, len] of dims) {
    for (let q = 0; q < A.length; q++) {
      const i = Math.floor(q / stride) % len; let s = 0, c = 0;
      for (let d = -r; d <= r; d++) { const ii = i + d; if (ii < 0 || ii >= len) continue; s += A[q + d * stride]; c++; }
      B[q] = s / c;
    }
    const t = A; A = B; B = t;
  }
  return A;
}
