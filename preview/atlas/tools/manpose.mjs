// Положение кистей манекена в клипе (для сверки ретаргета): node manpose.mjs clip t1 t2 ...
import { readRigClips, sampleChannel } from '../lib/glb.mjs';
import { fk, BONES } from '../lib/rig.mjs';
const man = readRigClips(new URL('../../figure/man.glb', import.meta.url).pathname.replace(/^\/([A-Z]:)/, '$1'));
const MI = BONES.map((b) => man.names.indexOf(b)), JM = BONES.map((b, i) => man.world[MI[i]]);
const PAR = BONES.map((b, i) => { const p = man.parent[MI[i]]; return p < 0 ? -1 : BONES.indexOf(man.names[p]); });
const clip = man.clips.find((c) => c.name === process.argv[2]);
for (const t of process.argv.slice(3).map(Number)) {
  const q = BONES.map((b, i) => sampleChannel(clip.ch[MI[i] + ':rotation'], t, 4)), h = sampleChannel(clip.ch[MI[0] + ':translation'], t, 3);
  const F = fk(q, h, JM, PAR); const f = (b) => F.pW[BONES.indexOf(b)].map((v) => v.toFixed(3)).join(',');
  console.log(`t=${t}: head ${f('Head')}  L_Hand ${f('L_Hand')}  R_Hand ${f('R_Hand')}`);
}
