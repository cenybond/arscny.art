// Геометрия Atlas: куски тела из исходной сетки (голова с шеей, кисти) + одежда (худи, рукава, штаны-трубы, кроссовки).
// Одежда = поверхности уровня полей расстояний: отступ от тела (по группам костей) + аналитические формы, складки, швы;
// извлечение surface nets → сглаживание Таубина → прореживание по квадрикам.
import { readGlb } from './glb.mjs';
import { simplify } from './qem.mjs';
import { makeGrid, gIdx, insideGrid, distField, surfaceNets, largestComponent, taubin, compact, sample, blurField } from './sdf.mjs';
import { SOLE, BONES, BI, J, boneSegments, capLabel, sub, add, mul, dot, norm, len, clamp, smoothstep, cross } from './rig.mjs';

const S = SOLE;
const TAU = Math.PI * 2;
const smin = (a, b, k) => { const h = Math.max(k - Math.abs(a - b), 0) / k; return Math.min(a, b) - h * h * k * 0.25; };
const smax = (a, b, k) => -smin(-a, -b, k);
const ell2 = (dx, dz, ax, bz) => (Math.hypot(dx / ax, dz / bz) - 1) * Math.min(ax, bz);

export function loadSource(path) {
  const { json, acc } = readGlb(path);
  const pr = json.meshes[0].primitives[0];
  const P = acc(pr.attributes.POSITION); const T = Uint32Array.from(acc(pr.indices));
  for (let i = 1; i < P.length; i += 3) P[i] += S;
  return { P, T };
}

function selectTris(src, pred) {
  const n = src.P.length / 3, ok = new Uint8Array(n);
  for (let v = 0; v < n; v++) ok[v] = pred([src.P[v * 3], src.P[v * 3 + 1], src.P[v * 3 + 2]]) ? 1 : 0;
  const T = []; for (let f = 0; f < src.T.length; f += 3) if (ok[src.T[f]] && ok[src.T[f + 1]] && ok[src.T[f + 2]]) T.push(src.T[f], src.T[f + 1], src.T[f + 2]);
  return largestComponent(compact({ P: src.P, T: Uint32Array.from(T) }));
}
export function mirrorMesh(m) {
  const P = Float64Array.from(m.P); for (let i = 0; i < P.length; i += 3) P[i] = -P[i];
  const T = Uint32Array.from(m.T); for (let f = 0; f < T.length; f += 3) { const t = T[f + 1]; T[f + 1] = T[f + 2]; T[f + 2] = t; }
  return { P, T };
}
function signedVolume(m) {
  let v = 0; const P = m.P;
  for (let f = 0; f < m.T.length; f += 3) {
    const a = m.T[f] * 3, b = m.T[f + 1] * 3, c = m.T[f + 2] * 3;
    v += P[a] * (P[b + 1] * P[c + 2] - P[b + 2] * P[c + 1]) - P[a + 1] * (P[b] * P[c + 2] - P[b + 2] * P[c]) + P[a + 2] * (P[b] * P[c + 1] - P[b + 1] * P[c]);
  }
  return v / 6;
}
function extract(g, F, name, log) {
  let m = surfaceNets(g, F);
  if (signedVolume(m) < 0) m = { P: m.P, T: flip(m.T) };
  m = largestComponent(m, 400);
  taubin(m, 2);
  log(`  ${name}: surface nets ${m.T.length / 3} tris`);
  return m;
}
function flip(T) { const o = Uint32Array.from(T); for (let f = 0; f < o.length; f += 3) { const t = o[f + 1]; o[f + 1] = o[f + 2]; o[f + 2] = t; } return o; }

export function buildGeometry(srcPath, LOD, log = console.log) {
  const t0 = Date.now();
  const src = loadSource(srcPath);
  const n = src.P.length / 3;
  const V = (v) => [src.P[v * 3], src.P[v * 3 + 1], src.P[v * 3 + 2]];
  // направление кисти и носок стопы (по исходной сетке)
  const dirFA = norm(sub(J[BI.L_Hand], J[BI.L_ForeArm]));
  let hc = [0, 0, 0], hn = 0, toe = [0, 0, -1];
  for (let v = 0; v < n; v++) {
    const p = V(v);
    if (p[0] > 0.2 && dot(sub(p, J[BI.L_Hand]), dirFA) > 0.01) { hc = add(hc, p); hn++; }
    if (p[0] > 0.03 && p[1] < 0.06 + S && p[2] > toe[2]) toe = p;
  }
  hc = mul(hc, 1 / hn);
  const handDir = norm(sub(hc, J[BI.L_Hand]));
  const handTip = add(J[BI.L_Hand], mul(handDir, 0.17));
  const toeTip = [J[BI.L_Foot][0], 0.03 + S, toe[2] - 0.03];
  const segs = boneSegments(handTip, toeTip);
  const lab = new Uint8Array(n); for (let v = 0; v < n; v++) lab[v] = capLabel(segs, V(v));
  log(`source: ${n} verts, ${src.T.length / 3} tris; hand dir ${handDir.map((x) => x.toFixed(3))}, toe z ${toe[2].toFixed(3)}  (${Date.now() - t0} ms)`);

  const out = { segs, handDir, handTip, toeTip, pieces: {} };
  const seedsOf = (pred) => { const a = []; for (let v = 0; v < n; v++) if (pred(lab[v], V(v))) a.push(src.P[v * 3], src.P[v * 3 + 1], src.P[v * 3 + 2]); return Float64Array.from(a); };
  const isL = (b) => BONES[b].startsWith('L_'), base = (b) => BONES[b].replace(/^[LR]_/, '');

  // ---------- тело для весов ----------
  {
    const t = Date.now(); const d = simplify(src.P, src.T, 40000);
    out.bodyLow = d; log(`body (для весов): ${d.T.length / 3} tris (${Date.now() - t} ms)`);
  }
  // ---------- голова с шеей и кисти: из исходной сетки ----------
  {
    const head = selectTris(src, (p) => p[1] > 1.455 + S && Math.abs(p[0]) < 0.14);
    const handL = selectTris(src, (p) => p[0] > 0.2 && dot(sub(p, J[BI.L_ForeArm]), dirFA) > 0.10);
    log(`head+neck ${head.T.length / 3} tris, hand ${handL.T.length / 3} tris (исходник)`);
    for (const [lod, cfg] of Object.entries(LOD)) {
      const h = simplify(head.P, head.T, cfg.head), hl = simplify(handL.P, handL.T, cfg.hand);
      out.pieces[lod] = out.pieces[lod] || [];
      out.pieces[lod].push({ name: 'HeadNeck', mat: 'Skin', ...h, mask: 'head' });
      out.pieces[lod].push({ name: 'L_Hand', mat: 'Skin', ...hl, mask: 'handL' });
      out.pieces[lod].push({ name: 'R_Hand', mat: 'Skin', ...mirrorMesh(hl), mask: 'handR' });
    }
  }

  // ---------- общая заготовка поля одежды ----------
  function garmentField(name, min, max, h, seedPred, signBones, band, blur = 0) {
    const t = Date.now();
    const g = makeGrid(min, max, h);
    const IN = insideGrid(g, src.P, src.T);
    const seeds = seedsOf(seedPred);
    const { D } = distField(g, seeds, band);
    const SD = new Float32Array(g.n);
    for (let k = 0; k < g.nz; k++) for (let j = 0; j < g.ny; j++) for (let i = 0; i < g.nx; i++) {
      const q = gIdx(g, i, j, k);
      if (IN[q]) { const b = capLabel(segs, [g.min[0] + i * h, g.min[1] + j * h, g.min[2] + k * h]); SD[q] = signBones.has(b) ? -D[q] : D[q]; } else SD[q] = D[q];
    }
    log(`  ${name}: сетка ${g.nx}×${g.ny}×${g.nz}, затравок ${seeds.length / 3} (${Date.now() - t} ms)`);
    return { g, SD: blur ? blurField(g, SD, blur, 2) : SD, seeds };
  }
  const forGrid = (g, fn) => { const F = new Float32Array(g.n); let q = 0; for (let k = 0; k < g.nz; k++) for (let j = 0; j < g.ny; j++) for (let i = 0; i < g.nx; i++, q++) F[q] = fn(g.min[0] + i * g.h, g.min[1] + j * g.h, g.min[2] + k * g.h, q); return F; };
  const garments = [];

  // ================= ХУДИ: корпус, капюшон воротником, карман-кенгуру, шнурки, манжета-пояс =================
  {
    const torsoB = new Set(['Hips', 'Spine', 'Chest', 'L_Shoulder', 'R_Shoulder'].map((b) => BI[b]));
    const { g, SD } = garmentField('hoodie', [-0.37, 0.85 + S, -0.26], [0.37, 1.71 + S, 0.27], 0.004,
      (b) => torsoB.has(b), torsoB, 0.08, 3);
    const HEM = 0.875, BAND = 0.94; // низ худи и верх пояса-резинки (без SOLE)
    // капюшон лежит складкой (трубкой) по наклонному эллипсу вокруг шеи: сзади выше и толще
    // (подобрано по срезам шеи: основание шеи сзади ≈ 1.585, сбоку ≈ 1.60, спереди ≈ 1.535 м без SOLE)
    const RA = 0.112, RB = 0.100, RZ = -0.008;
    const rollY = (a) => 1.579 + 0.025 * Math.cos(a) - 0.019 * Math.cos(2 * a);
    const main = (x, y, z, q) => {
      const yy = y - S;
      const easeT = 0.0205 + 0.004 * smoothstep(1.34, 1.12, yy);
      let F = SD[q] - easeT;
      // прямой свободный крой: эллиптический цилиндр от пояса до груди (закрывает рельеф груди, пресса и ложбину спины)
      const box = smax(ell2(x, z + 0.005, 0.197 - 0.006 * smoothstep(1.05, 0.92, yy), z > -0.005 ? 0.152 : 0.158), yy - 1.43, 0.08);
      F = smin(F, box, 0.04);
      const th = Math.atan2(x, z);
      // напуск над поясом: неровные горизонтальные складки
      const fb = smoothstep(1.07, 0.96, yy) * smoothstep(BAND - 0.005, BAND + 0.012, yy) * (0.45 + 0.55 * (0.5 + 0.5 * Math.sin(2 * th + 0.3)));
      F -= 0.005 * fb * (0.5 + 0.5 * Math.sin(TAU * (yy - BAND) / 0.036 + 1.6 * Math.sin(3 * th) + 0.9 * Math.sin(5 * th + 1.0)));
      // мягкие вертикальные складки на боках
      const fv = smoothstep(0.98, 1.08, yy) * smoothstep(1.32, 1.2, yy) * Math.abs(Math.sin(th));
      F -= 0.0022 * fv * Math.sin(7 * th + 2.0 * Math.sin(TAU * yy / 0.25));
      // горловина: корпус срезан по средней линии капюшона-трубки (край спрятан в трубке)
      const nr = Math.hypot(x / RA, (z - RZ) / RB), a = Math.atan2(x / RA, -(z - RZ) / RB);
      F = smax(F, yy - (rollY(a) + 0.2 * Math.max(0, nr - 1.1)), 0.008);
      return F;
    };
    const band = (x, y, z, q) => smin(SD[q] - 0.0125, ell2(x, z - 0.004, 0.178, 0.124), 0.02);
    const body = (x, y, z, q) => {
      const yy = y - S, k = smoothstep(BAND - 0.006, BAND + 0.006, yy);
      let F = k <= 0 ? band(x, y, z, q) : k >= 1 ? main(x, y, z, q) : band(x, y, z, q) * (1 - k) + main(x, y, z, q) * k;
      // резинка пояса: мелкий рубчик
      if (yy < BAND + 0.004) F += 0.0009 * Math.sin(Math.atan2(x, z) * 150);
      return F;
    };
    // карман-кенгуру: накладная панель 5.5 мм с наклонными боковыми входами
    const pocket = (x, y, z, F0) => {
      const yy = y - S; if (z < 0.0 || yy < 0.94 || yy > 1.16) return 1;
      const hw = 0.148 - (yy - 0.965) / 0.165 * 0.045;
      const trap = smax(smax(Math.abs(x) - hw, yy - 1.13, 0.012), 0.965 - yy, 0.012);
      return smax(smax(F0 - 0.0055, trap, 0.003), 0.04 - z, 0.01);
    };
    const curve = []; for (let i = 0; i < 240; i++) {
      const a = (i / 240) * TAU, ca = Math.cos(a);
      curve.push({ p: [RA * Math.sin(a), rollY(a) + S, RZ - RB * ca], r: 0.031 + 0.014 * (1 + ca) / 2 + 0.004 * Math.sin(5 * a + 0.7), a });
    }
    const ellipsoid = (p, c, r) => { const k0 = Math.hypot((p[0] - c[0]) / r[0], (p[1] - c[1]) / r[1], (p[2] - c[2]) / r[2]), k1 = Math.hypot((p[0] - c[0]) / r[0] ** 2, (p[1] - c[1]) / r[1] ** 2, (p[2] - c[2]) / r[2] ** 2); return k1 === 0 ? -Math.min(...r) : k0 * (k0 - 1) / k1; };
    const hood = (x, y, z) => {
      if (y < 1.36 + S || y > 1.70 + S || Math.abs(x) > 0.22 || z > 0.16) return 1;
      let best = 1;
      for (const c of curve) { const d = Math.hypot(x - c.p[0], (y - c.p[1]) * 1.12, z - c.p[2]) - c.r; if (d < best) best = d; }
      // ткань капюшона на спине с продольным швом посередине
      const drape = ellipsoid([x, y, z], [0, 1.475 + S, -0.15], [0.13, 0.09, 0.026]) + 0.0035 * Math.exp(-((x / 0.008) ** 2));
      return smin(best, drape, 0.025);
    };
    let F = forGrid(g, (x, y, z, q) => {
      let f = body(x, y, z, q);
      f = Math.min(f, pocket(x, y, z, f));
      f = smin(f, hood(x, y, z), 0.012);
      f = smax(f, HEM + S - y, 0.006); // низ
      return f;
    });
    // шнурки капюшона: висят из воротника по передней поверхности
    const frontZ = (x, y) => { for (let z = 0.26; z > -0.05; z -= 0.002) if (sample(g, F, [x, y, z]) < 0) return z; return 0.1; };
    const strings = [];
    for (const sx of [-1, 1]) {
      const pts = []; for (let i = 0; i <= 18; i++) { const yy = 1.455 - i * 0.0105, xx = sx * (0.04 + 0.004 * i / 18 + 0.003 * Math.sin(i * 0.7)); pts.push([xx, yy + S, frontZ(xx, yy + S) + 0.0048]); }
      strings.push(pts);
    }
    const capsule = (p, a, b, r) => { const ab = sub(b, a), t = clamp(dot(sub(p, a), ab) / dot(ab, ab), 0, 1); return len(sub(p, add(a, mul(ab, t)))) - r; };
    F = forGrid(g, (x, y, z, q) => {
      let f = F[q];
      if (Math.abs(x) < 0.08 && y > 1.24 + S && y < 1.48 + S && z > 0.05) {
        for (const pts of strings) for (let i = 0; i + 1 < pts.length; i++) {
          const r = i >= pts.length - 3 ? 0.0056 : 0.0042; f = smin(f, capsule([x, y, z], pts[i], pts[i + 1], r), 0.002);
        }
      }
      return f;
    });
    garments.push({ name: 'Hoodie', mat: 'Hoodie', mask: 'torso', mesh: extract(g, F, 'hoodie', log), mirror: false });
    out.hoodieGrid = { g, F };
  }

  // ================= РУКАВ (левый, правый — зеркало) =================
  {
    const armB = new Set(['L_UpperArm', 'L_ForeArm'].map((b) => BI[b]));
    const { g, SD } = garmentField('sleeve', [0.11, 0.96 + S, -0.16], [0.55, 1.57 + S, 0.18], 0.004, (b) => armB.has(b), armB, 0.06, 2);
    const A0 = J[BI.L_UpperArm], A1 = J[BI.L_ForeArm], A2 = J[BI.L_Hand];
    const L1 = len(sub(A1, A0)), L2 = len(sub(A2, A1)), dirUA = norm(sub(A1, A0));
    const uEnd = L1 + L2 + 0.012;
    const axisParam = (p) => { // длина дуги вдоль плеча→предплечья и точка оси
      const t1 = clamp(dot(sub(p, A0), dirUA) / L1, -0.3, 1), c1 = add(A0, mul(dirUA, t1 * L1)), d1 = len(sub(p, c1));
      const t2 = clamp(dot(sub(p, A1), dirFA) / L2, 0, 1.3), c2 = add(A1, mul(dirFA, t2 * L2)), d2 = len(sub(p, c2));
      return d1 < d2 ? { u: t1 * L1, c: c1, d: d1, ax: dirUA } : { u: L1 + t2 * L2, c: c2, d: d2, ax: dirFA };
    };
    const ref = norm(cross(dirFA, [0, 0, 1]));
    const F = forGrid(g, (x, y, z, q) => {
      const p = [x, y, z], a = axisParam(p);
      const rv = sub(sub(p, a.c), mul(a.ax, dot(sub(p, a.c), a.ax))), th = Math.atan2(dot(rv, cross(a.ax, ref)), dot(rv, ref));
      const cuff0 = uEnd - 0.062;
      let ease = 0.021 - 0.004 * smoothstep(0.1, L1 + 0.05, a.u);
      // рукав собирается над манжетой: неровные косые складки (не кольца)
      const bz = smoothstep(cuff0 - 0.17, cuff0 - 0.10, a.u) * smoothstep(cuff0 + 0.002, cuff0 - 0.012, a.u);
      const amp = 0.45 + 0.55 * (0.5 + 0.5 * Math.sin(3 * th + a.u * 37));
      ease += 0.0056 * bz * amp * (0.5 + 0.5 * Math.sin(TAU * a.u / 0.036 + 2.3 * Math.sin(th) + 1.1 * Math.sin(2 * th + 0.5)));
      // складки на сгибе локтя (внутренняя сторона)
      const ez = Math.exp(-(((a.u - L1) / 0.05) ** 2)) * Math.max(0, Math.cos(th - 1.9));
      ease += 0.003 * ez * Math.sin(TAU * a.u / 0.022);
      const kc = smoothstep(cuff0 - 0.004, cuff0 + 0.004, a.u);
      ease = ease * (1 - kc) + 0.0088 * kc;
      let f = SD[q] - ease;
      // свободный крой: конус вдоль оси (до манжеты)
      const r = a.u < 0.06 ? 0.048 + 0.25 * Math.max(0, a.u) : 0.063 - 0.012 * smoothstep(0.06, cuff0 - 0.1, a.u);
      const cone = smax(a.d - r, a.u - (cuff0 - 0.03), 0.03);
      f = smin(f, smax(cone, -0.025 - a.u, 0.02), 0.022);
      if (kc > 0.5) f += 0.0007 * Math.sin(th * 46); // рубчик манжеты
      // край манжеты
      f = smax(f, dot(sub(p, A2), dirFA) - 0.012, 0.004);
      return f;
    });
    garments.push({ name: 'L_Sleeve', mat: 'Hoodie', mask: 'sleeveL', mesh: extract(g, F, 'sleeve', log), mirror: 'R_Sleeve' });
  }

  // ================= ШТАНЫ-ТРУБЫ =================
  {
    const legB = new Set(['Hips', 'L_UpLeg', 'R_UpLeg', 'L_Leg', 'R_Leg'].map((b) => BI[b]));
    const { g, SD } = garmentField('pants', [-0.32, 0.0, -0.23], [0.32, 1.10 + S, 0.25], 0.005,
      (b, p) => (b === BI.Hips || base(b) === 'UpLeg' || (base(b) === 'Leg' && p[1] > 0.42 + S)) && p[1] < 1.085 + S, legB, 0.06, 2);
    const tubes = [1, -1].map((sx) => {
      const A = [0.095 * sx, 0.985 + S, -0.006], B = [0.152 * sx, 0.0 + S, -0.03];
      const ax = norm(sub(B, A)), L = len(sub(B, A));
      const ex = norm(cross([0, 0, 1], ax)), ez = norm(cross(ax, ex)); // ez ≈ вперёд (+Z)
      return { A, ax, L, ex: ez[2] < 0 ? mul(ex, -1) : ex, ez: ez[2] < 0 ? mul(ez, -1) : ez, sx };
    });
    const tubeF = (tb, p) => {
      const t = clamp(dot(sub(p, tb.A), tb.ax), -0.2, tb.L + 0.2), c = add(tb.A, mul(tb.ax, t)), r = sub(p, c);
      const rx = dot(r, tb.ex), rz = dot(r, tb.ez), phi = Math.atan2(rx * tb.sx, rz); // 0 = перед
      let f = ell2(rx, rz, 0.099, 0.107);
      const yy = p[1] - S;
      const below = smoothstep(0.97, 0.82, yy);
      f -= 0.0034 * Math.exp(-((phi / 0.075) ** 2)) * below; // стрелка спереди
      f -= 0.0018 * Math.exp(-(((Math.abs(phi) - Math.PI) / 0.09) ** 2)) * below; // и сзади
      // заломы над кроссовком
      const st = smoothstep(0.21, 0.07, yy);
      f -= 0.0062 * st * (0.55 + 0.45 * Math.sin(3 * phi + 1 + tb.sx)) * (0.5 + 0.5 * Math.sin(TAU * (yy + 0.02 * Math.sin(2 * phi + tb.sx) + 0.01 * Math.sin(3 * phi)) / 0.05 + 1.2 * Math.cos(phi))) ** 2;
      // лёгкий залом под коленом сзади
      f -= 0.002 * Math.exp(-(((yy - 0.47) / 0.05) ** 2)) * Math.max(0, -Math.cos(phi)) * Math.sin(TAU * yy / 0.03);
      return { f, phi };
    };
    const F = forGrid(g, (x, y, z, q) => {
      const p = [x, y, z];
      let f = SD[q] - 0.0135;
      const a = tubeF(tubes[0], p), b = tubeF(tubes[1], p);
      f = smin(f, smin(a.f, b.f, 0.012), 0.02);
      f = smax(f, y - (1.06 + S), 0.01); // пояс (под худи)
      // низ штанин: сзади ниже (на заднике кроссовка), спереди лежит на язычке
      const tb = x >= 0 ? a : b;
      const hem = S + 0.013 + 0.05 * smoothstep(-0.2, 0.95, Math.cos(tb.phi));
      f = smax(f, hem - y, 0.004);
      return f;
    });
    garments.push({ name: 'Pants', mat: 'Pants', mask: 'pants', mesh: extract(g, F, 'pants', log), mirror: false });
  }

  // ================= КРОССОВОК (левый, правый — зеркало) =================
  {
    const footB = new Set([BI.L_Foot, BI.L_Leg]);
    const { g, SD, seeds } = garmentField('sneaker', [0.025, 0.0, -0.15], [0.255, 0.2 + S, 0.255], 0.0035,
      (b, p) => p[0] > 0 && (b === BI.L_Foot || (b === BI.L_Leg && p[1] < 0.17 + S)), footB, 0.045);
    // профиль стопы по срезам Z: центр, полуширина, верх (сглажено, чтобы не проступали пальцы)
    const ZN = 120, z0 = -0.12, z1 = 0.24, dz = (z1 - z0) / ZN;
    const raw = Array.from({ length: ZN + 1 }, () => ({ n: 0, sx: 0, xmin: 1, xmax: -1, top: 0 }));
    let zMin = 1, zMax = -1;
    for (let i = 0; i < seeds.length; i += 3) {
      const x = seeds[i], y = seeds[i + 1], z = seeds[i + 2]; if (y > 0.13 + S) continue;
      const k = Math.round((z - z0) / dz); if (k < 0 || k > ZN) continue;
      const r = raw[k]; r.n++; r.sx += x; r.xmin = Math.min(r.xmin, x); r.xmax = Math.max(r.xmax, x); r.top = Math.max(r.top, y);
      if (y < 0.06 + S) { zMin = Math.min(zMin, z); zMax = Math.max(zMax, z); }
    }
    const tab = raw.map((r, k) => {
      // расширение (максимум по окну 2 см), затем сглаживание
      let xmin = 1, xmax = -1, top = 0, sx = 0, n = 0;
      for (let j = Math.max(0, k - 3); j <= Math.min(ZN, k + 3); j++) { const q = raw[j]; if (!q.n) continue; xmin = Math.min(xmin, q.xmin); xmax = Math.max(xmax, q.xmax); top = Math.max(top, q.top); sx += q.sx; n += q.n; }
      return n ? { xc: (xmin + xmax) / 2, w: (xmax - xmin) / 2, top } : null;
    });
    for (let k = 0; k <= ZN; k++) if (!tab[k]) tab[k] = { ...(tab[k - 1] || tab.find(Boolean)) };
    const sm = tab.map((_, k) => { let a = { xc: 0, w: 0, top: 0 }, n = 0; for (let j = Math.max(0, k - 5); j <= Math.min(ZN, k + 5); j++) { a.xc += tab[j].xc; a.w += tab[j].w; a.top += tab[j].top; n++; } return { xc: a.xc / n, w: a.w / n, top: a.top / n }; });
    const prof = (z) => { const f = clamp((z - z0) / dz, 0, ZN), k = Math.min(ZN - 1, Math.floor(f)), u = f - k; const a = sm[k], b = sm[k + 1]; return { xc: a.xc + (b.xc - a.xc) * u, w: a.w + (b.w - a.w) * u, top: a.top + (b.top - a.top) * u }; };
    const xcAll = prof((zMin + zMax) / 2).xc, xc = xcAll;
    const zA = J[BI.L_Foot][2];
    const collar = (z) => 0.112 + S + 0.016 * smoothstep(zA - 0.02, zA - 0.07, z) + 0.01 * smoothstep(zA + 0.0, zA + 0.05, z);
    let F = forGrid(g, (x, y, z, q) => {
      const pf = prof(z), E = 0.0115, yb = 0.03;
      // верх кроссовка: гладкая колодка по профилю стопы (+ запас), пятка и носок скруглены
      let up = ell2(x - pf.xc, Math.max(0, y - yb), pf.w + E, Math.max(0.02, pf.top + E - yb));
      up = smax(up, (zMin - E) - z, 0.03); up = smax(up, z - (zMax + E + 0.004), 0.05);
      up = smin(up, SD[q] - 0.006, 0.01); // страховка: стопа не выходит наружу
      up = smax(up, y - collar(z), 0.006);
      const lift = 0.013 * smoothstep(zMax - 0.06, zMax + 0.01, z) + 0.004 * smoothstep(zMin + 0.03, zMin - 0.01, z);
      const yl = y - lift;
      const pfs = prof(clamp(z, zMin + 0.02, zMax - 0.02));
      let sole = smax(smax(Math.abs(x - pfs.xc) - (pfs.w + E + 0.007), Math.max((zMin - E - 0.006) - z, z - (zMax + E + 0.008)), 0.035), Math.abs(yl - 0.0185) - 0.0185, 0.006);
      sole += 0.0016 * Math.exp(-(((yl - 0.013) / 0.0017) ** 2)); // линия между подошвой и промежуточной
      sole += 0.0006 * Math.sin(z * 320) * smoothstep(0.006, 0.0, yl); // протектор по краю
      let f = smin(up, sole, 0.007);
      // язычок
      const tc = [xc, 0.123 + S, zA + 0.045];
      const tg = ell2(x - tc[0], (y - tc[1]) * 0.9 + (z - tc[2]) * 0.45, 0.031, 0.018);
      f = smin(f, smax(tg, Math.abs(z - tc[2] + (y - tc[1]) * 0.6) - 0.045, 0.01), 0.006);
      // петля на заднике
      f = smin(f, Math.hypot(x - xc, Math.max(0, Math.abs(y - (0.128 + S)) - 0.012), z - (zMin - 0.004)) - 0.0065, 0.004);
      return f;
    });
    // шнурки поперёк подъёма
    const topY = (x, z) => { for (let y = 0.2 + S; y > 0.02; y -= 0.0015) if (sample(g, F, [x, y, z]) < 0) return y; return 0.08; };
    const laces = []; for (let i = 0; i < 5; i++) { const z = zA + 0.05 + i * 0.019, y = topY(xc, z); laces.push([[xc - 0.021, y - 0.002, z], [xc + 0.021, y - 0.002, z]]); }
    F = forGrid(g, (x, y, z, q) => {
      let f = F[q];
      for (const [a, b] of laces) { const ab = sub(b, a), t = clamp(dot(sub([x, y, z], a), ab) / dot(ab, ab), 0, 1); f = smin(f, len(sub([x, y, z], add(a, mul(ab, t)))) - 0.0028, 0.002); }
      return f;
    });
    garments.push({ name: 'L_Sneaker', mat: 'Sneaker', mask: 'shoeL', mesh: extract(g, F, 'sneaker', log), mirror: 'R_Sneaker' });
  }

  // ---------- прореживание одежды по уровням детализации ----------
  for (const gm of garments) {
    let cur = gm.mesh;
    const lods = Object.entries(LOD).sort((a, b) => b[1][gm.name] - a[1][gm.name]);
    for (const [lod, cfg] of lods) {
      const t = Date.now(); cur = simplify(cur.P, cur.T, cfg[gm.name]);
      log(`  ${gm.name} → ${lod}: ${cur.T.length / 3} tris (${Date.now() - t} ms)`);
      out.pieces[lod].push({ name: gm.name, mat: gm.mat, P: cur.P, T: cur.T, mask: gm.mask });
      if (gm.mirror) out.pieces[lod].push({ name: gm.mirror, mat: gm.mat, ...mirrorMesh(cur), mask: gm.mask.replace(/L$/, 'R') });
    }
  }
  log(`geometry done in ${((Date.now() - t0) / 1000).toFixed(1)} s`);
  return out;
}
