// Чтение/запись GLB без зависимостей.
import { readFileSync, writeFileSync } from 'node:fs';

const COMP = { 5126: Float32Array, 5125: Uint32Array, 5123: Uint16Array, 5121: Uint8Array, 5122: Int16Array, 5120: Int8Array };
const NCOMP = { SCALAR: 1, VEC2: 2, VEC3: 3, VEC4: 4, MAT4: 16 };

export function readGlb(path) {
  const b = readFileSync(path);
  const jl = b.readUInt32LE(12); const json = JSON.parse(b.slice(20, 20 + jl).toString());
  const binOff = 20 + jl + 8;
  // возвращает Float64Array с учётом normalized и byteStride
  const acc = (i) => {
    const a = json.accessors[i], bv = json.bufferViews[a.bufferView];
    const C = COMP[a.componentType], nc = NCOMP[a.type], es = C.BYTES_PER_ELEMENT;
    const stride = bv.byteStride || nc * es;
    const base = binOff + (bv.byteOffset || 0) + (a.byteOffset || 0);
    const out = new Float64Array(a.count * nc);
    const dv = new DataView(b.buffer, b.byteOffset);
    const rd = { 5126: (o) => dv.getFloat32(o, true), 5125: (o) => dv.getUint32(o, true), 5123: (o) => dv.getUint16(o, true), 5121: (o) => dv.getUint8(o), 5122: (o) => dv.getInt16(o, true), 5120: (o) => dv.getInt8(o) }[a.componentType];
    const nf = !a.normalized ? 1 : { 5121: 1 / 255, 5123: 1 / 65535, 5120: 1 / 127, 5122: 1 / 32767 }[a.componentType] || 1;
    for (let e = 0; e < a.count; e++) for (let c = 0; c < nc; c++) {
      let v = rd(base + e * stride + c * es) * nf; if (a.normalized && (a.componentType === 5120 || a.componentType === 5122)) v = Math.max(-1, v);
      out[e * nc + c] = v;
    }
    return out;
  };
  return { json, acc };
}

// Скелет и клипы из GLB (кости = узлы skin.joints)
export function readRigClips(path) {
  const { json, acc } = readGlb(path);
  const skin = json.skins[0];
  const names = skin.joints.map((n) => json.nodes[n].name);
  const nodeToBone = new Map(skin.joints.map((n, i) => [n, i]));
  const parent = names.map(() => -1);
  skin.joints.forEach((n, i) => { for (const c of json.nodes[n].children || []) if (nodeToBone.has(c)) parent[nodeToBone.get(c)] = i; });
  const local = skin.joints.map((n) => json.nodes[n].translation || [0, 0, 0]);
  const restRot = skin.joints.map((n) => json.nodes[n].rotation || [0, 0, 0, 1]);
  // мировые позиции суставов в бинд-позе (повороты покоя = единичные — проверяется)
  const world = [];
  const order = names.map((_, i) => i).sort((a, b) => depth(a) - depth(b));
  function depth(i) { let d = 0; while (parent[i] >= 0) { i = parent[i]; d++; } return d; }
  for (const i of order) world[i] = parent[i] < 0 ? local[i].slice() : [0, 1, 2].map((k) => world[parent[i]][k] + local[i][k]);
  const clips = (json.animations || []).map((an) => {
    const ch = {};
    let times = null;
    for (const c of an.channels) {
      const s = an.samplers[c.sampler]; const t = acc(s.input), v = acc(s.output);
      if (!times || t.length > times.length) times = t;
      const b = nodeToBone.get(c.target.node); if (b === undefined) continue;
      ch[b + ':' + c.target.path] = { t, v, interp: s.interpolation || 'LINEAR' };
    }
    return { name: an.name, times: Array.from(times), ch, duration: times[times.length - 1] };
  });
  // сетка (для решателя пола и контактов)
  let mesh = null;
  const mi = json.nodes.find((n) => n.mesh !== undefined && n.skin !== undefined);
  if (mi) {
    const prs = json.meshes[mi.mesh].primitives;
    const P = [], Jn = [], W = [];
    for (const pr of prs) {
      const p = acc(pr.attributes.POSITION), j = acc(pr.attributes.JOINTS_0), w = acc(pr.attributes.WEIGHTS_0);
      for (const x of p) P.push(x); for (const x of j) Jn.push(x); for (const x of w) W.push(x);
    }
    const ibm = acc(skin.inverseBindMatrices);
    mesh = { P: Float64Array.from(P), J: Uint8Array.from(Jn), W: Float64Array.from(W), ibm };
  }
  return { names, parent, local, world, restRot, clips, mesh };
}

// значение канала в момент t (LINEAR; для кватернионов — nlerp по короткой дуге)
export function sampleChannel(ch, t, nc) {
  const T = ch.t; let i = 0;
  if (t <= T[0]) i = 0; else if (t >= T[T.length - 1]) i = T.length - 1;
  else { let lo = 0, hi = T.length - 1; while (hi - lo > 1) { const m = (lo + hi) >> 1; if (T[m] <= t) lo = m; else hi = m; } i = lo; }
  const a = Array.from(ch.v.slice(i * nc, i * nc + nc));
  if (i >= T.length - 1 || ch.interp === 'STEP') return a;
  const b = Array.from(ch.v.slice((i + 1) * nc, (i + 1) * nc + nc)), u = (t - T[i]) / (T[i + 1] - T[i]);
  if (nc === 4) {
    const d = a[0] * b[0] + a[1] * b[1] + a[2] * b[2] + a[3] * b[3]; const s = d < 0 ? -1 : 1;
    const r = a.map((x, k) => x * (1 - u) + s * b[k] * u); const l = Math.hypot(...r); return r.map((x) => x / l);
  }
  return a.map((x, k) => x * (1 - u) + b[k] * u);
}

// Запись скин-модели: prims = [{ name, material, P, N, T, J (Uint8 n*4), W (Float n*4) }]
export function writeGlb(out, { bones, parent, joints, prims, materials, clips, quant, generator }) {
  const chunks = []; let byteLen = 0; const bufferViews = [], accessors = [];
  function pushData(typed, target, stride) {
    const pad = (4 - (byteLen % 4)) % 4; if (pad) { chunks.push(Buffer.alloc(pad)); byteLen += pad; }
    const buf = Buffer.from(typed.buffer, typed.byteOffset, typed.byteLength);
    bufferViews.push({ buffer: 0, byteOffset: byteLen, byteLength: buf.length, ...(stride ? { byteStride: stride } : {}), ...(target ? { target } : {}) });
    chunks.push(buf); byteLen += buf.length; return bufferViews.length - 1;
  }
  function accessor(typed, type, compType, count, target, extra, stride) {
    const bv = pushData(typed, target, stride);
    accessors.push({ bufferView: bv, componentType: compType, count, type, ...(extra || {}) }); return accessors.length - 1;
  }
  // общий бокс (одно деквантование на весь скин)
  const mn = [Infinity, Infinity, Infinity], mx = [-Infinity, -Infinity, -Infinity];
  for (const p of prims) for (let i = 0; i < p.P.length; i += 3) for (let a = 0; a < 3; a++) { mn[a] = Math.min(mn[a], p.P[i + a]); mx[a] = Math.max(mx[a], p.P[i + a]); }
  const c = [0, 1, 2].map((a) => (mn[a] + mx[a]) / 2), s = Math.max(mx[0] - mn[0], mx[1] - mn[1], mx[2] - mn[2]) / 2 * 1.0001;
  let tris = 0, verts = 0;
  const primJson = prims.map((pr) => {
    const nv = pr.P.length / 3; verts += nv; tris += pr.T.length / 3;
    let aPos, aNor, aW;
    if (!quant) {
      const pmn = [Infinity, Infinity, Infinity], pmx = [-Infinity, -Infinity, -Infinity];
      for (let i = 0; i < pr.P.length; i += 3) for (let a = 0; a < 3; a++) { pmn[a] = Math.min(pmn[a], pr.P[i + a]); pmx[a] = Math.max(pmx[a], pr.P[i + a]); }
      aPos = accessor(Float32Array.from(pr.P), 'VEC3', 5126, nv, 34962, { min: pmn, max: pmx });
      aNor = accessor(Float32Array.from(pr.N), 'VEC3', 5126, nv, 34962);
      aW = accessor(Float32Array.from(pr.W), 'VEC4', 5126, nv, 34962);
    } else {
      const pos = new Int16Array(nv * 4), nor = new Int8Array(nv * 4);
      const qmn = [32767, 32767, 32767], qmx = [-32767, -32767, -32767];
      for (let i = 0; i < nv; i++) for (let a = 0; a < 3; a++) {
        const q = Math.round((pr.P[i * 3 + a] - c[a]) / s * 32767); pos[i * 4 + a] = q; qmn[a] = Math.min(qmn[a], q); qmx[a] = Math.max(qmx[a], q);
        nor[i * 4 + a] = Math.round(pr.N[i * 3 + a] * 127);
      }
      aPos = accessor(pos, 'VEC3', 5122, nv, 34962, { normalized: true, min: qmn.map((v) => v / 32767), max: qmx.map((v) => v / 32767) }, 8);
      aNor = accessor(nor, 'VEC3', 5120, nv, 34962, { normalized: true }, 4);
      const w8 = new Uint8Array(nv * 4);
      for (let i = 0; i < nv; i++) {
        let sum = 0, big = 0;
        for (let m = 0; m < 4; m++) { w8[i * 4 + m] = Math.round(pr.W[i * 4 + m] * 255); sum += w8[i * 4 + m]; if (pr.W[i * 4 + m] > pr.W[i * 4 + big]) big = m; }
        w8[i * 4 + big] += 255 - sum;
      }
      aW = accessor(w8, 'VEC4', 5121, nv, 34962, { normalized: true });
    }
    const aJ = accessor(Uint8Array.from(pr.J), 'VEC4', 5121, nv, 34962);
    const idx = nv > 65535 ? Uint32Array.from(pr.T) : Uint16Array.from(pr.T);
    const aIdx = accessor(idx, 'SCALAR', idx instanceof Uint32Array ? 5125 : 5123, idx.length, 34963);
    return { name: pr.name, primitives: [{ attributes: { POSITION: aPos, NORMAL: aNor, JOINTS_0: aJ, WEIGHTS_0: aW }, indices: aIdx, material: pr.material }] };
  });
  const NP = primJson.length, B0 = 1 + NP; // узлы: 0 = Figure, 1..NP = куски (каждый — свой SkinnedMesh), дальше кости
  const ibm = new Float32Array(bones.length * 16);
  bones.forEach((b, i) => {
    const p = joints[i];
    if (!quant) ibm.set([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, -p[0], -p[1], -p[2], 1], i * 16);
    else ibm.set([s, 0, 0, 0, 0, s, 0, 0, 0, 0, s, 0, c[0] - p[0], c[1] - p[1], c[2] - p[2], 1], i * 16);
  });
  const aIbm = accessor(ibm, 'MAT4', 5126, bones.length);
  const nodes = [{ name: 'Figure', children: [...primJson.map((_, i) => 1 + i), B0] }, ...primJson.map((m, i) => ({ name: m.name, mesh: i, skin: 0 }))];
  bones.forEach((b, i) => { const p = joints[i], pp = parent[i] >= 0 ? joints[parent[i]] : [0, 0, 0]; nodes.push({ name: b, translation: [p[0] - pp[0], p[1] - pp[1], p[2] - pp[2]] }); });
  bones.forEach((b, i) => { const kids = bones.map((_, j) => (parent[j] === i ? j + B0 : -1)).filter((x) => x >= 0); if (kids.length) nodes[i + B0].children = kids; });
  const animations = clips.map((cl) => {
    const tIn = Float32Array.from(cl.times);
    const aIn = accessor(tIn, 'SCALAR', 5126, tIn.length, undefined, { min: [tIn[0]], max: [tIn[tIn.length - 1]] });
    const samplers = [], channels = [];
    bones.forEach((b, i) => {
      const out = !quant ? accessor(Float32Array.from(cl.rot[i]), 'VEC4', 5126, tIn.length)
        : accessor(Int16Array.from(cl.rot[i], (v) => Math.round(v * 32767)), 'VEC4', 5122, tIn.length, undefined, { normalized: true });
      samplers.push({ input: aIn, output: out, interpolation: 'LINEAR' });
      channels.push({ sampler: samplers.length - 1, target: { node: i + B0, path: 'rotation' } });
    });
    const outT = accessor(Float32Array.from(cl.trans), 'VEC3', 5126, tIn.length);
    samplers.push({ input: aIn, output: outT, interpolation: 'LINEAR' });
    channels.push({ sampler: samplers.length - 1, target: { node: B0, path: 'translation' } });
    return { name: cl.name, samplers, channels };
  });
  const ext = ['KHR_materials_specular', ...(quant ? ['KHR_mesh_quantization'] : [])];
  const gltf = {
    asset: { version: '2.0', generator },
    extensionsUsed: ext, ...(quant ? { extensionsRequired: ['KHR_mesh_quantization'] } : {}),
    scene: 0, scenes: [{ nodes: [0] }], nodes,
    meshes: primJson,
    materials,
    skins: [{ name: 'Rig', inverseBindMatrices: aIbm, joints: bones.map((_, i) => i + B0), skeleton: B0 }],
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
  return { bytes: glb.length, tris, verts };
}
