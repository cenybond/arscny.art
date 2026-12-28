// Сборка чёрного манекена с ригом и тремя клипами (fall, land, panic).
// Без Blender и без чужих ассетов: тело = гладкое объединение примитивов (SDF),
// поверхность = surface nets, веса костей по расстоянию до примитивов кости,
// анимации = процедурные позы, выборка по фазе / времени клипа.
// Выход: man.glb (сетка 8.5 мм, без сжатия) и man-web.glb (сетка 10.5 мм, KHR_mesh_quantization).
// Запуск: node preview/figure/build-figure.mjs          (сборка + проверки)
//         node preview/figure/build-figure.mjs --keys   (ещё печать опорных точек ключей land)
import { writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const DIR = dirname(fileURLToPath(import.meta.url));
const OUT = join(DIR, 'man.glb');
const OUT_WEB = join(DIR, 'man-web.glb');
const VOX = 0.0085; // шаг сетки полной версии, м
const VOX_WEB = 0.0105; // шаг сетки для сайта
const ARGS = new Set(process.argv.slice(2));

// ---------- векторы ----------
const add = (a, b) => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const mul = (a, s) => [a[0] * s, a[1] * s, a[2] * s];
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const len = (a) => Math.hypot(a[0], a[1], a[2]);
const norm = (a) => mul(a, 1 / (len(a) || 1));
const D2R = Math.PI / 180;

// ---------- скелет (бинд-поза, метры, лицом к +Z, левая сторона = +X) ----------
const A = 50 * D2R; // руки опущены на 50° ниже горизонтали (A-поза)
const dL = [Math.cos(A), -Math.sin(A), 0];
const J = {};
J.Hips = [0, 0.95, 0];
J.Spine = [0, 1.04, 0];
J.Chest = [0, 1.22, 0];
J.Neck = [0, 1.45, -0.012];
J.Head = [0, 1.56, 0];
J.L_Shoulder = [0.03, 1.425, -0.012];
J.L_UpperArm = [0.185, 1.405, -0.01];
J.L_ForeArm = add(J.L_UpperArm, mul(dL, 0.29));
J.L_Hand = add(J.L_ForeArm, mul(dL, 0.255));
J.L_UpLeg = [0.098, 0.93, 0.0];
J.L_Leg = [0.102, 0.505, 0.012];
J.L_Foot = [0.104, 0.088, -0.012];
for (const k of Object.keys(J)) if (k.startsWith('L_')) { const p = J[k]; J['R_' + k.slice(2)] = [-p[0], p[1], p[2]]; }
const PARENT = {
  Hips: null, Spine: 'Hips', Chest: 'Spine', Neck: 'Chest', Head: 'Neck',
  L_Shoulder: 'Chest', L_UpperArm: 'L_Shoulder', L_ForeArm: 'L_UpperArm', L_Hand: 'L_ForeArm',
  L_UpLeg: 'Hips', L_Leg: 'L_UpLeg', L_Foot: 'L_Leg',
};
for (const k of Object.keys(PARENT)) if (k.startsWith('L_')) { const p = PARENT[k]; PARENT['R_' + k.slice(2)] = p.startsWith('L_') ? 'R_' + p.slice(2) : p; }
const BONES = ['Hips', 'Spine', 'Chest', 'Neck', 'Head',
  'L_Shoulder', 'L_UpperArm', 'L_ForeArm', 'L_Hand', 'R_Shoulder', 'R_UpperArm', 'R_ForeArm', 'R_Hand',
  'L_UpLeg', 'L_Leg', 'L_Foot', 'R_UpLeg', 'R_Leg', 'R_Foot'];
const BI = Object.fromEntries(BONES.map((b, i) => [b, i]));

// ---------- примитивы SDF ----------
function roundCone(a, b, r1, r2) {
  const ba = sub(b, a), l2 = dot(ba, ba), rr = r1 - r2, a2 = l2 - rr * rr, il2 = 1 / l2;
  return (p) => {
    const pa = sub(p, a), y = dot(pa, ba), z = y - l2;
    const xv = sub(mul(pa, l2), mul(ba, y)), x2 = dot(xv, xv), y2 = y * y * l2, z2 = z * z * l2;
    const k = Math.sign(rr) * rr * rr * x2;
    if (Math.sign(z) * a2 * z2 > k) return Math.sqrt(x2 + z2) * il2 - r2;
    if (Math.sign(y) * a2 * y2 < k) return Math.sqrt(x2 + y2) * il2 - r1;
    return (Math.sqrt(x2 * a2 * il2) + y * rr) * il2 - r1;
  };
}
// эллипсоид с осями u,v,w (ортонормированные) и радиусами r
function ellipsoid(c, r, u = [1, 0, 0], v = [0, 1, 0], w = [0, 0, 1]) {
  return (p) => {
    const q = sub(p, c), x = dot(q, u) / r[0], y = dot(q, v) / r[1], z = dot(q, w) / r[2];
    const k0 = Math.hypot(x, y, z), k1 = Math.hypot(x / r[0], y / r[1], z / r[2]);
    return k1 === 0 ? -Math.min(...r) : k0 * (k0 - 1) / k1;
  };
}
function smin(a, b, k) { const h = Math.max(k - Math.abs(a - b), 0) / k; return Math.min(a, b) - h * h * k * 0.25; }

const PRIMS = []; // {bone, f, box:[min,max]}
const CORE = new Set(['Hips', 'Spine', 'Chest', 'L_Shoulder', 'R_Shoulder']);
const HEADG = new Set(['Neck', 'Head']);
function prim(bone, f) { PRIMS.push({ bone, f, g: CORE.has(bone) ? 0 : HEADG.has(bone) ? 1 : 2 }); }
function side(fn) { fn('L_', 1); fn('R_', -1); }

// торс
prim('Hips', ellipsoid([0, 0.955, -0.005], [0.165, 0.115, 0.105]), [0, 0.955, 0], 0.2);
prim('Hips', ellipsoid([0, 0.93, -0.045], [0.15, 0.09, 0.08]), [0, 0.93, -0.04], 0.2); // ягодицы
prim('Spine', ellipsoid([0, 1.105, 0.004], [0.15, 0.14, 0.1]), [0, 1.1, 0], 0.18);
prim('Chest', ellipsoid([0, 1.30, -0.004], [0.168, 0.155, 0.108]), [0, 1.3, 0], 0.2);
prim('Chest', ellipsoid([0, 1.36, 0.02], [0.15, 0.09, 0.09]), [0, 1.36, 0.02], 0.18); // грудные
prim('Neck', roundCone([0, 1.42, -0.015], [0, 1.6, 0.0], 0.056, 0.048), [0, 1.5, 0], 0.15);
prim('Head', ellipsoid([0, 1.675, 0.008], [0.082, 0.108, 0.098]), [0, 1.675, 0], 0.14);
prim('Head', ellipsoid([0, 1.615, 0.04], [0.066, 0.058, 0.064]), [0, 1.615, 0.04], 0.1); // челюсть
side((S, s) => {
  const X = (p) => [p[0] * s, p[1], p[2]];
  const d = [dL[0] * s, dL[1], 0];
  prim(S + 'Shoulder', roundCone(X([0.02, 1.43, -0.02]), X([0.165, 1.415, -0.012]), 0.06, 0.052), X([0.1, 1.42, 0]), 0.15);
  // дельта
  prim(S + 'UpperArm', ellipsoid(X([0.2, 1.39, -0.006]), [0.062, 0.075, 0.06], norm([0.4 * s, -0.9, 0]), norm([0.9 * s, 0.4, 0]).map((v, i) => i === 0 ? v : v), [0, 0, 1]), X([0.2, 1.39, 0]), 0.1);
  const S0 = J[S + 'UpperArm'], E = J[S + 'ForeArm'], W = J[S + 'Hand'];
  prim(S + 'UpperArm', roundCone(S0, E, 0.054, 0.041), mul(add(S0, E), 0.5), 0.2);
  prim(S + 'ForeArm', roundCone(E, add(W, mul(d, -0.01)), 0.043, 0.029), mul(add(E, W), 0.5), 0.2);
  prim(S + 'ForeArm', ellipsoid(add(E, mul(d, 0.07)), [0.075, 0.042, 0.04], d, [-d[1], d[0], 0], [0, 0, 1]), add(E, mul(d, 0.07)), 0.1);
  // кисть-варежка: длина по d, ширина по Z, толщина по нормали в плоскости XY
  const n = [-d[1] * s, d[0] * s, 0];
  const hc = add(W, mul(d, 0.075));
  prim(S + 'Hand', ellipsoid(hc, [0.088, 0.027, 0.05], d, norm(cross([0, 0, 1], d)), [0, 0, 1]), hc, 0.11);
  prim(S + 'Hand', roundCone(add(W, mul(d, 0.02)), add(add(W, mul(d, 0.075)), [0, 0, 0.05]), 0.018, 0.013), add(W, mul(d, 0.04)), 0.1); // большой палец
  void n;
  const H = J[S + 'UpLeg'], K = J[S + 'Leg'], F = J[S + 'Foot'];
  prim(S + 'UpLeg', roundCone(add(H, [0, 0.02, 0]), K, 0.088, 0.054), mul(add(H, K), 0.5), 0.3);
  prim(S + 'Leg', roundCone(K, F, 0.05, 0.034), mul(add(K, F), 0.5), 0.3);
  prim(S + 'Leg', ellipsoid(X([0.104, 0.37, -0.022]), [0.046, 0.11, 0.045]), X([0.1, 0.37, 0]), 0.15); // икра
  prim(S + 'Foot', roundCone(X([0.104, 0.042, -0.045]), X([0.106, 0.026, 0.155]), 0.042, 0.026), X([0.1, 0.04, 0.05]), 0.2);
  prim(S + 'Foot', ellipsoid(X([0.104, 0.07, 0.0]), [0.04, 0.045, 0.05]), X([0.1, 0.07, 0]), 0.1);
});

// торс сливается мягко (k 0.07), голова с шеей (0.04), конечности почти жёстко (0.02), потом всё вместе
const GK = [0.07, 0.04, 0.018];
function sdf(p) {
  const g = [1e9, 1e9, 1e9];
  for (const q of PRIMS) g[q.g] = smin(g[q.g], q.f(p), GK[q.g]);
  return smin(smin(g[0], g[1], 0.035), g[2], 0.03);
}
function boneDist(p) {
  const out = new Float64Array(BONES.length).fill(1e9);
  for (const q of PRIMS) { const b = BI[q.bone]; const v = q.f(p); if (v < out[b]) out[b] = v; }
  return out;
}

const PRIM_BY_BONE = BONES.map(() => []);
PRIMS.forEach((q) => PRIM_BY_BONE[BI[q.bone]].push(q.f));

// ---------- сетка и surface nets (шаг vox) ----------
function buildMesh(vox) {
  const t0 = Date.now();
  const lo = [-0.78, -0.02, -0.16], hi = [0.78, 1.82, 0.24];
  const nx = Math.ceil((hi[0] - lo[0]) / vox), ny = Math.ceil((hi[1] - lo[1]) / vox), nz = Math.ceil((hi[2] - lo[2]) / vox);
  const G = new Float32Array((nx + 1) * (ny + 1) * (nz + 1));
  const gi = (i, j, k) => (k * (ny + 1) + j) * (nx + 1) + i;
  for (let k = 0; k <= nz; k++) for (let j = 0; j <= ny; j++) for (let i = 0; i <= nx; i++) {
    G[gi(i, j, k)] = sdf([lo[0] + i * vox, lo[1] + j * vox, lo[2] + k * vox]);
  }
  const cellV = new Int32Array(nx * ny * nz).fill(-1);
  const ci = (i, j, k) => (k * ny + j) * nx + i;
  const P = [];
  const EDGES = [[0, 1], [2, 3], [4, 5], [6, 7], [0, 2], [1, 3], [4, 6], [5, 7], [0, 4], [1, 5], [2, 6], [3, 7]];
  for (let k = 0; k < nz; k++) for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) {
    const c = [];
    for (let n = 0; n < 8; n++) c.push(G[gi(i + (n & 1), j + ((n >> 1) & 1), k + ((n >> 2) & 1))]);
    let mask = 0; for (let n = 0; n < 8; n++) if (c[n] < 0) mask |= 1 << n;
    if (mask === 0 || mask === 255) continue;
    let sx = 0, sy = 0, sz = 0, cnt = 0;
    for (const [a, b] of EDGES) {
      if ((c[a] < 0) === (c[b] < 0)) continue;
      const t = c[a] / (c[a] - c[b]);
      const pa = [a & 1, (a >> 1) & 1, (a >> 2) & 1], pb = [b & 1, (b >> 1) & 1, (b >> 2) & 1];
      sx += pa[0] + (pb[0] - pa[0]) * t; sy += pa[1] + (pb[1] - pa[1]) * t; sz += pa[2] + (pb[2] - pa[2]) * t; cnt++;
    }
    cellV[ci(i, j, k)] = P.length;
    P.push([lo[0] + (i + sx / cnt) * vox, lo[1] + (j + sy / cnt) * vox, lo[2] + (k + sz / cnt) * vox]);
  }
  const grad = (p) => {
    const e = 0.0015;
    return norm([sdf(add(p, [e, 0, 0])) - sdf(sub(p, [e, 0, 0])), sdf(add(p, [0, e, 0])) - sdf(sub(p, [0, e, 0])), sdf(add(p, [0, 0, e])) - sdf(sub(p, [0, 0, e]))]);
  };
  // проекция на поверхность
  for (let n = 0; n < P.length; n++) for (let it = 0; it < 2; it++) { const d = sdf(P[n]); P[n] = sub(P[n], mul(grad(P[n]), d)); }

  const T = [];
  function quad(a, b, c, d) {
    if (a < 0 || b < 0 || c < 0 || d < 0) return;
    if (len(sub(P[a], P[c])) < len(sub(P[b], P[d]))) { T.push([a, b, c], [a, c, d]); } else { T.push([a, b, d], [b, c, d]); }
  }
  for (let k = 1; k < nz; k++) for (let j = 1; j < ny; j++) for (let i = 0; i < nx; i++) { // рёбра по X
    if ((G[gi(i, j, k)] < 0) === (G[gi(i + 1, j, k)] < 0)) continue;
    quad(cellV[ci(i, j - 1, k - 1)], cellV[ci(i, j, k - 1)], cellV[ci(i, j, k)], cellV[ci(i, j - 1, k)]);
  }
  for (let k = 1; k < nz; k++) for (let j = 0; j < ny; j++) for (let i = 1; i < nx; i++) { // по Y
    if ((G[gi(i, j, k)] < 0) === (G[gi(i, j + 1, k)] < 0)) continue;
    quad(cellV[ci(i - 1, j, k - 1)], cellV[ci(i, j, k - 1)], cellV[ci(i, j, k)], cellV[ci(i - 1, j, k)]);
  }
  for (let k = 0; k < nz; k++) for (let j = 1; j < ny; j++) for (let i = 1; i < nx; i++) { // по Z
    if ((G[gi(i, j, k)] < 0) === (G[gi(i, j, k + 1)] < 0)) continue;
    quad(cellV[ci(i - 1, j - 1, k)], cellV[ci(i, j - 1, k)], cellV[ci(i, j, k)], cellV[ci(i - 1, j, k)]);
  }
  // нормали из градиента, ориентация треугольников по нормали
  const N = P.map(grad);
  for (const t of T) {
    const fn = cross(sub(P[t[1]], P[t[0]]), sub(P[t[2]], P[t[0]]));
    const g = add(add(N[t[0]], N[t[1]]), N[t[2]]);
    if (dot(fn, g) < 0) { const x = t[1]; t[1] = t[2]; t[2] = x; }
  }
  // веса
  const SIG = 0.016;
  const JOINTS = new Uint8Array(P.length * 4), WEIGHTS = new Float32Array(P.length * 4);
  for (let n = 0; n < P.length; n++) {
    const bd = boneDist(P[n]);
    const arr = [];
    for (let b = 0; b < BONES.length; b++) arr.push([b, Math.exp(-Math.max(bd[b], 0) / SIG)]);
    arr.sort((x, y) => y[1] - x[1]);
    const top = arr.slice(0, 4).map(([b, w]) => [b, w < 0.02 ? 0 : w]);
    const s = top.reduce((a, x) => a + x[1], 0) || 1;
    top.forEach(([b, w], m) => { JOINTS[n * 4 + m] = b; WEIGHTS[n * 4 + m] = w / s; });
  }
  const mn = [1e9, 1e9, 1e9], mx = [-1e9, -1e9, -1e9];
  P.forEach((p) => { for (let a = 0; a < 3; a++) { mn[a] = Math.min(mn[a], p[a]); mx[a] = Math.max(mx[a], p[a]); } });
  console.log(`mesh ${vox * 1000} мм: verts ${P.length}, tris ${T.length}, ${Date.now() - t0} ms`);
  return { vox, P, N, T, JOINTS, WEIGHTS, mn, mx };
}

// ---------- кватернионы и позы ----------
function qEuler(x, y, z) { // как THREE.Euler 'XYZ'
  const c1 = Math.cos(x / 2), c2 = Math.cos(y / 2), c3 = Math.cos(z / 2), s1 = Math.sin(x / 2), s2 = Math.sin(y / 2), s3 = Math.sin(z / 2);
  return [s1 * c2 * c3 + c1 * s2 * s3, c1 * s2 * c3 - s1 * c2 * s3, c1 * c2 * s3 + s1 * s2 * c3, c1 * c2 * c3 - s1 * s2 * s3];
}
function qAxis(a, ang) { const s = Math.sin(ang / 2); return [a[0] * s, a[1] * s, a[2] * s, Math.cos(ang / 2)]; }
function qMul(a, b) {
  return [a[3] * b[0] + a[0] * b[3] + a[1] * b[2] - a[2] * b[1], a[3] * b[1] - a[0] * b[2] + a[1] * b[3] + a[2] * b[0],
    a[3] * b[2] + a[0] * b[1] - a[1] * b[0] + a[2] * b[3], a[3] * b[3] - a[0] * b[0] - a[1] * b[1] - a[2] * b[2]];
}
const mirrorQ = (q) => [q[0], -q[1], -q[2], q[3]];
const ELBOW_AXIS = norm([-Math.sin(A), -Math.cos(A), 0]); // левая рука: положительный сгиб = предплечье вперёд
// Значения позы в градусах. Для конечностей всегда «левая» запись, правая отражается.
// поля: x,y,z (Euler XYZ к родителю), tw (скрутка вокруг кости), bend (локоть)
function boneQuat(bone, v) {
  if (!v) return [0, 0, 0, 1];
  const side = bone[0] === 'R' && bone[1] === '_' ? -1 : 1;
  let q = qEuler((v.x || 0) * D2R, (v.y || 0) * D2R, (v.z || 0) * D2R);
  const base = bone.replace(/^[LR]_/, '');
  if (v.tw) {
    const axis = base === 'UpperArm' || base === 'ForeArm' ? dL : base === 'UpLeg' || base === 'Leg' ? [0, -1, 0] : [0, 1, 0];
    q = qMul(q, qAxis(axis, v.tw * D2R));
  }
  if (v.bend) q = qMul(q, qAxis(ELBOW_AXIS, v.bend * D2R));
  return side < 0 ? mirrorQ(q) : q;
}

const TAU = Math.PI * 2;
const sn = (f, ph, k = 1) => Math.sin(TAU * k * f + ph);
// Падение: тело почти горизонтально лицом вниз, руки раскинуты и машут, ноги согнуты и брыкаются.
// f ∈ [0,1) фаза цикла; все частоты целые → конец = начало.
function fallPose(f) {
  const P = {};
  P.Hips = { x: 72 + 5 * sn(f, 0.3), y: 6 * sn(f, 1.7), z: 9 * sn(f, 0.9) + 3 * sn(f, 2.1, 2) };
  P.Spine = { x: -10 + 4 * sn(f, 0.8, 2), z: -3 * sn(f, 1.4) };
  P.Chest = { x: -9 + 3 * sn(f, 1.3, 2), y: 6 * sn(f, 2.4), z: -4 * sn(f, 0.4) };
  P.Neck = { x: -16, y: 5 * sn(f, 0.2) };
  P.Head = { x: -22 + 6 * sn(f, 2.0, 2), y: 10 * sn(f, 0.7), z: 4 * sn(f, 1.6) };
  const arm = (ph, amp) => ({
    Shoulder: { z: 8 + 6 * sn(f, ph + 0.5, 2) },
    // лицом вниз: ry = взмах вверх (к небу, +) / вниз (к земле, −), rz = к голове / к ногам
    UpperArm: { z: 56 + amp * 12 * sn(f, ph + 1.0, 2) + 4 * sn(f, ph + 1, 3), y: 14 + amp * 34 * sn(f, ph, 2), x: 6 * sn(f, ph + 2.2, 2), tw: -30 + 15 * sn(f, ph + 0.6, 2) },
    ForeArm: { bend: 30 + 24 * sn(f, ph - 1.2, 2) },
    Hand: { x: 18 * sn(f, ph + 3.0, 2), z: 10 + 15 * sn(f, ph + 2.8, 2) },
  });
  const la = arm(0, 1), ra = arm(2.6, 0.9);
  for (const k in la) { P['L_' + k] = la[k]; P['R_' + k] = ra[k]; }
  const leg = (ph) => ({
    UpLeg: { x: -12 + 26 * sn(f, ph, 2) + 5 * sn(f, ph + 1, 3), z: 11 + 5 * sn(f, ph + 0.7, 2), y: 4 * sn(f, ph + 1.5, 2) },
    Leg: { x: 58 + 32 * sn(f, ph + 1.1, 2) },
    Foot: { x: 22 + 12 * sn(f, ph + 1.9, 2) },
  });
  const ll = leg(0.4), rl = leg(0.4 + Math.PI);
  for (const k in ll) { P['L_' + k] = ll[k]; P['R_' + k] = rl[k]; }
  P.Hips.t = [0, 0, 0];
  return P;
}

// Паника: ключевые позы по кругу, между ними быстрый рывок с удержанием (голова) или плавный переход (тело).
const REST_ARM = { UpperArm: { z: -36, y: 4, tw: 0 }, ForeArm: { bend: 14 }, Hand: { z: -6 } };
// Шок (правка 21.12.2026): было «испуг» с рывками, стало «ошарашен работами вокруг»:
// руки хватаются за голову, замирания, медленные повороты головы за работами, взгляд вверх на верхние ряды.
// Позы рук с ik подбираются по FK (ладонь на точку головы/лица): solveArmIK вызывается для K после SPOT.
const SHRUG = { z: 9 }; // плечи приподняты и замерли
const HOLD_HEAD = (o = {}) => ({ Shoulder: SHRUG, UpperArm: { z: 40, y: -30, tw: -60 }, ForeArm: { bend: 140 }, Hand: {}, ...o });
const LOOSE = { Shoulder: { z: 5 }, UpperArm: { z: -22, y: -18, tw: -10 }, ForeArm: { bend: 32 }, Hand: { z: 12 } };
const K = [
  // 0. держится за затылок обеими руками, локти в стороны, взгляд чуть вверх (= конец land)
  { t: 0.00, head: { x: -12, y: 0 }, neck: { x: -4 }, chest: { x: -4, y: 0 }, spine: { x: -2 }, hips: { y: 0, tx: 0 },
    L: HOLD_HEAD(), R: HOLD_HEAD(), legL: {}, legR: {}, ik: [{ S: 'L', at: 'L_headback' }, { S: 'R', at: 'R_headback' }] },
  // 1. не отпуская голову, медленно ведёт взгляд за работами влево
  { t: 0.13, head: { x: -16, y: 42 }, neck: { x: -5, y: 14 }, chest: { x: -5, y: 12 }, spine: { y: 5 }, hips: { y: 3, tx: 0.008 },
    L: HOLD_HEAD(), R: HOLD_HEAD(), legL: {}, legR: { Leg: { x: 5 } }, ik: [{ S: 'L', at: 'L_headback' }, { S: 'R', at: 'R_headback' }] },
  // 2. запрокидывает голову на верхние ряды, ладони на макушке
  { t: 0.27, head: { x: -40, y: 14 }, neck: { x: -14, y: 4 }, chest: { x: -11, y: 5 }, spine: { x: -4, y: 2 }, hips: { y: 1, tx: 0.004 },
    L: HOLD_HEAD(), R: HOLD_HEAD(), legL: {}, legR: {}, ik: [{ S: 'L', at: 'L_headtop', off: 0.045 }, { S: 'R', at: 'R_headtop', off: 0.045 }] },
  // 3б. ладони съезжают с макушки на виски
  { t: 0.305, head: { x: -36, y: 7 }, neck: { x: -12, y: 2 }, chest: { x: -10, y: 2 }, spine: { x: -4, y: 1 }, hips: { y: 0.5, tx: 0.002 },
    L: HOLD_HEAD(), R: HOLD_HEAD(), legL: {}, legR: {}, ik: [{ S: 'L', at: 'L_temple', off: 0.04 }, { S: 'R', at: 'R_temple', off: 0.04 }] },
  // 3а. ладони сползают по лицу на щёки
  { t: 0.345, head: { x: -30, y: 0 }, neck: { x: -10 }, chest: { x: -9 }, spine: { x: -3 }, hips: { y: 0, tx: 0 },
    L: HOLD_HEAD({ UpperArm: { z: 10, y: -50, tw: -40 }, ForeArm: { bend: 130 } }), R: HOLD_HEAD({ UpperArm: { z: 10, y: -50, tw: -40 }, ForeArm: { bend: 130 } }), legL: {}, legR: {}, ik: [{ S: 'L', at: 'L_cheek', off: 0.035 }, { S: 'R', at: 'R_cheek', off: 0.035 }] },
  // 3. руки опускаются от потрясения, повисают чуть в стороны; взгляд вверх-вправо
  { t: 0.43, head: { x: -30, y: -22 }, neck: { x: -10, y: -7 }, chest: { x: -8, y: -6 }, spine: { x: -3, y: -2 }, hips: { y: -2, tx: -0.004 },
    L: LOOSE, R: LOOSE, legL: {}, legR: {} },
  // 4. замер, медленно поворачивает голову за работами вправо
  { t: 0.53, head: { x: -14, y: -58 }, neck: { x: -5, y: -16 }, chest: { x: -4, y: -14 }, spine: { y: -6 }, hips: { y: -5, tx: -0.01 },
    L: { ...LOOSE, UpperArm: { z: -24, y: -6, tw: 20 } }, R: LOOSE, legL: { Leg: { x: 6 } }, legR: {} },
  // 5. правая ладонь ко рту, левая висит
  { t: 0.65, head: { x: -10, y: -30 }, neck: { x: -3, y: -9 }, chest: { x: -2, y: -8 }, spine: { y: -3 }, hips: { y: -3, tx: -0.006 },
    L: LOOSE, R: HOLD_HEAD({ UpperArm: { z: -5, y: -50, tw: -40 }, ForeArm: { bend: 135 } }), legL: {}, legR: {}, ik: [{ S: 'R', at: 'R_mouth', off: 0.035 }] },
  // 6а. руки поднимаются к вискам
  { t: 0.735, head: { x: -24, y: 12 }, neck: { x: -8, y: 3 }, chest: { x: -6, y: 3 }, spine: { x: -2, y: 1 }, hips: { y: 1, tx: 0.002 },
    L: HOLD_HEAD(), R: HOLD_HEAD(), legL: {}, legR: {}, ik: [{ S: 'L', at: 'L_temple', off: 0.05 }, { S: 'R', at: 'R_temple', off: 0.05 }] },
  // 6. снова обе руки к голове, взгляд вверх-влево
  { t: 0.78, head: { x: -32, y: 30 }, neck: { x: -11, y: 10 }, chest: { x: -9, y: 9 }, spine: { x: -3, y: 4 }, hips: { y: 3, tx: 0.008 },
    L: HOLD_HEAD(), R: HOLD_HEAD(), legL: {}, legR: { Leg: { x: 4 } }, ik: [{ S: 'L', at: 'L_headtop', off: 0.045 }, { S: 'R', at: 'R_headtop', off: 0.045 }] },
  // 7. левая ладонь на виске, правая на затылке, голова возвращается к центру
  { t: 0.9, head: { x: -18, y: 10 }, neck: { x: -6, y: 3 }, chest: { x: -5, y: 3 }, spine: { x: -2, y: 1 }, hips: { y: 1, tx: 0.003 },
    L: HOLD_HEAD({ UpperArm: { z: 10, y: -50, tw: -40 } }), R: HOLD_HEAD(), legL: {}, legR: {}, ik: [{ S: 'L', at: 'L_temple', off: 0.035 }, { S: 'R', at: 'R_headback' }] },
];

const smooth = (x) => x * x * (3 - 2 * x);
function holdEase(x, hold) { return smooth(Math.min(1, Math.max(0, (x - hold * 0.5) / (1 - hold)))); }
function get(obj, path, def = 0) { let o = obj; for (const p of path) { if (!o) return def; o = o[p]; } return o === undefined ? def : o; }
function panicPose(f) {
  let a = K.length - 1;
  for (let i = 0; i < K.length; i++) if (K[i].t <= f) a = i;
  const b = (a + 1) % K.length, ta = K[a].t, tb = b === 0 ? 1 : K[b].t;
  const x = (f - ta) / (tb - ta);
  const eH = holdEase(x, 0.3), eB = holdEase(x, 0.2); // медленные повороты и замирания, без рывков
  const L = (path, e, d = 0) => get(K[a], path, d) + (get(K[b], path, d) - get(K[a], path, d)) * e;
  const breath = sn(f, 0, 4), sway = sn(f, 0.5, 2); // глубокое дыхание: 4 вдоха за цикл
  const P = {};
  P.Hips = { y: L(['hips', 'y'], eB), z: 1.5 * sway, x: 0, t: [L(['hips', 'tx'], eB) + 0.006 * sway, -0.004 * (1 - Math.cos(TAU * 4 * f)) * 0.5, 0] };
  P.Spine = { x: L(['spine', 'x'], eB) + 2 * breath, y: L(['spine', 'y'], eB) };
  P.Chest = { x: L(['chest', 'x'], eB) - 3 * breath, y: L(['chest', 'y'], eB), z: -1 * sway };
  P.Neck = { x: L(['neck', 'x'], eH), y: L(['neck', 'y'], eH) };
  P.Head = { x: L(['head', 'x'], eH) + 0.8 * sn(f, 1.1, 6), y: L(['head', 'y'], eH) + 0.8 * sn(f, 0.3, 5), z: 2 * sn(f, 2, 3) };
  for (const S of ['L', 'R']) {
    for (const bn of ['Shoulder', 'UpperArm', 'ForeArm', 'Hand']) {
      const restV = (fld) => get(REST_ARM, [bn, fld], 0);
      const v = {};
      for (const fld of ['x', 'y', 'z', 'tw', 'bend']) {
        const va = get(K[a], [S, bn, fld], restV(fld)), vb = get(K[b], [S, bn, fld], restV(fld));
        v[fld] = va + (vb - va) * eB;
      }
      if (bn === 'Hand') v.x += 1.5 * sn(f, S === 'L' ? 0 : 1.7, 5); // лёгкая дрожь кистей
      P[S + '_' + bn] = v;
    }
    const lg = S === 'L' ? 'legL' : 'legR';
    for (const bn of ['UpLeg', 'Leg', 'Foot']) {
      const v = {};
      for (const fld of ['x', 'y', 'z']) v[fld] = L([lg, bn, fld], eB);
      if (bn === 'Leg') v.x += 3 + 3 * Math.max(0, sn(f, S === 'L' ? 0 : Math.PI, 4)); // переминание
      if (bn === 'UpLeg') { v.x -= 1.5 + 1.5 * Math.max(0, sn(f, S === 'L' ? 0 : Math.PI, 4)); v.z = 2; }
      if (bn === 'Foot') v.x -= 1.5 * Math.max(0, sn(f, S === 'L' ? 0 : Math.PI, 4));
      P[S + '_' + bn] = v;
    }
  }
  return P;
}

function sampleClip(name, poseFn, dur, nKeys) {
  const times = [], rot = BONES.map(() => []), trans = [];
  const prev = BONES.map(() => null);
  for (let s = 0; s <= nKeys; s++) {
    const f = (s % nKeys) / nKeys; // последний ключ = первый → бесшовно
    times.push(dur * s / nKeys);
    const pose = poseFn(f);
    BONES.forEach((b, i) => {
      let q = boneQuat(b, pose[b]);
      if (prev[i] && dot4(prev[i], q) < 0) q = q.map((v) => -v);
      prev[i] = q; rot[i].push(...q);
    });
    const t = pose.Hips.t || [0, 0, 0];
    trans.push(J.Hips[0] + t[0], J.Hips[1] + t[1], J.Hips[2] + t[2]);
  }
  return { name, times, rot, trans };
}
const dot4 = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2] + a[3] * b[3];

// ================= FK и скиннинг (для решателя пола, опор и проверок) =================
const qRot = (q, v) => { // поворот вектора кватернионом
  const [x, y, z, w] = q, ix = w * v[0] + y * v[2] - z * v[1], iy = w * v[1] + z * v[0] - x * v[2], iz = w * v[2] + x * v[1] - y * v[0], iw = -x * v[0] - y * v[1] - z * v[2];
  return [ix * w + iw * -x + iy * -z - iz * -y, iy * w + iw * -y + iz * -x - ix * -z, iz * w + iw * -z + ix * -y - iy * -x];
};
function qMat(q) {
  const [x, y, z, w] = q;
  return [1 - 2 * (y * y + z * z), 2 * (x * y - z * w), 2 * (x * z + y * w),
    2 * (x * y + z * w), 1 - 2 * (x * x + z * z), 2 * (y * z - x * w),
    2 * (x * z - y * w), 2 * (y * z + x * w), 1 - 2 * (x * x + y * y)];
}
// мировые повороты и позиции суставов; hips = абсолютная позиция кости Hips
function fkQ(quats, hips) {
  const qW = [], pW = [];
  BONES.forEach((b, i) => {
    const par = PARENT[b];
    if (!par) { qW[i] = quats[i]; pW[i] = hips.slice(); return; }
    const pi = BI[par];
    qW[i] = qMul(qW[pi], quats[i]);
    pW[i] = add(pW[pi], qRot(qW[pi], sub(J[b], J[par])));
  });
  return { qW, pW, M: qW.map(qMat) };
}
const poseQuats = (pose) => BONES.map((b) => boneQuat(b, pose[b]));
// скиннинг: для каждой вершины 4 кости и смещения от сустава в бинд-позе
function skinPrep(mesh) {
  const n = mesh.P.length, B = new Uint8Array(n * 4), W = new Float32Array(n * 4), O = new Float32Array(n * 12);
  for (let v = 0; v < n; v++) for (let m = 0; m < 4; m++) {
    const b = mesh.JOINTS[v * 4 + m]; B[v * 4 + m] = b; W[v * 4 + m] = mesh.WEIGHTS[v * 4 + m];
    const o = sub(mesh.P[v], J[BONES[b]]); O.set(o, (v * 4 + m) * 3);
  }
  // доминирующая кость
  const dom = new Uint8Array(n);
  for (let v = 0; v < n; v++) { let bm = 0; for (let m = 1; m < 4; m++) if (W[v * 4 + m] > W[v * 4 + bm]) bm = m; dom[v] = B[v * 4 + bm]; }
  return { n, B, W, O, dom };
}
function skinVert(sk, fk, v, out) {
  let x = 0, y = 0, z = 0;
  for (let m = 0; m < 4; m++) {
    const w = sk.W[v * 4 + m]; if (!w) continue;
    const b = sk.B[v * 4 + m], R = fk.M[b], p = fk.pW[b], o = (v * 4 + m) * 3, ox = sk.O[o], oy = sk.O[o + 1], oz = sk.O[o + 2];
    x += w * (p[0] + R[0] * ox + R[1] * oy + R[2] * oz);
    y += w * (p[1] + R[3] * ox + R[4] * oy + R[5] * oz);
    z += w * (p[2] + R[6] * ox + R[7] * oy + R[8] * oz);
  }
  out[0] = x; out[1] = y; out[2] = z; return out;
}
function minY(sk, fk, skip = null) {
  let m = 1e9, who = -1;
  for (let v = 0; v < sk.n; v++) {
    if (skip && skip.has(sk.dom[v])) continue;
    let y = 0;
    for (let k = 0; k < 4; k++) {
      const w = sk.W[v * 4 + k]; if (!w) continue;
      const b = sk.B[v * 4 + k], R = fk.M[b], o = (v * 4 + k) * 3;
      y += w * (fk.pW[b][1] + R[3] * sk.O[o] + R[4] * sk.O[o + 1] + R[5] * sk.O[o + 2]);
    }
    if (y < m) { m = y; who = v; }
  }
  return [m, who];
}

// ================= Клип land: приземление → лежит → встаёт → отряхивается → смотрит =================
// Время t в секундах клипа (а не реальное время): на сайте t = фаза скролла · LD.
// Начало = fallPose(0) ровно, конец = panicPose(0) ровно (те же значения полей → те же кватернионы).
const LD = 7.5, LN = 300; // 7.5 с, 40 ключей/с
const ARM = (ua, bend, hand = {}, sh = {}) => ({ Shoulder: sh, UpperArm: ua, ForeArm: { bend }, Hand: hand });
const LEG = (ul, leg, foot = 0) => ({ UpLeg: ul, Leg: { x: leg }, Foot: { x: foot } });
const REST = ARM({ z: -36, y: 4 }, 14, { z: -6 });
// раскладка ключа в плоский вектор полей
const FIELDS = ['x', 'y', 'z', 'tw', 'bend'];
const KEYMAP = { Hips: 'hips', Spine: 'spine', Chest: 'chest', Neck: 'neck', Head: 'head' };
function keyField(k, bone, fld) {
  if (KEYMAP[bone]) return get(k, [KEYMAP[bone], fld], 0);
  const S = bone[0], bn = bone.slice(2);
  if (bn === 'UpLeg' || bn === 'Leg' || bn === 'Foot') return get(k, [S === 'L' ? 'legL' : 'legR', bn, fld], 0);
  return get(k, [S, bn, fld], 0);
}
// ключевые позы; hold = остановка в ключе (касательная 0), иначе проходит сквозь ключ;
// ik = ладонь кладётся на точку тела (подбор углов руки по FK), см. solveArmIK
const LK = [];
const sym = (o) => ({ ...o, R: o.R || o.L, legR: o.legR || o.legL });
const key = (t, o) => { const k = { t, ...JSON.parse(JSON.stringify(o)) }; if (o.ik) for (const s of o.ik) solveArmIK(k, s); LK.push(k); };

// --- IK ладони: точка на поверхности тела в бинд-позе (луч до поверхности SDF), ладонь прижата к ней ---
function surfAlong(from, dir) {
  const d = norm(dir); let p = from.slice();
  for (let i = 0; i < 200; i++) { const v = sdf(p); if (Math.abs(v) < 1e-5) break; p = add(p, mul(d, v * 0.8)); }
  const e = 0.001, n = norm([sdf(add(p, [e, 0, 0])) - sdf(sub(p, [e, 0, 0])), sdf(add(p, [0, e, 0])) - sdf(sub(p, [0, e, 0])), sdf(add(p, [0, 0, e])) - sdf(sub(p, [0, 0, e]))]);
  const bd = boneDist(p); let b = 0; for (let i = 1; i < BONES.length; i++) if (bd[i] < bd[b]) b = i;
  return { p, n, bone: b };
}
const SPOT = {}; // именованные точки тела (левая сторона, правая зеркально)
function spot(name, from, dir) { SPOT['L_' + name] = surfAlong(from, dir); SPOT['R_' + name] = surfAlong([-from[0], from[1], from[2]], [-dir[0], dir[1], dir[2]]); }
spot('chest', [0.075, 1.3, 0.4], [0, 0, -1]);
spot('belly', [0.07, 1.08, 0.4], [0, 0, -1]);
spot('shoulder', [0.17, 1.62, 0.22], [0, -0.75, -0.66]);
spot('upperarm', [0.3, 1.27, 0.4], [0, 0, -1]);
spot('elbow', [0.36, 1.18, 0.4], [0, 0, -1]);
spot('thigh', [0.11, 0.8, 0.4], [0, 0, -1]);
spot('thighlow', [0.11, 0.71, 0.4], [0, 0, -1]);
spot('knee', [0.1, 0.56, 0.4], [0, -0.3, -1]);
spot('kneetop', [0.1, 0.61, 0.4], [0, 0, -1]);
spot('headback', [0.055, 1.69, -0.35], [0, 0, 1]);
spot('headtop', [0.045, 1.95, -0.02], [0, -1, 0]);
spot('cheek', [0.2, 1.62, 0.12], [-1, 0, -0.35]);
spot('temple', [0.25, 1.7, 0.0], [-1, 0, 0]);
spot('mouth', [0.02, 1.6, 0.35], [0, 0, -1]);
spot('forehead', [0.02, 1.73, 0.35], [0, 0, -1]);
const PALM_N = norm([-Math.sin(A), -Math.cos(A), 0]); // ладонь левой руки в бинд-позе смотрит вниз-внутрь
function keyPoseOf(k) { const P = {}; for (const b of BONES) { const v = {}; for (const f of FIELDS) v[f] = keyField(k, b, f); P[b] = v; } return P; }
function solveArmIK(k, s) {
  // s = { S: 'L'|'R', at: 'R_chest', off: 0.03 }
  const S = s.S, sg = S === 'L' ? 1 : -1, sp = SPOT[s.at];
  const dS = [dL[0] * sg, dL[1], 0], nS = [PALM_N[0] * sg, PALM_N[1], 0];
  const names = [['UpperArm', 'z'], ['UpperArm', 'y'], ['UpperArm', 'x'], ['UpperArm', 'tw'], ['ForeArm', 'bend'], ['Hand', 'x'], ['Hand', 'z']];
  const lim = { z: [s.zMin ?? -60, s.zMax ?? 80], y: [s.yMin ?? -75, 60], x: [-120, 60], tw: [s.twMin ?? -130, s.twMax ?? 60], bend: [0, 150] };
  const TORSO = ['Hips', 'Spine', 'Chest', 'Neck', 'Head', 'L_UpLeg', 'R_UpLeg'].map((b) => BI[b]);
  k[S] = k[S] || {}; for (const [bn] of names) k[S][bn] = k[S][bn] || {};
  const init = names.map(([bn, f]) => k[S][bn][f] || 0);
  const tgtBind = add(sp.p, mul(sp.n, s.off ?? 0.03));
  const cost = (x) => {
    names.forEach(([bn, f], i) => { k[S][bn][f] = x[i]; });
    const f = fkQ(poseQuats(keyPoseOf(k)), [0, 0, 0]);
    const b = sp.bone, tgt = add(f.pW[b], qRot(f.qW[b], sub(tgtBind, J[BONES[b]]))), want = mul(qRot(f.qW[b], sp.n), -1);
    const h = BI[S + '_Hand'], palm = add(f.pW[h], qRot(f.qW[h], mul(dS, 0.075))), pn = qRot(f.qW[h], nS);
    let c = dot(sub(palm, tgt), sub(palm, tgt)) + 0.003 * (1 - dot(pn, want));
    // предплечье не должно входить в торс, голову и бёдра: точки от локтя к запястью с радиусом руки
    const e = f.pW[BI[S + '_ForeArm']], w = f.pW[h];
    for (let u = 0; u <= 0.8001; u += 0.2) {
      const p = add(e, mul(sub(w, e), u)), r = 0.043 + (0.029 - 0.043) * u + 0.006;
      for (const b of TORSO) { const R = qMat(f.qW[b]), d = sub(p, f.pW[b]); const pb = add([R[0] * d[0] + R[3] * d[1] + R[6] * d[2], R[1] * d[0] + R[4] * d[1] + R[7] * d[2], R[2] * d[0] + R[5] * d[1] + R[8] * d[2]], J[BONES[b]]);
        for (const fn of PRIM_BY_BONE[b]) { const dd = fn(pb) - r; if (dd < 0) c += 6 * dd * dd; } }
    }
    x.forEach((v, i) => { c += 2e-8 * (v - init[i]) ** 2; const L = lim[names[i][1]]; if (L && (v < L[0] || v > L[1])) c += 1e-4 * (Math.max(L[0] - v, v - L[1])) ** 2; });
    if (Math.abs(x[5]) > 60) c += 1e-4 * (Math.abs(x[5]) - 60) ** 2; // кисть не выворачивать
    if (Math.abs(x[6]) > 40) c += 1e-4 * (Math.abs(x[6]) - 40) ** 2;
    return c;
  };
  const seeds = [init, ...(s.seeds || [])];
  let gx = null, gbest = 1e9;
  for (const sd of seeds) {
  let x = sd.slice(), best = cost(x);
  for (let step = 16; step > 0.02; step /= 2) {
    for (let improved = true, it = 0; improved && it < 60; it++) {
      improved = false;
      for (let i = 0; i < x.length; i++) for (const sgn of [1, -1]) {
        const y = x.slice(); y[i] += sgn * step; const c = cost(y);
        if (c < best) { best = c; x = y; improved = true; }
      }
    }
  }
  if (best < gbest) { gbest = best; gx = x; }
  }
  const x = gx, best = gbest; cost(x);
  if (ARGS.has('--keys')) console.log(`IK t ${k.t} ${S}→${s.at}: ошибка ${(Math.sqrt(best) * 1000).toFixed(1)} мм`, names.map(([bn, f], i) => `${bn}.${f}=${x[i].toFixed(0)}`).join(' '));
}

// шок (panic): ладони на голову/лицо по FK
for (const k of K) if (k.ik) for (const sp of k.ik) solveArmIK(k, sp);

// 0. группировка перед ударом: руки вперёд-вниз ловить пол, голова задрана, ноги вытянуты
const BRACE = sym({ hips: { x: 80 }, spine: { x: -6 }, chest: { x: -6 }, neck: { x: -12 }, head: { x: -26 },
  L: ARM({ z: -8, x: -62, tw: -20 }, 22, { x: -30 }, { z: 6 }), legL: LEG({ x: 4, z: 8 }, 20, 30) });
key(0.0, BRACE); key(0.3, { ...BRACE, hold: 0 });
// 1. удар: руки подламываются, корпус сжимается
key(0.5, sym({ hips: { x: 90 }, spine: { x: 8 }, chest: { x: 8 }, neck: { x: -6 }, head: { x: -14 },
  L: ARM({ z: 30, x: -30, tw: -30 }, 70, { x: -20 }), legL: LEG({ x: 6, z: 10 }, 30, 45) }));
// 2. отскок: голова кивает к полу, руки разъезжаются
key(0.66, sym({ hips: { x: 90, z: 3 }, spine: { x: -2 }, chest: { x: -2 }, neck: { x: 6 }, head: { x: 10, y: 20 },
  L: ARM({ z: 55, x: -4, tw: -50 }, 40), legL: LEG({ x: 2, z: 14 }, 14, 55) }));
// 3. лежит ничком: грудь, живот, бёдра и колени на полу, щека на полу, ладони плашмя у головы
//    (ладони, колени и стопы на полу держит решатель опор CONTACTS, см. ниже)
const LIE = { hips: { x: 90 }, spine: {}, chest: {}, neck: { x: 4, y: 22 }, head: { x: 6, y: 58 },
  L: ARM({ z: 55, x: 0, tw: -70 }, 45), R: ARM({ z: 45, x: 0, tw: -70 }, 55),
  legL: LEG({ x: 0, z: 10 }, 8, 60), legR: LEG({ x: 0, z: 8 }, 12, 58) };
key(0.9, { ...LIE, hold: 1 });
key(1.45, { ...LIE, head: { x: 4, y: 50 }, hold: 1 });
// 4. поднимает голову, ладони едут по полу назад под плечи, локти уходят вверх; грудь на полу
key(1.75, { ...LIE, neck: { x: -8, y: 6 }, head: { x: -14, y: 12 },
  L: ARM({ z: 10, x: 30, tw: -40 }, 85), R: ARM({ z: 6, x: 32, tw: -40 }, 90) });
const PUSH_SEEDS = [[-20, 0, 60, -30, 130, 0, 80], [0, -20, 40, -60, 140, 0, 90], [-40, 10, 70, 0, 120, 0, 70], [10, 0, 80, -80, 150, 0, 90]];
key(2.05, sym({ ...LIE, R: null, neck: { x: -10 }, head: { x: -20 }, L: ARM({ z: -20, x: 60, tw: -20 }, 135, { x: -80 }),
  fik: [{ S: 'L', kind: 'arm', floor: 'noarms', dx: 0.12, dz: 0.12, seeds: PUSH_SEEDS }, { S: 'R', kind: 'arm', floor: 'noarms', dx: 0.12, dz: 0.12, seeds: PUSH_SEEDS }] }));
// 5. отжимается: ладони стоят, локти разгибаются, грудь уходит вверх, таз и бёдра лежат
key(2.45, sym({ hips: { x: 70 }, spine: { x: -10 }, chest: { x: -10 }, neck: { x: -6 }, head: { x: -16 },
  L: ARM({ z: -25, x: 30 }, 80, { x: -70 }), legL: LEG({ x: 20, z: 8 }, 10, 60),
  fik: [{ S: 'L', kind: 'arm', floor: 'noarms', relKey: 2.05, seeds: PUSH_SEEDS }, { S: 'R', kind: 'arm', floor: 'noarms', relKey: 2.05, seeds: PUSH_SEEDS }] }));
// 6. подтягивает колени под таз (колени едут по полу), ладони стоят: на четвереньках
const FOURS_SEEDS = [[-36, 0, -80, 0, 5, 0, 80], [-30, 10, -75, 20, 10, 0, 85], [-40, -10, -85, -20, 5, 0, 75], [-36, 0, -70, 0, 20, 0, 70]];
const FOURS = sym({ hips: { x: 72 }, spine: { x: 6 }, chest: { x: 6 }, neck: { x: -4 }, head: { x: -12 },
  L: ARM({ z: -24, x: -74 }, 8, { x: -55 }), legL: LEG({ x: -60, z: 6 }, 82, 78),
  fik: [{ S: 'L', kind: 'arm', floor: 'L_knee', dx: 0.04, dz: 0.02, seeds: FOURS_SEEDS }, { S: 'R', kind: 'arm', floor: 'L_knee', dx: 0.04, dz: 0.02, seeds: FOURS_SEEDS }] });
key(2.9, FOURS);
key(3.15, { ...FOURS, neck: { x: -10, y: 12 }, head: { x: -30, y: 40 } }); // рывком смотрит вверх-влево
// 7. вес на ладони и левое колено, правое колено отрывается, стопа шагает вперёд к ладоням
key(3.35, { ...FOURS, hips: { x: 64 }, spine: { x: 12 }, chest: { x: 10 }, head: { x: -10, y: 10 }, legL: LEG({ x: -56, z: 6 }, 84, 78),
  legR: LEG({ x: -85, z: 6 }, 125, 35), fik: [{ S: 'L', kind: 'arm', floor: 'L_knee', dx: 0.04, dz: 0.0, seeds: FOURS_SEEDS }, { S: 'R', kind: 'arm', floor: 'L_knee', dx: 0.04, dz: 0.0, seeds: FOURS_SEEDS }] });
key(3.49, { ...FOURS, hips: { x: 58 }, spine: { x: 18 }, chest: { x: 14 }, neck: { x: -4 }, head: { x: -12 }, legL: LEG({ x: -54, z: 6 }, 88, 78),
  legR: LEG({ x: -118, z: 8 }, 140, -5), fik: [{ S: 'L', kind: 'arm', floor: 'L_knee', dx: 0.04, dz: -0.02, seeds: FOURS_SEEDS }, { S: 'R', kind: 'arm', floor: 'L_knee', dx: 0.08, dz: -0.02, seeds: FOURS_SEEDS }] });
key(3.62, { ...FOURS, hips: { x: 48 }, spine: { x: 24 }, chest: { x: 18 }, neck: { x: -6 }, head: { x: -14, y: -8 },
  legL: LEG({ x: -50, z: 6 }, 92, 78), legR: LEG({ x: -124, z: 8 }, 102, -18),
  fik: [{ S: 'L', kind: 'arm', floor: 'L_knee', dx: 0.04, dz: -0.04, seeds: FOURS_SEEDS }, { S: 'R', kind: 'arm', floor: 'L_knee', dx: 0.09, dz: -0.04, seeds: FOURS_SEEDS }, { S: 'R', kind: 'leg', floor: 'L_knee' }] });
// 8. отталкивается ладонями от пола и выпрямляет корпус: левое колено и правая стопа на полу
key(3.98, { hips: { x: 6 }, spine: { x: 16 }, chest: { x: 10 }, neck: { x: 2 }, head: { x: 4 },
  L: ARM({ z: -30, x: -32, tw: 10 }, 28), R: ARM({ z: -18, x: -30, tw: 10 }, 28),
  legL: LEG({ x: -4, z: 4 }, 90, 75), legR: LEG({ x: -94, z: 6 }, 96, -4), fik: [{ S: 'R', kind: 'leg', floor: 'L_knee' }] });
// 9. встаёт, упираясь ладонью в колено
key(4.35, { hips: { x: 20 }, spine: { x: 30 }, chest: { x: 12 }, neck: { x: -6 }, head: { x: -4, y: -15 },
  L: ARM({ z: -32, x: -26, tw: 10 }, 24), R: ARM({ z: -32, x: -24, tw: 10 }, 26),
  legL: LEG({ x: 10 }, 35, 45), legR: LEG({ x: -70 }, 65, -15) });
key(4.53, { hips: { x: 14 }, spine: { x: 20 }, chest: { x: 8 }, neck: {}, head: { x: 4, y: 8 },
  L: ARM({ z: -34, x: -8 }, 22), R: ARM({ z: -16, x: -38, y: -6 }, 40),
  legL: LEG({ x: -28 }, 62, 25), legR: LEG({ x: -42 }, 40, -8) });
// 10. приставляет левую ногу
key(4.7, { hips: { x: 10 }, spine: { x: 8 }, chest: { x: 6 }, neck: {}, head: { x: 0, y: 20 },
  L: ARM({ z: -34, y: 0 }, 25), R: ARM({ z: -34, y: 0 }, 25),
  legL: LEG({ x: -40 }, 50, 10), legR: LEG({ x: -20 }, 20, 0) });
// 11. выпрямился
key(4.95, { hips: { x: 2 }, spine: { x: 2 }, chest: {}, neck: {}, head: { x: -4, y: -25 },
  L: REST, R: REST, legL: LEG({ x: -2, z: 2 }, 4), legR: LEG({ x: -2, z: 2 }, 4) });
// 12. отряхивается: два хлопка ладонями по груди с проводом вниз до живота
const STAND = { hips: { x: 2 }, legL: LEG({ x: -2, z: 2 }, 4), legR: LEG({ x: -2, z: 2 }, 4) };
const PAT = { ...STAND, spine: { x: 6 }, chest: { x: 4 }, neck: { x: 6 }, head: { x: 20 },
  L: ARM({ z: -22, y: -22, tw: -40 }, 115), R: ARM({ z: -22, y: -22, tw: -40 }, 115), ik: [{ S: 'L', at: 'L_chest' }, { S: 'R', at: 'R_chest' }] };
const BRUSH = { ...STAND, spine: { x: 8 }, chest: { x: 4 }, neck: { x: 6 }, head: { x: 24 },
  L: ARM({ z: -30, y: -12, tw: -30 }, 80), R: ARM({ z: -30, y: -12, tw: -30 }, 80), ik: [{ S: 'L', at: 'L_belly' }, { S: 'R', at: 'R_belly' }] };
key(5.25, PAT); key(5.41, BRUSH); key(5.57, { ...PAT, ik: [{ S: 'L', at: 'L_chest', off: 0.035 }, { S: 'R', at: 'R_chest', off: 0.035 }] }); key(5.73, BRUSH);
// 13. левой ладонью по правому плечу и вниз по руке до локтя
const RARM_OUT = ARM({ z: -26, y: 8 }, 20);
key(5.98, { ...STAND, spine: { x: 4 }, chest: { y: -10 }, neck: { y: -10 }, head: { x: 15, y: -30 },
  L: ARM({ z: -10, y: -55, tw: -40 }, 120), R: RARM_OUT, ik: [{ S: 'L', at: 'R_shoulder', yMin: -120, seeds: [[30, -100, -40, -30, 130, 0, 0], [0, -60, -80, -60, 120, 0, 0], [60, -90, -60, 0, 140, 0, 0]] }] });
key(6.14, { ...STAND, spine: { x: 4 }, chest: { y: -9 }, neck: { y: -9 }, head: { x: 18, y: -28 },
  L: ARM({ z: -20, y: -50, tw: -30 }, 110), R: RARM_OUT, ik: [{ S: 'L', at: 'R_upperarm', yMin: -120, seeds: [[0, -70, -50, -30, 110, 0, 0], [-20, -60, -40, -60, 100, 0, 0]] }] });
key(6.28, { ...STAND, spine: { x: 4 }, chest: { y: -8 }, neck: { y: -8 }, head: { x: 18, y: -26 },
  L: ARM({ z: -25, y: -45, tw: -30 }, 95), R: RARM_OUT, ik: [{ S: 'L', at: 'R_elbow', yMin: -120, seeds: [[-10, -60, -40, -30, 90, 0, 0], [-30, -50, -30, -60, 80, 0, 0]] }] });
// 14. ладонями по бёдрам, наклонившись
key(6.48, { ...STAND, hips: { x: 8 }, spine: { x: 20 }, chest: { x: 10 }, neck: {}, head: { x: 25 },
  L: ARM({ z: -36, y: -18 }, 12), R: ARM({ z: -36, y: -18 }, 12), ik: [{ S: 'L', at: 'L_thigh', zMin: -30, yMin: -35 }, { S: 'R', at: 'R_thigh', zMin: -30, yMin: -35 }] });
key(6.62, { ...STAND, hips: { x: 12 }, spine: { x: 24 }, chest: { x: 10 }, neck: {}, head: { x: 20 },
  L: ARM({ z: -36, y: -10 }, 16), R: ARM({ z: -36, y: -10 }, 16), ik: [{ S: 'L', at: 'L_thighlow', off: 0.035, zMin: -30, yMin: -35 }, { S: 'R', at: 'R_thighlow', off: 0.035, zMin: -30, yMin: -35 }] });
// 15. встряхивает кисти и оглядывается
key(6.82, sym({ ...STAND, spine: { x: 4 }, chest: {}, neck: {}, head: { x: 0 }, L: ARM({ z: -30, y: -14 }, 60) }));
key(6.98, sym({ ...STAND, spine: {}, chest: { y: 10 }, neck: { y: 15 }, head: { x: -10, y: 55 }, L: ARM({ z: -32, y: -6 }, 35) }));
// 16. поднимает взгляд, ладони к лицу и на затылок: застывает в шоке (= первый кадр panic)
key(7.22, { ...STAND, spine: { x: -1 }, chest: { x: -2 }, neck: { x: -2 }, head: { x: -8, y: 10 },
  L: ARM({ z: 10, y: -50, tw: -40 }, 130), R: ARM({ z: 10, y: -50, tw: -40 }, 130), ik: [{ S: 'L', at: 'L_cheek', off: 0.065 }, { S: 'R', at: 'R_cheek', off: 0.065 }] });
key(LD, { ...STAND, spine: { x: -2 }, chest: { x: -4 }, neck: { x: -4 }, head: { x: -12 }, L: K[0].L, R: K[0].R });
let KV = LK.map((k) => BONES.map((b) => FIELDS.map((f) => keyField(k, b, f))));
// монотонная кубическая (без перелёта) между ключами
function hermite(t) {
  let i = 0; while (i < LK.length - 2 && LK[i + 1].t <= t) i++;
  const t0 = LK[i].t, t1 = LK[i + 1].t, h = t1 - t0, u = Math.min(1, Math.max(0, (t - t0) / h));
  const h00 = 2 * u ** 3 - 3 * u ** 2 + 1, h10 = u ** 3 - 2 * u ** 2 + u, h01 = -2 * u ** 3 + 3 * u ** 2, h11 = u ** 3 - u ** 2;
  const tan = (k, b, f) => {
    if (k === 0 || k === LK.length - 1 || LK[k].hold !== undefined) return 0;
    const s0 = (KV[k][b][f] - KV[k - 1][b][f]) / (LK[k].t - LK[k - 1].t), s1 = (KV[k + 1][b][f] - KV[k][b][f]) / (LK[k + 1].t - LK[k].t);
    if (s0 * s1 <= 0) return 0;
    const m = (s0 + s1) / 2, lim = 3 * Math.min(Math.abs(s0), Math.abs(s1));
    return Math.sign(m) * Math.min(Math.abs(m), lim);
  };
  const P = {};
  BONES.forEach((b, bi) => {
    const v = {};
    FIELDS.forEach((f, fi) => {
      const a = KV[i][bi][fi], c = KV[i + 1][bi][fi];
      v[f] = h00 * a + h10 * h * tan(i, bi, fi) + h01 * c + h11 * h * tan(i + 1, bi, fi);
    });
    P[b] = v;
  });
  return P;
}
const clamp01 = (x) => Math.min(1, Math.max(0, x));
const env = (t, a, b, c, d) => smooth(clamp01((t - a) / (b - a))) * (1 - smooth(clamp01((t - c) / (d - c)))); // окно
function landBase(t) {
  const P = hermite(t);
  // дрожь кистей и мелкие рывки головы (паника) с момента, как поднимает голову
  const shiver = env(t, 1.6, 2.0, 6.95, 7.3);
  for (const S of ['L', 'R']) P[S + '_Hand'].x += shiver * 5 * Math.sin(TAU * 7.5 * t + (S === 'L' ? 0 : 1.7));
  P.Head.y += shiver * 3 * Math.sin(TAU * 5.5 * t + 0.4);
  // дыхание лёжа и стоя (частое)
  const br = Math.sin(TAU * 1.6 * t);
  P.Spine.x += 1.5 * br * env(t, 0.8, 1.1, 7.05, 7.4); P.Chest.x -= 1.5 * br * env(t, 0.8, 1.1, 7.05, 7.4);
  // встряхивает кисти
  const shake = env(t, 6.68, 6.76, 6.98, 7.08);
  for (const S of ['L', 'R']) { P[S + '_Hand'].x += shake * 20 * Math.sin(TAU * 4 * (t - 6.68) + (S === 'L' ? 0 : 0.8)); P[S + '_ForeArm'].bend += shake * 6 * Math.sin(TAU * 4 * (t - 6.68) + 1.2); }
  return P;
}
const lerp = (a, b, w) => a * (1 - w) + b * w; // при w=0 ровно a, при w=1 ровно b
function mixPose(A, B, w) {
  const P = {};
  for (const b of BONES) { const v = {}; for (const f of FIELDS) v[f] = lerp(get(A, [b, f], 0), get(B, [b, f], 0), w); P[b] = v; }
  return P;
}
const W_START = (t) => smooth(clamp01(t / 0.34));
const W_END = (t) => smooth(clamp01((t - (LD - 0.5)) / 0.5));
const fallAt = (t) => fallPose(((t / 2) % 1 + 1) % 1); // падение продолжает махать с той же скоростью (клип fall = 2 с)
const panicAt = (t) => panicPose((((t - LD) / 8) % 1 + 1) % 1); // паника уже идёт к своей фазе 0
function landPose(t) {
  let P = landBase(t);
  const ws = W_START(t); if (ws < 1) P = mixPose(fallAt(t), P, ws);
  const we = W_END(t); if (we > 0) P = mixPose(P, panicAt(t), we);
  return P;
}
// высота таза, при которой нижняя точка тела ровно на полу (по полной сетке)
let SKG = null;
const groundY = (pose) => -minY(SKG, fkQ(poseQuats(pose), [0, 0, 0]))[0];
// опоры по горизонтали: какая точка стоит на месте в этот отрезок (таз двигается так, чтобы она не ехала)
const ANCHORS = [ // [от, до, точка]
  [0.5, 2.05, 'Hips'], // лежит, ладони ползут под плечи: таз лежит на месте
  [2.05, 3.62, 'HANDS'], // отжимается, подтягивает колени, шагает: ладони на месте
  [3.62, 4.75, 'R_Foot'], // встаёт: правая стопа на месте
  [4.75, LD, 'FEET'], // стоит: середина стоп на месте
];
function anchorPoint(fk, a) {
  const p = (n) => fk.pW[BI[n]];
  if (a === 'HANDS') return mul(add(p('L_Hand'), p('R_Hand')), 0.5);
  if (a === 'FEET') return mul(add(p('L_Foot'), p('R_Foot')), 0.5);
  return p(a);
}

// ---- опоры на полу (IK в мировых координатах): ладонь, колено, стопа стоят на месте весь отрезок опоры ----
// точки касания в бинд-позе: кость, точка на поверхности, нормаль наружу
const CPT = {};
for (const S of ['L', 'R']) {
  const sg = S === 'L' ? 1 : -1, d = [dL[0] * sg, dL[1], 0], pn = [PALM_N[0] * sg, PALM_N[1], 0];
  CPT[S + '_palm'] = { bone: S + '_Hand', p: add(add(J[S + '_Hand'], mul(d, 0.075)), mul(pn, 0.027)), n: pn }; // середина ладони (кисть-эллипсоид, толщина 0.027)
  CPT[S + '_knee'] = { bone: S + '_Leg', p: add(J[S + '_Leg'], [0, -0.045, 0.048]) }; // верх голени под коленной чашкой
  CPT[S + '_heel'] = { bone: S + '_Foot', p: [0.104 * sg, 0, -0.045] }; // подошва: пятка
  CPT[S + '_ball'] = { bone: S + '_Foot', p: [0.105 * sg, 0, 0.11] }; // подошва: подушечка
}
const cptW = (f, c) => { const b = BI[c.bone]; return add(f.pW[b], qRot(f.qW[b], sub(c.p, J[c.bone]))); };
const FLOOR_C = 0.002; // точка касания на 2 мм выше пола (решатель пола ставит нижнюю вершину на 0)
// отрезки опоры: lock — точка стоит; slide — едет по полу от прежней точки к новой (end) с лёгкой дугой
// rin/rout — время, за которое конечность приходит в опору и уходит из неё
const underShoulder = (S, dx, dz) => (f) => { const sh = f.pW[BI[S + '_UpperArm']], hp = f.pW[BI.Hips], sg = S === 'L' ? 1 : -1;
  const fw = norm([sh[0] - hp[0], 0, sh[2] - hp[2]]), side = [fw[2] * sg, 0, -fw[0] * sg]; // вбок от плеча (наружу) и назад к тазу
  return add(add([sh[0], 0, sh[2]], mul(side, dx)), mul(fw, -dz)); };
const CONTACTS = [
  { limb: 'L_arm', pts: ['L_palm'], wins: [
    { t0: 0.78, t1: 1.5, mode: 'lock', rin: 0.16, bear: false },
    { t0: 1.5, t1: 2.05, mode: 'slide', arc: 0.015, bear: false },
    { t0: 2.05, t1: 3.64, mode: 'lock', rout: 0.16 }] },
  { limb: 'R_arm', pts: ['R_palm'], wins: [
    { t0: 0.78, t1: 1.5, mode: 'lock', rin: 0.16, bear: false },
    { t0: 1.5, t1: 2.05, mode: 'slide', arc: 0.015, bear: false },
    { t0: 2.05, t1: 3.64, mode: 'lock', rout: 0.16 }] },
  { limb: 'L_leg', pts: ['L_knee'], free: [0, 1, 2, 3], wins: [{ t0: 2.85, t1: 3.95, mode: 'lock', rin: 0.12, rout: 0.1 }] },
  { limb: 'R_leg', pts: ['R_knee'], free: [0, 1, 2, 3], wins: [{ t0: 2.85, t1: 3.27, mode: 'lock', rin: 0.12, rout: 0.1 }] },
  { limb: 'R_leg', pts: ['R_heel', 'R_ball'], wins: [{ t0: 3.62, t1: 5.1, mode: 'lock', rin: 0.12, rout: 0.15 }] },
  { limb: 'L_leg', pts: ['L_heel', 'L_ball'], wins: [{ t0: 4.72, t1: 5.1, mode: 'lock', rin: 0.1, rout: 0.15 }] },
];
const LIMB = {
  arm: { bones: (S) => [S + '_UpperArm', S + '_ForeArm', S + '_Hand'],
    prm: [['UpperArm', 'z'], ['UpperArm', 'y'], ['UpperArm', 'x'], ['UpperArm', 'tw'], ['ForeArm', 'bend'], ['Hand', 'x'], ['Hand', 'z']],
    lim: [[-70, 85], [-80, 60], [-120, 70], [-130, 60], [0, 150], [-60, 60], [-60, 130]] }, // Hand.x ≈ поворот кисти, Hand.z: + = разгибание запястья (ладонь на пол)
  leg: { bones: (S) => [S + '_UpLeg', S + '_Leg', S + '_Foot'],
    prm: [['UpLeg', 'x'], ['UpLeg', 'y'], ['UpLeg', 'z'], ['Leg', 'x'], ['Foot', 'x'], ['Foot', 'z']],
    lim: [[-140, 40], [-8, 8], [-4, 25], [0, 150], [-35, 85], [-8, 8]] }, // без скрутки бедра: голени и стопы не перекрещиваются
};
const TORSO_B = ['Hips', 'Spine', 'Chest', 'Neck', 'Head', 'L_UpLeg', 'R_UpLeg'].map((b) => BI[b]);
function chainFK(base, bones, q) {
  const qW = {}, pW = {};
  for (const b of bones) {
    const par = PARENT[b], pq = qW[par] || base.qW[BI[par]], pp = pW[par] || base.pW[BI[par]];
    qW[b] = qMul(pq, q[b]); pW[b] = add(pp, qRot(pq, sub(J[b], J[par])));
  }
  return { qW, pW };
}
// подбор углов конечности: точки касания в цель, ладонь вниз, предплечье не в тело, как можно ближе к ключевой позе
let LIMB_PTS = null; // по ~80 вершин сетки на конечность (жёстко к доминирующей кости): не уходят под пол
function limbPts(sk) {
  LIMB_PTS = {};
  for (const S of ['L', 'R']) for (const kind of ['arm', 'leg']) {
    const bs = new Set(LIMB[kind].bones(S).map((b) => BI[b])), list = [];
    for (let v = 0; v < sk.n; v++) { const b = sk.dom[v]; if (!bs.has(b)) continue; let m = 0; for (let k = 1; k < 4; k++) if (sk.W[v * 4 + k] > sk.W[v * 4 + m]) m = k; list.push({ bone: BONES[b], o: Array.from(sk.O.slice((v * 4 + m) * 3, (v * 4 + m) * 3 + 3)) }); }
    const step = Math.max(1, Math.floor(list.length / 80)); LIMB_PTS[S + kind] = list.filter((_, i) => i % step === 0);
  }
}
function limbIK(P, base, side, kind, goals, seed, fl = 0, nw = 1, free = null, reg = 1e-8) {
  const L = LIMB[kind], bones = L.bones(side), FP = LIMB_PTS[side + kind];
  const x0 = L.prm.map(([bn, f]) => get(P, [side + '_' + bn, f], 0));
  const make = (x) => { const v = {}; for (const b of bones) v[b] = { ...(P[b] || {}) }; L.prm.forEach(([bn, f], i) => { v[side + '_' + bn][f] = x[i]; }); return v; };
  const cost = (x) => {
    const v = make(x), q = {}; for (const b of bones) q[b] = boneQuat(b, v[b]);
    const ch = chainFK(base, bones, q);
    let c = 0;
    for (const g of goals) { const w = add(ch.pW[g.c.bone], qRot(ch.qW[g.c.bone], sub(g.c.p, J[g.c.bone]))); const d = sub(w, g.tgt); c += dot(d, d); }
    for (const fp of FP || []) { const y = ch.pW[fp.bone][1] + qRot(ch.qW[fp.bone], fp.o)[1] - fl; if (y < 0) c += 4 * y * y; }
    if (kind === 'arm') {
      const pn = qRot(ch.qW[side + '_Hand'], goals[0].c.n); c += nw * 0.0015 * (1 + pn[1]); // ладонь смотрит в пол
      const e = ch.pW[side + '_ForeArm'], w = ch.pW[side + '_Hand'];
      for (let u = 0; u <= 0.8001; u += 0.2) {
        const p = add(e, mul(sub(w, e), u)), r = 0.043 + (0.029 - 0.043) * u + 0.006;
        for (const b of TORSO_B) { const R = base.M[b], d = sub(p, base.pW[b]); const pb = add([R[0] * d[0] + R[3] * d[1] + R[6] * d[2], R[1] * d[0] + R[4] * d[1] + R[7] * d[2], R[2] * d[0] + R[5] * d[1] + R[8] * d[2]], J[BONES[b]]);
          for (const fn of PRIM_BY_BONE[b]) { const dd = fn(pb) - r; if (dd < 0) c += 6 * dd * dd; } }
      }
    }
    x.forEach((v, i) => { c += reg * (v - x0[i]) ** 2; const [lo, hi] = L.lim[i]; if (v < lo || v > hi) c += 1e-4 * Math.max(lo - v, v - hi) ** 2; });
    return c;
  };
  let x = (seed || x0).slice(), best = cost(x);
  for (let step = seed ? 4 : 12; step > 0.02; step /= 2) {
    for (let improved = true, it = 0; improved && it < 40; it++) {
      improved = false;
      for (let i = 0; i < x.length; i++) { if (free && !free.includes(i)) continue; for (const sgn of [1, -1]) {
        const y = x.slice(); y[i] += sgn * step; const c = cost(y);
        if (c < best) { best = c; x = y; improved = true; }
      } }
    }
  }
  // ошибка положения точек касания (без штрафов)
  const v = make(x), q = {}; for (const b of bones) q[b] = boneQuat(b, v[b]);
  const ch = chainFK(base, bones, q); let e2 = 0;
  for (const g of goals) { const w = add(ch.pW[g.c.bone], qRot(ch.qW[g.c.bone], sub(g.c.p, J[g.c.bone]))); const d = sub(w, g.tgt); e2 = Math.max(e2, Math.sqrt(dot(d, d))); }
  return { x, x0, err: e2, cost: best };
}
// для каждой конечности: вес опоры и цель в момент t
function contactAt(C, t) {
  for (const w of C.wins) {
    const rin = w.rin || 0, rout = w.rout || 0;
    if (t < w.t0 - rin || t > w.t1 + rout) continue;
    let k = 1;
    if (t < w.t0) k = smooth((t - (w.t0 - rin)) / rin);
    else if (t > w.t1) k = 1 - smooth((t - w.t1) / rout);
    let tg = w.tgt;
    if (w.mode === 'slide' && w.tgt && t >= w.t0 && t <= w.t1) {
      const u = smooth((t - w.t0) / (w.t1 - w.t0));
      tg = w.tgt.map((T, j) => { const p = w.from[j].map((v, i) => lerp(v, T[i], u)); p[1] += (w.arc || 0) * Math.sin(Math.PI * u); return p; });
    }
    return { k, tg, w };
  }
  return null;
}
// ключи с опорой на пол (fik): в позе ключа (таз в начале координат) ладонь/стопа ставится на пол подбором углов;
// пол = нижняя точка тела без рук ('noarms') или точка касания (например 'L_knee')
const ARM_SKIP = new Set(['L_UpperArm', 'L_ForeArm', 'L_Hand', 'R_UpperArm', 'R_ForeArm', 'R_Hand'].map((b) => BI[b]));
function resolveFloorKeys(sk) {
  const palmOf = {}; // положение ладоней ключа относительно таза (для relKey)
  for (const k of LK) if (k.fik) for (const sp of k.fik) {
    const P = keyPoseOf(k), f = fkQ(poseQuats(P), [0, 0, 0]);
    const fl = sp.floor === 'noarms' ? minY(sk, f, ARM_SKIP)[0] : cptW(f, CPT[sp.floor])[1] - FLOOR_C;
    const S = sp.S, sg = S === 'L' ? 1 : -1;
    let goals;
    if (sp.kind === 'arm') {
      let t;
      if (sp.relKey != null) { const p = palmOf[sp.relKey + S]; t = [p[0], fl + FLOOR_C, p[2]]; }
      else {
        const sh = f.pW[BI[S + '_UpperArm']], hp = f.pW[BI.Hips], fw = norm([sh[0] - hp[0], 0, sh[2] - hp[2]]), side = [fw[2] * sg, 0, -fw[0] * sg];
        t = add(add([sh[0], fl + FLOOR_C, sh[2]], mul(side, sp.dx || 0)), mul(fw, -(sp.dz || 0)));
      }
      goals = [{ c: CPT[S + '_palm'], tgt: t }];
    } else {
      const hl = cptW(f, CPT[S + '_heel']), bl = cptW(f, CPT[S + '_ball']), hd = norm([bl[0] - hl[0], 0, bl[2] - hl[2]]);
      const c0 = add(mul(add([hl[0], 0, hl[2]], [bl[0], 0, bl[2]]), 0.5), mul(hd, sp.dz || 0)), h2 = 0.155 / 2;
      goals = [{ c: CPT[S + '_heel'], tgt: [c0[0] - hd[0] * h2, fl + FLOOR_C, c0[2] - hd[2] * h2] }, { c: CPT[S + '_ball'], tgt: [c0[0] + hd[0] * h2, fl + FLOOR_C, c0[2] + hd[2] * h2] }];
    }
    let r = limbIK(P, f, S, sp.kind, goals, null, fl);
    for (const sd of sp.seeds || []) { const r2 = limbIK(P, f, S, sp.kind, goals, sd, fl); if (r2.cost < r.cost) r = r2; }
    const dst = sp.kind === 'arm' ? k[S] : k[S === 'L' ? 'legL' : 'legR'];
    LIMB[sp.kind].prm.forEach(([bn, fld], i) => { dst[bn] = dst[bn] || {}; dst[bn][fld] = r.x[i]; });
    if (sp.kind === 'arm') palmOf[k.t + S] = goals[0].tgt;
    if (ARGS.has('--dbg')) { const v = {}; for (const b of LIMB[sp.kind].bones(S)) v[b] = { ...P[b] }; LIMB[sp.kind].prm.forEach(([bn, fld], i) => { v[S + '_' + bn][fld] = r.x[i]; }); const q = {}; for (const b of LIMB[sp.kind].bones(S)) q[b] = boneQuat(b, v[b]); const ch = chainFK(f, LIMB[sp.kind].bones(S), q); let mn = 1e9; for (const fp of LIMB_PTS[S + sp.kind]) mn = Math.min(mn, ch.pW[fp.bone][1] + qRot(ch.qW[fp.bone], fp.o)[1]); for (const g of goals) { const w = add(ch.pW[g.c.bone], qRot(ch.qW[g.c.bone], sub(g.c.p, J[g.c.bone]))); console.log('   dbg', g.c.bone, 'got', w.map((x) => x.toFixed(3)).join(','), 'tgt', g.tgt.map((x) => x.toFixed(3)).join(','), 'fl', fl.toFixed(3), 'limbMin', mn.toFixed(3)); } }
    if (ARGS.has('--keys')) console.log(`fik t ${k.t} ${S} ${sp.kind}: ошибка ${(r.err * 1000).toFixed(1)} мм`, LIMB[sp.kind].prm.map(([bn, fld], i) => `${bn}.${fld}=${r.x[i].toFixed(0)}`).join(' '));
  }
  KV = LK.map((k) => BONES.map((b) => FIELDS.map((f) => keyField(k, b, f))));
}
function sampleLand(sk) {
  if (ARGS.has('--dbg')) { for (const nm of ['L_palm', 'L_knee', 'L_heel', 'L_ball']) { const c = CPT[nm], nn = c.n || [0, -1, 0]; let mx = -1e9, cnt = 0; for (let v = 0; v < sk.n; v++) { if (BONES[sk.dom[v]] !== c.bone && !(nm === 'L_knee' && BONES[sk.dom[v]] === 'L_UpLeg')) continue; let p = [0, 0, 0]; for (let m = 0; m < 4; m++) { const w = sk.W[v * 4 + m]; if (!w) continue; const b = sk.B[v * 4 + m]; p = add(p, mul(add(J[BONES[b]], Array.from(sk.O.slice((v * 4 + m) * 3, (v * 4 + m) * 3 + 3))), w)); } const d = dot(sub(p, c.p), nn); if (d > mx) mx = d; cnt++; } console.log('cpt', nm, 'макс. выступ сетки за точку по нормали', (mx * 1000).toFixed(1), 'мм', cnt); } }
  if (!LIMB_PTS) limbPts(sk);
  resolveFloorKeys(sk);
  const n = LN + 1, times = [], poses = [], Q = [], ground = [], fk0 = [];
  for (let s = 0; s < n; s++) {
    const t = s === LN ? LD : LD * s / LN; times.push(t);
    const P = landPose(t); poses.push(P);
    const q = poseQuats(P); Q.push(q);
    const f = fkQ(q, [0, 0, 0]); fk0.push(f);
    // высота таза: конечности в опоре в расчёт не входят (их ставит IK, следя за полом), кроме самих точек касания
    // несущих опор (ладони при отжимании, колени, стопы): самая низкая из них ровно на полу
    let skip = null, yc = -1e9;
    for (const C of CONTACTS) { const a = contactAt(C, t); if (!a || a.k < 0.5) continue;
      skip = skip || new Set(); for (const b of LIMB[C.limb.slice(2)].bones(C.limb[0])) skip.add(BI[b]);
      if (a.w.bear !== false && a.k >= 0.5) for (const nm of C.pts) yc = Math.max(yc, FLOOR_C - cptW(f, CPT[nm])[1]); }
    ground.push(Math.max(yc, -minY(sk, f, skip)[0])); // высота таза, при которой нижняя точка тела ровно на полу
  }
  // свободное падение до касания: парабола, которая встречает решатель пола в момент T_IMP
  const T_IMP = 0.42, iImp = Math.round(T_IMP / LD * LN);
  const yImp = ground[iImp], y0 = J.Hips[1];
  const free = (t) => y0 - (y0 - yImp) * (t / T_IMP) ** 2;
  let tHit = LD;
  for (let s = 0; s < n; s++) if (free(times[s]) <= ground[s]) { tHit = times[s]; break; }
  const bounce = (t) => { const u = t - tHit; if (u <= 0) return 0; if (u < 0.16) return 0.035 * Math.sin(Math.PI * u / 0.16); if (u < 0.26) return 0.01 * Math.sin(Math.PI * (u - 0.16) / 0.1); return 0; };
  // горизонталь: от конца к началу, опоры сшиты без скачков
  const Tx = new Array(n).fill(null), Tz = new Array(n).fill(null);
  const pEnd = panicAt(LD).Hips.t; // = panicPose(0).Hips.t
  let curX = pEnd[0], curZ = pEnd[2];
  for (let a = ANCHORS.length - 1; a >= 0; a--) {
    const [ta, tb, name] = ANCHORS[a];
    const ib = Math.round(tb / LD * LN), ia = Math.round(ta / LD * LN);
    const ap = anchorPoint(fk0[ib], name), PX = ap[0] + curX, PZ = ap[2] + curZ;
    for (let s = ia; s <= ib; s++) { const q = anchorPoint(fk0[s], name); Tx[s] = PX - q[0]; Tz[s] = PZ - q[2]; }
    curX = Tx[ia]; curZ = Tz[ia];
  }
  const iA = Math.round(ANCHORS[0][0] / LD * LN);
  for (let s = 0; s < iA; s++) { const e = smooth(s / iA); Tx[s] = lerp(0, Tx[iA], e); Tz[s] = lerp(0, Tz[iA], e); }
  const hipsFrom = (g) => times.map((t, s) => {
    let y = Math.max(free(t), g[s]) + bounce(t);
    const we = W_END(t);
    if (we > 0) y = lerp(y, groundY(panicAt(t)), we); // как в клипе panic: стопы ровно на полу
    let x = J.Hips[0] + Tx[s], z = J.Hips[2] + Tz[s];
    if (s === 0) { const ft = fallPose(0).Hips.t; x = J.Hips[0] + ft[0]; y = J.Hips[1] + ft[1]; z = J.Hips[2] + ft[2]; }
    if (s === LN) { const pt = panicPose(0).Hips.t; x = J.Hips[0] + pt[0]; y = groundY(panicPose(0)); z = J.Hips[2] + pt[2]; }
    return [x, y, z];
  });
  let hipsAbs = hipsFrom(ground);
  // ---- опоры: цели по позе первого прохода в момент постановки, дальше IK держит их на месте ----
  const snap = (p) => [p[0], FLOOR_C, p[2]];
  for (const C of CONTACTS) {
    let pw = null;
    for (const w of C.wins) {
      const s0 = Math.round(w.t0 / LD * LN), s1 = Math.round(w.t1 / LD * LN);
      const f0 = fkQ(Q[s0], hipsAbs[s0]), f1 = fkQ(Q[s1], hipsAbs[s1]);
      const at = (f) => C.pts.map((nm) => snap(cptW(f, CPT[nm])));
      const chained = pw && Math.abs(pw.t1 - w.t0) < 1e-9;
      const fT = w.tAt != null ? fkQ(Q[Math.round(w.tAt / LD * LN)], hipsAbs[Math.round(w.tAt / LD * LN)]) : f0;
      if (w.mode === 'lock') w.tgt = chained ? pw.tgt : at(fT);
      else { w.from = chained ? pw.tgt : at(f0); w.tgt = w.end ? [snap(w.end(f1))] : at(f1); }
      pw = w;
    }
  }
  const posesIK = poses.slice(), QIK = Q.slice(), ikErr = new Array(n).fill(0);
  const runIK = () => {
    const seeds = {};
    for (let s = 0; s < n; s++) {
      const t = times[s], act = [];
      for (const C of CONTACTS) { const a = contactAt(C, t); if (a) act.push([C, a]); }
      if (!act.length) { posesIK[s] = poses[s]; QIK[s] = Q[s]; for (const k in seeds) delete seeds[k]; continue; }
      const P2 = JSON.parse(JSON.stringify(poses[s]));
      const base = fkQ(poseQuats(P2), hipsAbs[s]);
      let err = 0;
      for (const [C, a] of act) {
        const side = C.limb[0], kind = C.limb.slice(2), id = C.limb + C.pts[0];
        // в заходе/уходе из опоры цель скользит между позой ключа и точкой на полу (IK всё время следит за полом)
        const goals = C.pts.map((nm, j) => ({ c: CPT[nm], tgt: a.k >= 1 ? a.tg[j] : cptW(base, CPT[nm]).map((v, i) => lerp(v, a.tg[j][i], a.k)) }));
        const sd = seeds[id];
        const x0 = LIMB[kind].prm.map(([bn, f]) => get(P2, [side + '_' + bn, f], 0));
        const r = limbIK(P2, base, side, kind, goals, sd ? x0.map((v, i) => v + sd[i]) : null, 0, a.k, C.free || null, 4e-8);
        seeds[id] = r.x.map((v, i) => v - r.x0[i]);
        LIMB[kind].prm.forEach(([bn, f], i) => { P2[side + '_' + bn] = P2[side + '_' + bn] || {}; P2[side + '_' + bn][f] = r.x[i]; });
        if (a.k > 0.99) err = Math.max(err, r.err);
      }
      posesIK[s] = P2; QIK[s] = poseQuats(P2); ikErr[s] = err;
    }
  };
  if (!LIMB_PTS) limbPts(sk);
  runIK(); // высота таза — по позе ключей (решатель пола), IK двигает только руки и ноги
  if (ARGS.has('--steps')) for (let s = 1; s < n; s++) { const dh = Math.hypot(...hipsAbs[s].map((v, i) => v - hipsAbs[s - 1][i])); if (dh > 0.03) console.log('hipstep', times[s].toFixed(3), (dh * 1000).toFixed(0)); }
  if (ARGS.has('--steps')) for (let s = 1; s < n; s++) { let m = 0, wb = ''; BONES.forEach((b, i) => { const d = Math.abs(dot4(QIK[s][i], QIK[s - 1][i])); const ang = 2 * Math.acos(Math.min(1, d)) / D2R; if (ang > m) { m = ang; wb = b; } }); if (m > 12) console.log('step', times[s].toFixed(3), m.toFixed(1), wb, JSON.stringify(posesIK[s][wb]), JSON.stringify(posesIK[s - 1][wb])); }
  const trans = [], rot = BONES.map(() => []), prev = BONES.map(() => null);
  for (let s = 0; s < n; s++) {
    trans.push(...hipsAbs[s]);
    BONES.forEach((b, i) => {
      let q = QIK[s][i];
      if (prev[i] && dot4(prev[i], q) < 0) q = q.map((v) => -v);
      prev[i] = q; rot[i].push(...q);
    });
  }
  console.log(`land: ${LD} с, ${n} ключей, касание пола t=${tHit.toFixed(3)} с, сдвиг таза в начале опор (x,z) = ${Tx[iA].toFixed(3)}, ${Tz[iA].toFixed(3)} м, IK опор: макс. ошибка ${(Math.max(...ikErr) * 1000).toFixed(1)} (t ${times[ikErr.indexOf(Math.max(...ikErr))].toFixed(2)})`);
  if (ARGS.has('--rise')) { // покадрово: поворот корпуса и высота точек касания над полом (мм)
    for (let s = 0; s < n; s += 3) {
      const t = times[s]; if (t < 0.3 || t > 5.2) continue;
      const f = fkQ(QIK[s], hipsAbs[s]);
      const ax = norm(sub(f.pW[BI.Neck], f.pW[BI.Hips])), belly = qRot(f.qW[BI.Chest], [0, 0, 1]);
      const yaw = Math.atan2(ax[0], ax[2]) / D2R, roll = Math.asin(Math.max(-1, Math.min(1, belly[0]))) / D2R;
      const h = (nm) => (cptW(f, CPT[nm])[1] * 1000).toFixed(0).padStart(4);
      const [mn, who] = minY(sk, f);
      console.log(`t ${t.toFixed(2)} yaw ${yaw.toFixed(0).padStart(3)} roll ${roll.toFixed(0).padStart(3)} hips ${hipsAbs[s].map((v) => v.toFixed(2))} | ладони ${h('L_palm')} ${h('R_palm')} | колени ${h('L_knee')} ${h('R_knee')} | пятки ${h('L_heel')} ${h('R_heel')} носки ${h('L_ball')} ${h('R_ball')} | низ ${(mn * 1000).toFixed(0)} ${BONES[sk.dom[who]]} | ik ${(ikErr[s] * 1000).toFixed(1)}`);
    }
  }
  if (ARGS.has('--keys')) {
    for (const k of LK) {
      const s = Math.round(k.t / LD * LN), f = fkQ(QIK[s], hipsAbs[s]);
      const P = (nm) => f.pW[BI[nm]].map((v) => v.toFixed(2)).join(',');
      const [, who] = minY(sk, f);
      console.log(`t ${k.t.toFixed(2)} low ${BONES[sk.dom[who]]} hips ${hipsAbs[s].map((v) => v.toFixed(2))} | Lhand ${P('L_Hand')} Rhand ${P('R_Hand')} | Lknee ${P('L_Leg')} Rknee ${P('R_Leg')} | Lfoot ${P('L_Foot')} Rfoot ${P('R_Foot')} | head ${P('Head')}`);
    }
  }
  return { name: 'land', times, rot, trans };
}

// ================= glTF =================
function writeGlb(mesh, clips, out, quant) {
  const { P, N, T, JOINTS, WEIGHTS, mn, mx } = mesh;
  const chunks = []; let byteLen = 0;
  const bufferViews = [], accessors = [];
  function pushData(typed, target, stride) {
    const pad = (4 - (byteLen % 4)) % 4; if (pad) { chunks.push(Buffer.alloc(pad)); byteLen += pad; }
    const buf = Buffer.from(typed.buffer, typed.byteOffset, typed.byteLength);
    bufferViews.push({ buffer: 0, byteOffset: byteLen, byteLength: buf.length, ...(stride ? { byteStride: stride } : {}), ...(target ? { target } : {}) });
    chunks.push(buf); byteLen += buf.length;
    return bufferViews.length - 1;
  }
  function accessor(typed, type, compType, count, target, extra, stride) {
    const bv = pushData(typed, target, stride);
    accessors.push({ bufferView: bv, componentType: compType, count, type, ...(extra || {}) });
    return accessors.length - 1;
  }
  const nv = P.length;
  let aPos, aNor, aW, deq = null;
  if (!quant) {
    const pos = new Float32Array(nv * 3), nor = new Float32Array(nv * 3);
    P.forEach((p, i) => { pos.set(p, i * 3); nor.set(N[i], i * 3); });
    aPos = accessor(pos, 'VEC3', 5126, nv, 34962, { min: mn, max: mx });
    aNor = accessor(nor, 'VEC3', 5126, nv, 34962);
  } else {
    // KHR_mesh_quantization: позиции int16 normalized (шаг ≈ 0.03 мм), нормали int8 normalized;
    // деквантование (сдвиг + масштаб) зашито в обратные бинд-матрицы, как делает gltfpack для скин-сеток
    const c = mul(add(mn, mx), 0.5), s = Math.max(mx[0] - mn[0], mx[1] - mn[1], mx[2] - mn[2]) / 2 * 1.0001;
    deq = { c, s };
    const pos = new Int16Array(nv * 4), nor = new Int8Array(nv * 4);
    const qmn = [32767, 32767, 32767], qmx = [-32767, -32767, -32767];
    P.forEach((p, i) => { for (let a = 0; a < 3; a++) { const q = Math.round((p[a] - c[a]) / s * 32767); pos[i * 4 + a] = q; qmn[a] = Math.min(qmn[a], q); qmx[a] = Math.max(qmx[a], q); } });
    N.forEach((n, i) => { for (let a = 0; a < 3; a++) nor[i * 4 + a] = Math.round(n[a] * 127); });
    aPos = accessor(pos, 'VEC3', 5122, nv, 34962, { normalized: true, min: qmn.map((v) => v / 32767), max: qmx.map((v) => v / 32767) }, 8);
    aNor = accessor(nor, 'VEC3', 5120, nv, 34962, { normalized: true }, 4);
  }
  const aJ = accessor(JOINTS, 'VEC4', 5121, nv, 34962);
  if (!quant) aW = accessor(WEIGHTS, 'VEC4', 5126, nv, 34962);
  else {
    const w8 = new Uint8Array(nv * 4);
    for (let i = 0; i < nv; i++) {
      let sum = 0, big = 0;
      for (let m = 0; m < 4; m++) { w8[i * 4 + m] = Math.round(WEIGHTS[i * 4 + m] * 255); sum += w8[i * 4 + m]; if (WEIGHTS[i * 4 + m] > WEIGHTS[i * 4 + big]) big = m; }
      w8[i * 4 + big] += 255 - sum; // сумма ровно 255
    }
    aW = accessor(w8, 'VEC4', 5121, nv, 34962, { normalized: true });
  }
  const idx = nv > 65535 ? new Uint32Array(T.length * 3) : new Uint16Array(T.length * 3);
  T.forEach((t, i) => idx.set(t, i * 3));
  const aIdx = accessor(idx, 'SCALAR', idx instanceof Uint32Array ? 5125 : 5123, idx.length, 34963);
  const ibm = new Float32Array(BONES.length * 16);
  BONES.forEach((b, i) => {
    const p = J[b];
    if (!deq) ibm.set([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, -p[0], -p[1], -p[2], 1], i * 16);
    else { const { c, s } = deq; ibm.set([s, 0, 0, 0, 0, s, 0, 0, 0, 0, s, 0, c[0] - p[0], c[1] - p[1], c[2] - p[2], 1], i * 16); } // IBM · деквант
  });
  const aIbm = accessor(ibm, 'MAT4', 5126, BONES.length);

  // узлы: 0 = Figure, 1 = Body (меш), 2.. = кости
  const nodes = [{ name: 'Figure', children: [1, 2] }, { name: 'Body', mesh: 0, skin: 0 }];
  BONES.forEach((b) => {
    const par = PARENT[b], p = J[b], pp = par ? J[par] : [0, 0, 0];
    nodes.push({ name: b, translation: sub(p, pp) });
  });
  BONES.forEach((b, i) => {
    const kids = BONES.map((c, j) => (PARENT[c] === b ? j + 2 : -1)).filter((x) => x >= 0);
    if (kids.length) nodes[i + 2].children = kids;
  });
  const animations = clips.map((c) => {
    const tIn = Float32Array.from(c.times);
    const aIn = accessor(tIn, 'SCALAR', 5126, tIn.length, undefined, { min: [tIn[0]], max: [tIn[tIn.length - 1]] });
    const samplers = [], channels = [];
    BONES.forEach((b, i) => {
      let out;
      if (!quant) out = accessor(Float32Array.from(c.rot[i]), 'VEC4', 5126, tIn.length);
      else out = accessor(Int16Array.from(c.rot[i], (v) => Math.round(v * 32767)), 'VEC4', 5122, tIn.length, undefined, { normalized: true });
      samplers.push({ input: aIn, output: out, interpolation: 'LINEAR' });
      channels.push({ sampler: samplers.length - 1, target: { node: i + 2, path: 'rotation' } });
    });
    const outT = accessor(Float32Array.from(c.trans), 'VEC3', 5126, tIn.length);
    samplers.push({ input: aIn, output: outT, interpolation: 'LINEAR' });
    channels.push({ sampler: samplers.length - 1, target: { node: 2, path: 'translation' } });
    return { name: c.name, samplers, channels };
  });
  const gltf = {
    asset: { version: '2.0', generator: 'arscny build-figure.mjs (procedural SDF + surface nets)' },
    ...(quant ? { extensionsUsed: ['KHR_mesh_quantization'], extensionsRequired: ['KHR_mesh_quantization'] } : {}),
    scene: 0, scenes: [{ nodes: [0] }], nodes,
    meshes: [{ name: 'Body', primitives: [{ attributes: { POSITION: aPos, NORMAL: aNor, JOINTS_0: aJ, WEIGHTS_0: aW }, indices: aIdx, material: 0 }] }],
    materials: [{ name: 'MatteBlack', pbrMetallicRoughness: { baseColorFactor: [0.018, 0.018, 0.02, 1], metallicFactor: 0, roughnessFactor: 0.62 } }],
    skins: [{ name: 'Rig', inverseBindMatrices: aIbm, joints: BONES.map((_, i) => i + 2), skeleton: 2 }],
    animations, accessors, bufferViews, buffers: [{ byteLength: 0 }],
  };
  let bin = Buffer.concat(chunks); const bpad = (4 - (bin.length % 4)) % 4; bin = Buffer.concat([bin, Buffer.alloc(bpad)]);
  gltf.buffers[0].byteLength = bin.length;
  let json = Buffer.from(JSON.stringify(gltf)); const jpad = (4 - (json.length % 4)) % 4; json = Buffer.concat([json, Buffer.alloc(jpad, 0x20)]);
  const head = Buffer.alloc(12); head.writeUInt32LE(0x46546c67, 0); head.writeUInt32LE(2, 4); head.writeUInt32LE(12 + 8 + json.length + 8 + bin.length, 8);
  const jh = Buffer.alloc(8); jh.writeUInt32LE(json.length, 0); jh.writeUInt32LE(0x4e4f534a, 4);
  const bh = Buffer.alloc(8); bh.writeUInt32LE(bin.length, 0); bh.writeUInt32LE(0x004e4942, 4);
  const glb = Buffer.concat([head, jh, json, bh, bin]);
  writeFileSync(out, glb);
  console.log(`wrote ${out}: ${(glb.length / 1024).toFixed(0)} KB, verts ${nv}, tris ${T.length}, bones ${BONES.length}, clips ${clips.map((c) => `${c.name} ${c.times[c.times.length - 1]}s/${c.times.length}`).join(', ')}`);
}

// ================= проверки =================
const BODY_BONES = ['Hips', 'Spine', 'Chest', 'Neck', 'Head', 'L_UpLeg', 'R_UpLeg', 'L_Leg', 'R_Leg'].map((b) => BI[b]);
const ARM_TIP = new Set(['L_ForeArm', 'L_Hand', 'R_ForeArm', 'R_Hand'].map((b) => BI[b]));
function clipFrameFK(c, s) {
  const q = BONES.map((_, i) => c.rot[i].slice(s * 4, s * 4 + 4));
  return fkQ(q, c.trans.slice(s * 3, s * 3 + 3));
}
// глубина, на которую кисти/предплечья входят в туловище, голову и ноги (по примитивам в бинд-пространстве кости)
function armPenetration(sk, fk) {
  let worst = 0, where = '';
  const v3 = [0, 0, 0];
  for (let v = 0; v < sk.n; v++) {
    if (!ARM_TIP.has(sk.dom[v])) continue;
    skinVert(sk, fk, v, v3);
    for (const b of BODY_BONES) {
      const R = fk.M[b], p = fk.pW[b], d = [v3[0] - p[0], v3[1] - p[1], v3[2] - p[2]];
      const lb = [R[0] * d[0] + R[3] * d[1] + R[6] * d[2], R[1] * d[0] + R[4] * d[1] + R[7] * d[2], R[2] * d[0] + R[5] * d[1] + R[8] * d[2]];
      const pb = add(lb, J[BONES[b]]);
      for (const f of PRIM_BY_BONE[b]) { const dd = f(pb); if (dd < worst) { worst = dd; where = BONES[sk.dom[v]] + '→' + BONES[b]; } }
    }
  }
  return [worst, where];
}
function stepStats(c) { // максимальный поворот кости и сдвиг таза между соседними ключами
  let maxA = 0, at = 0, maxT = 0;
  for (let s = 1; s < c.times.length; s++) {
    for (let i = 0; i < BONES.length; i++) {
      const a = c.rot[i].slice((s - 1) * 4, s * 4), b = c.rot[i].slice(s * 4, s * 4 + 4);
      const ang = 2 * Math.acos(Math.min(1, Math.abs(dot4(a, b)))) / D2R;
      if (ang > maxA) { maxA = ang; at = s; }
    }
    const d = Math.hypot(c.trans[s * 3] - c.trans[s * 3 - 3], c.trans[s * 3 + 1] - c.trans[s * 3 - 2], c.trans[s * 3 + 2] - c.trans[s * 3 - 1]);
    maxT = Math.max(maxT, d);
  }
  const dt = c.times[1] - c.times[0];
  return { maxStepDeg: +maxA.toFixed(2), atT: +(at * dt).toFixed(3), perSecDeg: +(maxA / dt).toFixed(0), maxHipsStepMm: +(maxT * 1000).toFixed(1) };
}
function seam(cA, sA, cB, sB) { // невязка между кадром sA клипа A и кадром sB клипа B
  let maxA = 0, maxT = 0;
  for (let i = 0; i < BONES.length; i++) {
    const a = cA.rot[i].slice(sA * 4, sA * 4 + 4), b = cB.rot[i].slice(sB * 4, sB * 4 + 4);
    let d = 0; const sg = dot4(a, b) < 0 ? -1 : 1; for (let k = 0; k < 4; k++) d = Math.max(d, Math.abs(a[k] - sg * b[k])); maxA = Math.max(maxA, d); // по компонентам кватерниона
  }
  for (let k = 0; k < 3; k++) maxT = Math.max(maxT, Math.abs(cA.trans[sA * 3 + k] - cB.trans[sB * 3 + k]));
  return { maxBoneDeg: maxA, maxHipsM: maxT };
}
// «щипание»: во сколько раз сжимается площадь треугольников при скиннинге (1 = как в бинд-позе)
function pinch(mesh, sk, fk, rest) {
  const n = sk.n, X = new Float32Array(n * 3), v3 = [0, 0, 0];
  for (let v = 0; v < n; v++) { skinVert(sk, fk, v, v3); X[v * 3] = v3[0]; X[v * 3 + 1] = v3[1]; X[v * 3 + 2] = v3[2]; }
  let mn = 1e9, bad = 0, who = -1;
  mesh.T.forEach((t, i) => {
    if (rest[i] < rest.small) return;
    const a = t[0] * 3, b = t[1] * 3, c = t[2] * 3;
    const u = [X[b] - X[a], X[b + 1] - X[a + 1], X[b + 2] - X[a + 2]], w = [X[c] - X[a], X[c + 1] - X[a + 1], X[c + 2] - X[a + 2]];
    const r = len(cross(u, w)) / rest[i]; if (r < mn) { mn = r; who = t[0]; } if (r < 0.25) bad++;
  });
  return [mn, bad, BONES[sk.dom[who]]];
}
function restAreas(mesh) { const r = mesh.T.map((t) => len(cross(sub(mesh.P[t[1]], mesh.P[t[0]]), sub(mesh.P[t[2]], mesh.P[t[0]])))); const srt = r.slice().sort((a, b) => a - b); r.small = srt[srt.length >> 1] * 0.1; return r; }
function checkClips(label, sk, clips, every = 2, mesh = null) {
  const rest = mesh && restAreas(mesh);
  for (const c of clips) {
    let floor = 1e9, fAt = 0, pen = 0, pAt = 0, pWhere = '', pmin = 1e9, pbad = 0, pmAt = 0, pWho = '';
    for (let s = 0; s < c.times.length; s += every) {
      const fk = clipFrameFK(c, s);
      if (c.name === 'land' || c.name === 'panic') { const [m] = minY(sk, fk); if (m < floor) { floor = m; fAt = c.times[s]; } }
      const [p, w] = armPenetration(sk, fk); if (p < pen) { pen = p; pAt = c.times[s]; pWhere = w; }
      if (p < -0.012 && ARGS.has('--pen')) console.log('  pen', label, c.name, c.times[s].toFixed(3), (p * 1000).toFixed(1), w);
      if (rest) { const [m, b, wb] = pinch(mesh, sk, fk, rest); if (m < pmin) { pmin = m; pmAt = c.times[s]; pWho = wb; } pbad = Math.max(pbad, b); }
    }
    console.log(`[${label}] ${c.name}: ${c.name !== 'fall' ? `пол: мин. y ${(floor * 1000).toFixed(1)} мм (t ${fAt.toFixed(2)})` : 'пол: в воздухе'}; руки в тело: ${(pen * 1000).toFixed(1)} мм (t ${pAt.toFixed(2)} ${pWhere});${rest ? ` щипание: мин. площадь треуг. ${pmin.toFixed(3)} (t ${pmAt.toFixed(2)} ${pWho}), треуг. <0.25: до ${pbad}` : ''} шаг`, JSON.stringify(stepStats(c)));
  }
}

// ================= сборка =================
const t0 = Date.now();
const FULL = buildMesh(VOX);
const SK = skinPrep(FULL); SKG = SK;
const FALL = sampleClip('fall', fallPose, 2.0, 96), PANIC = sampleClip('panic', panicPose, 8.0, 320);
// panic стоит на полу: высота таза такая, что нижняя точка стоп ровно на y = 0 (как в land)
for (let s = 0; s < PANIC.times.length; s++) PANIC.trans[s * 3 + 1] = groundY(panicPose((s % 320) / 320));
const LAND = sampleLand(SK);
const CLIPS = [FALL, PANIC, LAND];
writeGlb(FULL, CLIPS, OUT, false);
const WEB = ARGS.has('--dry') ? null : buildMesh(VOX_WEB);
if (WEB) writeGlb(WEB, CLIPS, OUT_WEB, true);
// швы
const sFL = seam(FALL, 0, LAND, 0), sLP = seam(LAND, LAND.times.length - 1, PANIC, 0), sPP = seam(PANIC, PANIC.times.length - 1, PANIC, 0);
console.log(`шов panic(конец) → panic(0): кватернионы ${sPP.maxBoneDeg.toExponential(2)}, таз ${sPP.maxHipsM.toExponential(2)} м`);
console.log(`шов fall(0) → land(0): кватернионы ${sFL.maxBoneDeg.toExponential(2)}, таз ${sFL.maxHipsM.toExponential(2)} м`);
console.log(`шов land(конец) → panic(0): кватернионы ${sLP.maxBoneDeg.toExponential(2)}, таз ${sLP.maxHipsM.toExponential(2)} м`);
if (!ARGS.has('--fast')) {
  checkClips('full', SK, CLIPS, 2, FULL);
  if (WEB) checkClips('web', skinPrep(WEB), CLIPS, 2, WEB);
}
console.log('total', Date.now() - t0, 'ms');
