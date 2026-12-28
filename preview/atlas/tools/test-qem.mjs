import { readGlb } from './glbread.mjs';
import { simplify } from '../lib/qem.mjs';
const { json, acc } = readGlb('preview/atlas/source/Atlas.glb');
const pr = json.meshes[0].primitives[0];
const P = acc(pr.attributes.POSITION), I = acc(pr.indices);
let t = Date.now();
const r = simplify(P, I, +process.argv[2] || 40000);
console.log('tris', r.T.length / 3, 'verts', r.P.length / 3, 'ms', Date.now() - t);
