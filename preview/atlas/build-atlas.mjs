// Atlas: замена чёрного манекена на модель пользователя (Downloads/Atlas.glb → preview/atlas/source/Atlas.glb).
// Что делает:
//   1. геометрия (кэшируется в build/geometry.v8): голова с шеей и кисти из исходной сетки (прорежены),
//      одежда геометрией — худи (капюшон складкой вокруг шеи, карман-кенгуру, шнурки, резинки), штаны-трубы, кроссовки;
//   2. риг: те же 19 костей и иерархия, что у preview/figure/man.glb; веса по капсулам костей + диффузия по сетке тела,
//      одежда берёт веса с ближайшей точки тела (с масками костей) и сглаживается по своей сетке;
//   3. клипы fall / land / panic: РЕТАРГЕТ из ../figure/man.glb в момент запуска (поправка позы покоя по направлениям костей,
//      масштаб траектории таза, решатель пола: в land/panic стопы и тело на y = 0, касания ладоней сохраняются IK);
//   4. запись atlas.glb (полная) и atlas-web.glb (облегчённая, KHR_mesh_quantization) + проверки.
// Запуск:  node preview/atlas/build-atlas.mjs            (перезапускать после каждого изменения man.glb)
//          node preview/atlas/build-atlas.mjs --geom     (пересобрать и геометрию, без кэша)
import { readFileSync, writeFileSync, existsSync, mkdirSync, statSync, readdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import v8 from 'node:v8';
import { buildGeometry } from './lib/geometry.mjs';
import { readRigClips, sampleChannel, writeGlb } from './lib/glb.mjs';
import { vertexNormals } from './lib/sdf.mjs';
import {
  SOLE, BONES, BI, PARENT, MIRROR, J, fk, skinVert, capLabel, qMul, qInv, qFromTo, qRot, qNorm, qAxis, dot4,
  sub, add, mul, dot, norm, len, cross, clamp, smoothstep,
} from './lib/rig.mjs';

const DIR = dirname(fileURLToPath(import.meta.url));
const SRC = join(DIR, 'source', 'Atlas.glb');
const MAN = join(DIR, '..', 'figure', 'man.glb');
const OUT = join(DIR, 'atlas.glb'), OUT_WEB = join(DIR, 'atlas-web.glb');
const BUILD = join(DIR, 'build'); if (!existsSync(BUILD)) mkdirSync(BUILD);
const ARGS = new Set(process.argv.slice(2));
const log = (...a) => console.log(...a);

// бюджет треугольников по кускам: full = для осмотра, web = для сайта
const LOD = {
  full: { head: 9000, hand: 7000, Hoodie: 46000, L_Sleeve: 10000, Pants: 34000, L_Sneaker: 7000 },
  web: { head: 2600, hand: 2300, Hoodie: 15500, L_Sleeve: 3300, Pants: 11000, L_Sneaker: 2500 },
};

// ================= 1. геометрия (кэш) =================
const CACHE = join(BUILD, 'geometry.v8');
function newest(paths) { return Math.max(...paths.map((p) => statSync(p).mtimeMs)); }
const libFiles = readdirSync(join(DIR, 'lib')).map((f) => join(DIR, 'lib', f));
let geo;
const cacheKey = JSON.stringify(LOD);
if (!ARGS.has('--geom') && existsSync(CACHE) && statSync(CACHE).mtimeMs > newest([SRC, ...libFiles.filter((f) => !f.endsWith('glb.mjs'))])) {
  geo = v8.deserialize(readFileSync(CACHE));
  if (geo.cacheKey !== cacheKey) geo = null; else log('геометрия: из кэша build/geometry.v8 (пересобрать: --geom)');
}
if (!geo) {
  log('геометрия: сборка…');
  geo = buildGeometry(SRC, LOD, log);
  geo.cacheKey = cacheKey;
  writeFileSync(CACHE, v8.serialize(geo));
}

// ================= 2. веса =================
// 2а. тело (прореженное): метка ближайшей капсулы → диффузия по рёбрам сетки
function adjacency(P, T) {
  const n = P.length / 3, nb = Array.from({ length: n }, () => new Set());
  for (let f = 0; f < T.length; f += 3) for (let k = 0; k < 3; k++) { const a = T[f + k], b = T[f + (k + 1) % 3]; nb[a].add(b); nb[b].add(a); }
  return nb.map((s) => Int32Array.from(s));
}
function diffuse(Wt, nb, iters, fixed) {
  const nbn = BONES.length, n = nb.length; let A = Wt, B = new Float64Array(A.length);
  for (let it = 0; it < iters; it++) {
    for (let v = 0; v < n; v++) {
      if (fixed && fixed[v]) { for (let b = 0; b < nbn; b++) B[v * nbn + b] = A[v * nbn + b]; continue; }
      const ns = nb[v]; const k = 1 / (ns.length + 1);
      for (let b = 0; b < nbn; b++) { let s = A[v * nbn + b]; for (let i = 0; i < ns.length; i++) s += A[ns[i] * nbn + b]; B[v * nbn + b] = s * k; }
    }
    const t = A; A = B; B = t;
  }
  return A;
}
const NB = BONES.length;
const body = geo.bodyLow;
const bodyN = body.P.length / 3;
const dirFA_L = norm(sub(J[BI.L_Hand], J[BI.L_ForeArm]));
let bodyW;
{
  const W0 = new Float64Array(bodyN * NB), fixed = new Uint8Array(bodyN);
  for (let v = 0; v < bodyN; v++) {
    const p = [body.P[v * 3], body.P[v * 3 + 1], body.P[v * 3 + 2]];
    let b = capLabel(geo.segs, p);
    const sx = p[0] >= 0 ? 'L_' : 'R_', dFA = [dirFA_L[0] * (p[0] >= 0 ? 1 : -1), dirFA_L[1], dirFA_L[2]];
    if (Math.abs(p[0]) > 0.2 && dot(sub(p, J[BI[sx + 'Hand']]), dFA) > 0.03) { b = BI[sx + 'Hand']; fixed[v] = 1; } // пальцы и ладонь жёстко на кисти
    if (p[1] > J[BI.Head][1] + 0.04 && Math.abs(p[0]) < 0.13) { b = BI.Head; fixed[v] = 1; }
    W0[v * NB + b] = 1;
  }
  bodyW = diffuse(W0, adjacency(body.P, body.T), 22, fixed);
}
// 2б. перенос на куски: ближайшая вершина тела, у которой разрешённые кости дают ≥ 50 % веса
const HASH = 0.02;
const hash = new Map();
for (let v = 0; v < bodyN; v++) { const k = [0, 1, 2].map((a) => Math.floor(body.P[v * 3 + a] / HASH)).join(','); (hash.get(k) || hash.set(k, []).get(k)).push(v); }
const names = (arr) => new Set(arr.map((b) => BI[b]));
const MASKS = {
  head: names(['Spine', 'Chest', 'Neck', 'Head']),
  handL: names(['L_ForeArm', 'L_Hand']), handR: names(['R_ForeArm', 'R_Hand']),
  torso: names(['Hips', 'Spine', 'Chest', 'Neck', 'L_Shoulder', 'R_Shoulder', 'L_UpperArm', 'R_UpperArm']),
  sleeveL: names(['Chest', 'L_Shoulder', 'L_UpperArm', 'L_ForeArm', 'L_Hand']), sleeveR: names(['Chest', 'R_Shoulder', 'R_UpperArm', 'R_ForeArm', 'R_Hand']),
  pants: names(['Hips', 'Spine', 'L_UpLeg', 'L_Leg', 'R_UpLeg', 'R_Leg']),
  shoeL: names(['L_Leg', 'L_Foot']), shoeR: names(['R_Leg', 'R_Foot']),
};
const SMOOTH = { head: 3, handL: 2, handR: 2, torso: 10, sleeveL: 8, sleeveR: 8, pants: 14, shoeL: 4, shoeR: 4 };
function pieceWeights(pc) {
  const n = pc.P.length / 3, mask = MASKS[pc.mask], W = new Float64Array(n * NB);
  for (let v = 0; v < n; v++) {
    const p = [pc.P[v * 3], pc.P[v * 3 + 1], pc.P[v * 3 + 2]];
    const allowed = (b) => mask.has(b) && !(pc.mask === 'pants' && ((p[0] > 0.004 && BONES[b].startsWith('R_')) || (p[0] < -0.004 && BONES[b].startsWith('L_'))));
    const c = p.map((x) => Math.floor(x / HASH));
    let best = -1, bd = Infinity;
    for (let r = 0; r <= 9 && (best < 0 || (r - 1) * HASH < bd); r++) {
      for (let dx = -r; dx <= r; dx++) for (let dy = -r; dy <= r; dy++) for (let dz = -r; dz <= r; dz++) {
        if (Math.max(Math.abs(dx), Math.abs(dy), Math.abs(dz)) !== r) continue;
        const L = hash.get(`${c[0] + dx},${c[1] + dy},${c[2] + dz}`); if (!L) continue;
        for (const u of L) {
          let s = 0; for (let b = 0; b < NB; b++) if (allowed(b)) s += bodyW[u * NB + b]; if (s < 0.5) continue;
          const d = Math.hypot(body.P[u * 3] - p[0], body.P[u * 3 + 1] - p[1], body.P[u * 3 + 2] - p[2]); if (d < bd) { bd = d; best = u; }
        }
      }
    }
    let s = 0; for (let b = 0; b < NB; b++) { const w = best >= 0 && allowed(b) ? bodyW[best * NB + b] : 0; W[v * NB + b] = w; s += w; }
    if (s <= 0) { W[v * NB + [...mask][0]] = 1; s = 1; }
    for (let b = 0; b < NB; b++) W[v * NB + b] /= s;
    // воротник-капюшон и горловина не крутятся за головой
    if (pc.mask === 'torso' && p[1] > 1.40 + SOLE) {
      const k = smoothstep(1.40 + SOLE, 1.47 + SOLE, p[1]);
      const mv = W[v * NB + BI.Neck] * (0.75 * k + 0.0) + W[v * NB + BI.Head];
      W[v * NB + BI.Neck] -= W[v * NB + BI.Neck] * 0.75 * k; W[v * NB + BI.Head] = 0; W[v * NB + BI.Chest] += mv;
    }
  }
  const Ws = diffuse(W, adjacency(pc.P, pc.T), SMOOTH[pc.mask]);
  // 4 самые сильные кости
  const Jn = new Uint8Array(n * 4), W4 = new Float64Array(n * 4);
  for (let v = 0; v < n; v++) {
    const idx = Array.from({ length: NB }, (_, b) => b).sort((a, b) => Ws[v * NB + b] - Ws[v * NB + a]).slice(0, 4);
    let s = 0; for (const b of idx) s += Ws[v * NB + b];
    idx.forEach((b, m) => { Jn[v * 4 + m] = b; W4[v * 4 + m] = Ws[v * NB + b] / s; });
  }
  return { J: Jn, W: W4 };
}
const MATS = ['Skin', 'Hoodie', 'Pants', 'Sneaker'];
const prims = {};
for (const lod of Object.keys(LOD)) {
  prims[lod] = geo.pieces[lod].map((pc) => {
    const w = pieceWeights(pc);
    return { name: pc.name, mat: pc.mat, material: MATS.indexOf(pc.mat), P: pc.P, T: pc.T, N: vertexNormals(pc), ...w };
  });
}
log('веса: готово');

// ================= 3. ретаргет клипов =================
const man = readRigClips(MAN);
const MI = BONES.map((b) => { const i = man.names.indexOf(b); if (i < 0) throw new Error('в man.glb нет кости ' + b); return i; });
if (man.restRot.some((q) => Math.abs(q[3] - 1) > 1e-6)) log('ВНИМАНИЕ: у man.glb неединичные повороты покоя');
const JM = BONES.map((b, i) => man.world[MI[i]]);
const PM = BONES.map((b, i) => { const p = man.parent[MI[i]]; return p < 0 ? -1 : BONES.indexOf(man.names[p]); });
if (PM.some((p, i) => p !== PARENT[i])) throw new Error('иерархия man.glb отличается от ожидаемой');
// направления костей в позе покоя (к ребёнку / кончику) у манекена и у Atlas
const childOf = { Hips: 'Spine', Spine: 'Chest', Chest: 'Neck', Neck: 'Head', L_Shoulder: 'L_UpperArm', L_UpperArm: 'L_ForeArm', L_ForeArm: 'L_Hand', L_UpLeg: 'L_Leg', L_Leg: 'L_Foot' };
function restDirs(Jx, handTipL, toeTipL) {
  return BONES.map((b, i) => {
    const sx = b.startsWith('R_') ? -1 : 1, lb = b.startsWith('R_') ? 'L_' + b.slice(2) : b;
    const X = (p) => [p[0] * sx, p[1], p[2]];
    if (childOf[lb]) { const c = BI[childOf[lb].replace(/^L_/, sx < 0 ? 'R_' : 'L_')]; return norm(sub(Jx[c], Jx[i])); }
    if (lb === 'L_Hand') return norm(sub(X(handTipL), Jx[i]));
    if (lb === 'L_Foot') return norm(sub(X(toeTipL), Jx[i]));
    return null; // Head: без поправки
  });
}
const dL_man = norm(sub(JM[BI.L_Hand], JM[BI.L_ForeArm]));
const dirMan = restDirs(JM, add(JM[BI.L_Hand], mul(dL_man, 0.08)), [JM[BI.L_Foot][0], 0.03, 0.15]);
const dirAtl = restDirs(J, geo.handTip, geo.toeTip);
const C = BONES.map((b, i) => (dirMan[i] && dirAtl[i] ? qFromTo(dirAtl[i], dirMan[i]) : [0, 0, 0, 1]));
const HS = J[BI.Hips][1] / JM[BI.Hips][1]; // масштаб траектории таза
log(`ретаргет: рост таза Atlas ${J[BI.Hips][1].toFixed(3)} / манекен ${JM[BI.Hips][1].toFixed(3)} → масштаб ${HS.toFixed(3)}; поправки покоя (°): ` +
  BONES.map((b, i) => `${b} ${(2 * Math.acos(Math.min(1, Math.abs(C[i][3]))) * 180 / Math.PI).toFixed(1)}`).filter((s) => !s.endsWith(' 0.0')).join(', '));

function manPose(clip, t) {
  const q = BONES.map((b, i) => { const ch = clip.ch[MI[i] + ':rotation']; return ch ? sampleChannel(ch, t, 4) : [0, 0, 0, 1]; });
  const th = clip.ch[MI[0] + ':translation']; const h = th ? sampleChannel(th, t, 3) : JM[0].slice();
  return { q, h };
}
function retarget(mp) {
  const q = BONES.map((b, i) => { const p = PARENT[i]; return qNorm(qMul(qMul(p < 0 ? [0, 0, 0, 1] : qInv(C[p]), mp.q[i]), C[i])); });
  const h = add(J[0], mul(sub(mp.h, JM[0]), HS));
  return { q, h };
}
// скиннинг: минимум Y по всем вершинам
function minYAtlas(pose, lod = 'full') {
  const F = fk(pose.q, pose.h); let m = Infinity; const o = [0, 0, 0];
  for (const pr of prims[lod]) for (let v = 0; v < pr.P.length / 3; v++) { skinVert(pr.P, pr.J, pr.W, v, F, J, o); if (o[1] < m) m = o[1]; }
  return m;
}
function minYMan(mp) {
  const F = fk(mp.q, mp.h, JM, PARENT); let m = Infinity;
  const M = man.mesh, nv = M.P.length / 3;
  // кости man.mesh в порядке skin.joints man.glb → индексы BONES
  for (let v = 0; v < nv; v++) {
    let y = 0;
    for (let k = 0; k < 4; k++) {
      const w = M.W[v * 4 + k]; if (!w) continue; const b = BONES.indexOf(man.names[M.J[v * 4 + k]]), R = F.M[b], jo = JM[b], t = F.pW[b];
      const dx = M.P[v * 3] - jo[0], dy = M.P[v * 3 + 1] - jo[1], dz = M.P[v * 3 + 2] - jo[2];
      y += w * (R[3] * dx + R[4] * dy + R[5] * dz + t[1]);
    }
    if (y < m) m = y;
  }
  return m;
}

// --- контакты ладоней (руки на голове, щеках, груди, бёдрах): переносим точку касания с манекена на Atlas ---
// ладонь манекена: центр варежки; ладонь Atlas: середина ладони у основания пальцев
const PALM_MAN = (s) => add(JM[BI[s + 'Hand']], mul([dL_man[0] * (s === 'L_' ? 1 : -1), dL_man[1], dL_man[2]], 0.07));
const PALM_ATL = (s) => { const d = geo.handDir; return add(J[BI[s + 'Hand']], mul([d[0] * (s === 'L_' ? 1 : -1), d[1], d[2]], 0.085)); };
const ANCHORS = ['Head', 'Neck', 'Chest', 'Spine', 'Hips', 'L_UpLeg', 'R_UpLeg', 'L_Leg', 'R_Leg'].map((b) => BI[b]);
function boneLocal(F, b, p, Jx) { // мировая точка → координаты покоя кости b
  const d = sub(p, F.pW[b]); return add(Jx[b], qRot(qInv(F.qW[b]), d));
}
function boneWorld(F, b, p, Jx) { return add(F.pW[b], qRot(F.qW[b], sub(p, Jx[b]))); }
// расстояние ладони манекена до его тела: по вершинам man.mesh с доминирующей костью-якорем
const manDom = (() => { const M = man.mesh, nv = M.P.length / 3, d = new Uint8Array(nv); for (let v = 0; v < nv; v++) { let bm = 0; for (let k = 1; k < 4; k++) if (M.W[v * 4 + k] > M.W[v * 4 + bm]) bm = k; d[v] = BONES.indexOf(man.names[M.J[v * 4 + bm]]); } return d; })();
function manContact(mp, s) {
  const F = fk(mp.q, mp.h, JM, PARENT), palm = boneWorld(F, BI[s + 'Hand'], PALM_MAN(s), JM);
  const M = man.mesh; let bd = Infinity, bb = -1;
  for (let v = 0; v < M.P.length / 3; v++) {
    if (!ANCHORS.includes(manDom[v])) continue;
    const pw = boneWorld(F, manDom[v], [M.P[v * 3], M.P[v * 3 + 1], M.P[v * 3 + 2]], JM); // вершина целиком за доминирующей костью
    const d = len(sub(pw, palm)); if (d < bd) { bd = d; bb = manDom[v]; }
  }
  return { d: bd, bone: bb, palm, F };
}
// поверхность Atlas в позе покоя (с одеждой): ближайшая точка по вершинам полной LOD, только куски с доминирующей костью-якорем
const atlSurf = (() => {
  const pts = [], nrm = [], dom = [];
  for (const pr of prims.full) { if (pr.mat === 'Skin' && pr.name !== 'HeadNeck') continue;
    for (let v = 0; v < pr.P.length / 3; v++) { let bm = 0; for (let k = 1; k < 4; k++) if (pr.W[v * 4 + k] > pr.W[v * 4 + bm]) bm = k; const b = pr.J[v * 4 + bm]; if (!ANCHORS.includes(b)) continue; pts.push(pr.P[v * 3], pr.P[v * 3 + 1], pr.P[v * 3 + 2]); nrm.push(pr.N[v * 3], pr.N[v * 3 + 1], pr.N[v * 3 + 2]); dom.push(b); } }
  return { P: Float64Array.from(pts), N: Float64Array.from(nrm), dom: Uint8Array.from(dom) };
})();
// точка касания на Atlas: точка манекена (в координатах покоя кости-якоря) → луч от оси кости наружу → поверхность Atlas
const axisChild = (b) => ({ Hips: BI.Spine, Spine: BI.Chest, Chest: BI.Neck, Neck: BI.Head }[BONES[b]] ?? b + 1);
function mapContact(boneB, pManRest) {
  let dir, base;
  if (BONES[boneB] === 'Head') { // от центра головы
    const cm = add(JM[boneB], [0, 0.115, 0.01]), ca = add(J[boneB], [0, 0.105, 0.0]);
    dir = norm(sub(pManRest, cm)); base = ca;
  } else { // от оси кости на той же доле длины, перпендикулярно оси
    const c = axisChild(boneB);
    const a = JM[boneB], ab = sub(JM[c], a), t = clamp(dot(sub(pManRest, a), ab) / dot(ab, ab), -0.2, 1.2);
    const am = add(a, mul(ab, t));
    base = add(J[boneB], mul(sub(J[c], J[boneB]), t));
    const axis = norm(sub(J[c], J[boneB])); dir = sub(pManRest, am); dir = norm(sub(dir, mul(axis, dot(dir, axis))));
  }
  // первая поверхность Atlas вдоль луча base + dir*s: ищем точку облака ближе 6 мм к лучу с наибольшим s (внешняя оболочка)
  let bestS = -1, bestN = null; const P = atlSurf.P;
  for (let i = 0; i < P.length / 3; i++) {
    const d = [P[i * 3] - base[0], P[i * 3 + 1] - base[1], P[i * 3 + 2] - base[2]], s = dot(d, dir); if (s <= 0 || s > 0.4) continue;
    const perp = len(sub(d, mul(dir, s))); if (perp > 0.008) continue;
    if (s > bestS) { bestS = s; bestN = [atlSurf.N[i * 3], atlSurf.N[i * 3 + 1], atlSurf.N[i * 3 + 2]]; }
  }
  if (bestS < 0) return null;
  return { p: add(base, mul(dir, bestS)), n: bestN, dir };
}
// двухзвенный IK руки: плечевая кость и предплечье, полюс локтя = текущий
function armIK(pose, s, target, wgt) {
  if (wgt <= 0) return;
  const iU = BI[s + 'UpperArm'], iF = BI[s + 'ForeArm'], iH = BI[s + 'Hand'];
  const F = fk(pose.q, pose.h);
  const A = F.pW[iU], Bp = F.pW[iF], Cw = F.pW[iH];
  const palmW = boneWorld(F, iH, PALM_ATL(s), J);
  // целевая точка запястья = цель ладони минус текущий вектор запястье→ладонь
  const goal = add(Cw, mul(sub(target, palmW), wgt));
  const l1 = len(sub(Bp, A)), l2 = len(sub(Cw, Bp));
  const dGoal = clamp(len(sub(goal, A)), Math.abs(l1 - l2) + 1e-4, l1 + l2 - 1e-4);
  const pole = sub(Bp, add(A, mul(norm(sub(Cw, A)), dot(sub(Bp, A), norm(sub(Cw, A))))));
  const dirG = norm(sub(goal, A));
  const cosA = clamp((l1 * l1 + dGoal * dGoal - l2 * l2) / (2 * l1 * dGoal), -1, 1);
  const pn = norm(sub(pole, mul(dirG, dot(pole, dirG))));
  const newB = add(A, add(mul(dirG, l1 * cosA), mul(pn, l1 * Math.sqrt(1 - cosA * cosA))));
  const newC = add(A, mul(dirG, dGoal));
  // мировые повороты: плечо переводим со старого направления на новое, затем предплечье
  const qU = qMul(qFromTo(sub(Bp, A), sub(newB, A)), F.qW[iU]);
  const qFw0 = qMul(qU, qMul(qInv(F.qW[iU]), F.qW[iF])); // предплечье, повёрнутое вместе с плечом
  const curFdir = qRot(qFw0, sub(J[iH], J[iF]));
  const qF = qMul(qFromTo(curFdir, sub(newC, newB)), qFw0);
  const qHw = qMul(qF, qMul(qInv(F.qW[iF]), F.qW[iH])); // кисть сохраняет поворот относительно предплечья
  const pU = PARENT[iU];
  pose.q[iU] = qNorm(qMul(qInv(F.qW[pU]), qU));
  pose.q[iF] = qNorm(qMul(qInv(qU), qF));
  pose.q[iH] = qNorm(qMul(qInv(qF), qHw));
}

const PALM_GAP = 0.004; // ладонь Atlas над тканью/кожей
let DEBUG_C = null;
function contactFix(mp, pose) {
  for (const s of ['L_', 'R_']) {
    const c = manContact(mp, s);
    if (c.d > 0.07) continue;
    const w = smoothstep(0.07, 0.025, c.d); // ближе 2.5 см у манекена = касание
    const pRest = boneLocal(c.F, c.bone, c.palm, JM);
    const hit = mapContact(c.bone, pRest); if (!hit) continue;
    const gap = Math.max(0, c.d - 0.022) + PALM_GAP; // у манекена ладонь «на поверхности» при d ≈ 2.2 см (полутолщина варежки)
    const tRest = add(hit.p, mul(hit.dir, gap + 0.012)); // + полутолщина ладони Atlas
    const F = fk(pose.q, pose.h); const target = boneWorld(F, c.bone, tRest, J);
    if (DEBUG_C) { const palmW = boneWorld(F, BI[s + 'Hand'], PALM_ATL(s), J); DEBUG_C.push(`${s} d_man ${(c.d * 100).toFixed(1)} см к ${BONES[c.bone]}, w ${w.toFixed(2)}, сдвиг ладони Atlas ${(len(sub(target, palmW)) * 100).toFixed(1)} см`); }
    armIK(pose, s, target, w);
  }
}

const KEYTIME = {};
const outClips = [];
const report = { clips: {} };
for (const name of ['fall', 'land', 'panic']) {
  const clip = man.clips.find((c) => c.name === name);
  if (!clip) { log(`ВНИМАНИЕ: в man.glb нет клипа ${name} — пропущен, перезапусти скрипт, когда он появится`); report.clips[name] = 'нет в man.glb'; continue; }
  const times = clip.times; KEYTIME[name] = times;
  const frames = times.map((t) => { const mp = manPose(clip, t); const pose = retarget(mp); return { mp, pose }; });
  // касания ладоней
  if (name !== 'fall') frames.forEach((fr, i) => {
    if (ARGS.has('--contacts') && i % 8 === 0) DEBUG_C = [];
    contactFix(fr.mp, fr.pose);
    if (DEBUG_C) { log(`${name} t=${times[i].toFixed(2)}: ${DEBUG_C.join(' | ') || '—'}`); DEBUG_C = null; }
  });
  // пол
  if (name !== 'fall') {
    for (const fr of frames) {
      const mY = minYMan(fr.mp), w = name === 'panic' ? 1 : smoothstep(0.16, 0.03, mY);
      if (w <= 0) continue;
      const target = Math.max(0, mY) * HS, aY = minYAtlas(fr.pose);
      fr.pose.h[1] += w * (target - aY);
    }
  }
  const rot = BONES.map(() => []), trans = []; const prev = BONES.map(() => null);
  for (const fr of frames) {
    BONES.forEach((b, i) => { let q = fr.pose.q[i]; if (prev[i] && dot4(prev[i], q) < 0) q = q.map((v) => -v); prev[i] = q; rot[i].push(...q); });
    trans.push(...fr.pose.h);
  }
  outClips.push({ name, times, rot, trans, frames });
}

// ================= 4. запись =================
const MATERIALS = [
  { name: 'Skin', rough: 0.74, spec: 0.3, c: 0.011 },
  { name: 'Hoodie', rough: 0.97, spec: 0.22, c: 0.008 },
  { name: 'Pants', rough: 0.9, spec: 0.28, c: 0.007 },
  { name: 'Sneaker', rough: 0.82, spec: 0.35, c: 0.009 },
].map((m) => ({ name: m.name, pbrMetallicRoughness: { baseColorFactor: [m.c, m.c, m.c * 1.08, 1], metallicFactor: 0, roughnessFactor: m.rough }, extensions: { KHR_materials_specular: { specularFactor: m.spec } } }));
const gen = 'arscny preview/atlas/build-atlas.mjs (Atlas + одежда SDF, риг 19 костей, ретаргет клипов man.glb)';
for (const [lod, file, quant] of [['full', OUT, false], ['web', OUT_WEB, true]]) {
  const r = writeGlb(file, { bones: BONES, parent: PARENT, joints: J, prims: prims[lod], materials: MATERIALS, clips: outClips, quant, generator: gen });
  log(`записан ${file.split(/[\\/]/).slice(-1)[0]}: ${(r.bytes / 1024 / 1024).toFixed(2)} МБ, ${r.tris} треугольников, ${r.verts} вершин, костей ${BONES.length}, клипы ${outClips.map((c) => `${c.name} ${c.times[c.times.length - 1]} с/${c.times.length}`).join(', ')}`);
  report[lod] = { bytes: r.bytes, tris: r.tris, verts: r.verts, pieces: prims[lod].map((p) => `${p.name} ${p.T.length / 3}`) };
}

// ================= 5. проверки =================
const qDiffDeg = (a, b) => 2 * Math.acos(Math.min(1, Math.abs(dot4(a, b)))) * 180 / Math.PI;
function seam(cA, sA, cB, sB) {
  let maxA = 0, who = ''; for (let i = 0; i < NB; i++) { const d = qDiffDeg(cA.frames[sA].pose.q[i], cB.frames[sB].pose.q[i]); if (d > maxA) { maxA = d; who = BONES[i]; } }
  const dh = len(sub(cA.frames[sA].pose.h, cB.frames[sB].pose.h));
  return { maxBoneDeg: +maxA.toFixed(4), bone: who, hipsMm: +(dh * 1000).toFixed(3) };
}
const CL = Object.fromEntries(outClips.map((c) => [c.name, c]));
const last = (c) => c.frames.length - 1;
report.seams = {};
if (CL.fall) report.seams['fall: конец = начало'] = seam(CL.fall, last(CL.fall), CL.fall, 0);
if (CL.panic) report.seams['panic: конец = начало'] = seam(CL.panic, last(CL.panic), CL.panic, 0);
if (CL.fall && CL.land) report.seams['fall(0) → land(0)'] = seam(CL.fall, 0, CL.land, 0);
if (CL.land && CL.panic) report.seams['land(конец) → panic(0)'] = seam(CL.land, last(CL.land), CL.panic, 0);
// пол
report.floor = {};
for (const c of outClips) {
  if (c.name === 'fall') continue;
  let mn = Infinity, at = 0; const from = c.name === 'land' ? c.times[c.times.length - 1] - 0.5 : 0;
  c.frames.forEach((fr, i) => { if (c.times[i] < from) return; const y = minYAtlas(fr.pose); if (y < mn) { mn = y; at = c.times[i]; } });
  let mnAll = Infinity; c.frames.forEach((fr, i) => { const y = minYAtlas(fr.pose); if (y < mnAll) mnAll = y; });
  report.floor[c.name] = { minY_mm: +(mn * 1000).toFixed(2), at: +at.toFixed(3), wholeClipMinY_mm: +(mnAll * 1000).toFixed(2), checkedFrom: from };
}
// щипание: сжатие площади треугольников по кускам (каждый 3-й кадр)
report.pinch = {};
for (const c of outClips) {
  const res = {};
  for (const pr of prims.web) {
    const n = pr.P.length / 3, rest = []; const P = pr.P;
    for (let f = 0; f < pr.T.length; f += 3) { const a = pr.T[f] * 3, b = pr.T[f + 1] * 3, cc = pr.T[f + 2] * 3; rest.push(len(cross(sub([P[b], P[b + 1], P[b + 2]], [P[a], P[a + 1], P[a + 2]]), sub([P[cc], P[cc + 1], P[cc + 2]], [P[a], P[a + 1], P[a + 2]])))); }
    const small = rest.slice().sort((x, y) => x - y)[rest.length >> 1] * 0.1;
    let mn = Infinity, bad = 0, at = 0; const X = new Float64Array(n * 3), o = [0, 0, 0];
    for (let s = 0; s < c.frames.length; s += 3) {
      const F = fk(c.frames[s].pose.q, c.frames[s].pose.h);
      for (let v = 0; v < n; v++) { skinVert(pr.P, pr.J, pr.W, v, F, J, o); X[v * 3] = o[0]; X[v * 3 + 1] = o[1]; X[v * 3 + 2] = o[2]; }
      let fb = 0;
      for (let f = 0, t = 0; f < pr.T.length; f += 3, t++) {
        if (rest[t] < small) continue; const a = pr.T[f] * 3, b = pr.T[f + 1] * 3, cc = pr.T[f + 2] * 3;
        const r = len(cross([X[b] - X[a], X[b + 1] - X[a + 1], X[b + 2] - X[a + 2]], [X[cc] - X[a], X[cc + 1] - X[a + 1], X[cc + 2] - X[a + 2]])) / rest[t];
        if (r < mn) { mn = r; at = c.times[s]; } if (r < 0.25) fb++;
      }
      bad = Math.max(bad, fb);
    }
    res[pr.name] = { minAreaRatio: +mn.toFixed(3), at: +at.toFixed(2), maxTrisBelow25pct: bad };
  }
  report.pinch[c.name] = res;
}
report.joints = Object.fromEntries(BONES.map((b, i) => [b, J[i].map((v) => +v.toFixed(4))]));
report.manHasLand = !!man.clips.find((c) => c.name === 'land');
report.builtAt = new Date().toISOString();
writeFileSync(join(BUILD, 'report.json'), JSON.stringify(report, null, 1));
log('швы:', JSON.stringify(report.seams));
log('пол:', JSON.stringify(report.floor));
for (const [c, r] of Object.entries(report.pinch)) log(`щипание ${c}:`, Object.entries(r).map(([k, v]) => `${k} ${v.minAreaRatio}@${v.at}`).join(', '));
log(report.manHasLand ? 'клип land в man.glb: есть' : 'клипа land в man.glb НЕТ — перезапусти скрипт позже');
