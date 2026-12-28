// Скелет Atlas: те же 19 костей и иерархия, что у манекена (preview/figure/man.glb).
// Координаты: метры, Y вверх, лицом к +Z, левая сторона человека = +X. Повороты покоя единичные.
// SOLE: модель поднята на толщину подошвы кроссовок (стопа стоит в подошве, низ подошвы = y 0).

export const SOLE = 0.025;
export const BONES = ['Hips', 'Spine', 'Chest', 'Neck', 'Head',
  'L_Shoulder', 'L_UpperArm', 'L_ForeArm', 'L_Hand', 'R_Shoulder', 'R_UpperArm', 'R_ForeArm', 'R_Hand',
  'L_UpLeg', 'L_Leg', 'L_Foot', 'R_UpLeg', 'R_Leg', 'R_Foot'];
export const BI = Object.fromEntries(BONES.map((b, i) => [b, i]));
const PARENT_N = {
  Hips: null, Spine: 'Hips', Chest: 'Spine', Neck: 'Chest', Head: 'Neck',
  L_Shoulder: 'Chest', L_UpperArm: 'L_Shoulder', L_ForeArm: 'L_UpperArm', L_Hand: 'L_ForeArm',
  R_Shoulder: 'Chest', R_UpperArm: 'R_Shoulder', R_ForeArm: 'R_UpperArm', R_Hand: 'R_ForeArm',
  L_UpLeg: 'Hips', L_Leg: 'L_UpLeg', L_Foot: 'L_Leg', R_UpLeg: 'Hips', R_Leg: 'R_UpLeg', R_Foot: 'R_Leg',
};
export const PARENT = BONES.map((b) => (PARENT_N[b] ? BI[PARENT_N[b]] : -1));
export const MIRROR = BONES.map((b) => BI[b.startsWith('L_') ? 'R_' + b.slice(2) : b.startsWith('R_') ? 'L_' + b.slice(2) : b]);

// Суставы подобраны по срезам исходной сетки Atlas (preview/atlas/tools/slices.mjs, arm.mjs), до подъёма на SOLE.
const J0 = {
  Hips: [0, 0.99, -0.01], Spine: [0, 1.09, -0.01], Chest: [0, 1.27, -0.012], Neck: [0, 1.52, -0.025], Head: [0, 1.635, -0.01],
  L_Shoulder: [0.035, 1.49, -0.02], L_UpperArm: [0.195, 1.445, -0.02], L_ForeArm: [0.335, 1.213, 0.0], L_Hand: [0.447, 1.032, 0.02],
  L_UpLeg: [0.092, 0.945, 0.0], L_Leg: [0.128, 0.525, -0.008], L_Foot: [0.136, 0.085, -0.03],
};
export const J = BONES.map((b) => {
  const m = b.startsWith('R_') ? J0['L_' + b.slice(2)] : J0[b];
  const p = m.slice(); if (b.startsWith('R_')) p[0] = -p[0]; p[1] += SOLE; return p;
});

// ---------- векторы и кватернионы ----------
export const add = (a, b) => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
export const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
export const mul = (a, s) => [a[0] * s, a[1] * s, a[2] * s];
export const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
export const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
export const len = (a) => Math.hypot(a[0], a[1], a[2]);
export const norm = (a) => mul(a, 1 / (len(a) || 1));
export const lerp3 = (a, b, t) => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];
export const clamp = (x, a, b) => Math.min(b, Math.max(a, x));
export const smoothstep = (a, b, x) => { const t = clamp((x - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); };
export function qMul(a, b) {
  return [a[3] * b[0] + a[0] * b[3] + a[1] * b[2] - a[2] * b[1], a[3] * b[1] - a[0] * b[2] + a[1] * b[3] + a[2] * b[0],
    a[3] * b[2] + a[0] * b[1] - a[1] * b[0] + a[2] * b[3], a[3] * b[3] - a[0] * b[0] - a[1] * b[1] - a[2] * b[2]];
}
export const qInv = (q) => [-q[0], -q[1], -q[2], q[3]];
export const qNorm = (q) => { const l = Math.hypot(...q); return q.map((v) => v / l); };
export const qAxis = (a, ang) => { const s = Math.sin(ang / 2); return [a[0] * s, a[1] * s, a[2] * s, Math.cos(ang / 2)]; };
export function qRot(q, v) {
  const [x, y, z, w] = q, ix = w * v[0] + y * v[2] - z * v[1], iy = w * v[1] + z * v[0] - x * v[2], iz = w * v[2] + x * v[1] - y * v[0], iw = -x * v[0] - y * v[1] - z * v[2];
  return [ix * w + iw * -x + iy * -z - iz * -y, iy * w + iw * -y + iz * -x - ix * -z, iz * w + iw * -z + ix * -y - iy * -x];
}
// кратчайший поворот, переводящий направление a в направление b
export function qFromTo(a, b) {
  a = norm(a); b = norm(b); const d = dot(a, b);
  if (d > 0.999999) return [0, 0, 0, 1];
  if (d < -0.999999) { let ax = cross([1, 0, 0], a); if (len(ax) < 1e-6) ax = cross([0, 1, 0], a); return qAxis(norm(ax), Math.PI); }
  const c = cross(a, b); return qNorm([c[0], c[1], c[2], 1 + d]);
}
export function qMat(q) {
  const [x, y, z, w] = q;
  return [1 - 2 * (y * y + z * z), 2 * (x * y - z * w), 2 * (x * z + y * w),
    2 * (x * y + z * w), 1 - 2 * (x * x + z * z), 2 * (y * z - x * w),
    2 * (x * z - y * w), 2 * (y * z + x * w), 1 - 2 * (x * x + y * y)];
}
export const dot4 = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2] + a[3] * b[3];

// FK: локальные повороты (повороты покоя единичные) + абсолютная позиция Hips → мировые повороты и позиции суставов
export function fk(quats, hips, joints = J, parent = PARENT) {
  const qW = [], pW = [];
  for (let i = 0; i < quats.length; i++) {
    const p = parent[i];
    if (p < 0) { qW[i] = quats[i]; pW[i] = hips.slice(); continue; }
    qW[i] = qMul(qW[p], quats[i]);
    pW[i] = add(pW[p], qRot(qW[p], sub(joints[i], joints[p])));
  }
  return { qW, pW, M: qW.map(qMat) };
}
// линейный скиннинг одной вершины (бинд = единичные повороты, суставы joints)
export function skinVert(P, Jn, W, v, F, joints, out) {
  let x = 0, y = 0, z = 0;
  const px = P[v * 3], py = P[v * 3 + 1], pz = P[v * 3 + 2];
  for (let m = 0; m < 4; m++) {
    const w = W[v * 4 + m]; if (!w) continue; const b = Jn[v * 4 + m], R = F.M[b], o = joints[b], t = F.pW[b];
    const dx = px - o[0], dy = py - o[1], dz = pz - o[2];
    x += w * (R[0] * dx + R[1] * dy + R[2] * dz + t[0]); y += w * (R[3] * dx + R[4] * dy + R[5] * dz + t[1]); z += w * (R[6] * dx + R[7] * dy + R[8] * dz + t[2]);
  }
  out[0] = x; out[1] = y; out[2] = z; return out;
}

// ---------- капсулы костей: метка ближайшей кости ----------
export function boneSegments(handTipL, toeTipL) {
  const S = SOLE, seg = {};
  seg.Hips = [[0, 0.95 + S, -0.012], J[BI.Spine], 0.125];
  seg.Spine = [J[BI.Spine], J[BI.Chest], 0.125];
  seg.Chest = [J[BI.Chest], [0, 1.47 + S, -0.02], 0.135];
  seg.Neck = [J[BI.Neck], J[BI.Head], 0.058];
  seg.Head = [J[BI.Head], [0, 1.78 + S, 0.01], 0.085];
  for (const [s, sg] of [['L_', 1], ['R_', -1]]) {
    const X = (p) => [p[0] * sg, p[1], p[2]];
    seg[s + 'Shoulder'] = [J[BI[s + 'Shoulder']], J[BI[s + 'UpperArm']], 0.05];
    seg[s + 'UpperArm'] = [J[BI[s + 'UpperArm']], J[BI[s + 'ForeArm']], 0.052];
    seg[s + 'ForeArm'] = [J[BI[s + 'ForeArm']], J[BI[s + 'Hand']], 0.042];
    seg[s + 'Hand'] = [J[BI[s + 'Hand']], X(handTipL), 0.04];
    seg[s + 'UpLeg'] = [J[BI[s + 'UpLeg']], J[BI[s + 'Leg']], 0.085];
    seg[s + 'Leg'] = [J[BI[s + 'Leg']], J[BI[s + 'Foot']], 0.055];
    seg[s + 'Foot'] = [J[BI[s + 'Foot']], X(toeTipL), 0.045];
  }
  return BONES.map((b) => seg[b]);
}
export function segDist(p, a, b) {
  const ab = sub(b, a), t = clamp(dot(sub(p, a), ab) / dot(ab, ab), 0, 1);
  return len(sub(p, add(a, mul(ab, t))));
}
export function capLabel(segs, p) {
  let best = 0, bd = Infinity;
  for (let i = 0; i < segs.length; i++) {
    const nm = BONES[i];
    if (nm.startsWith('L_') && p[0] < -0.01) continue;
    if (nm.startsWith('R_') && p[0] > 0.01) continue;
    const d = segDist(p, segs[i][0], segs[i][1]) - segs[i][2];
    if (d < bd) { bd = d; best = i; }
  }
  return best;
}
