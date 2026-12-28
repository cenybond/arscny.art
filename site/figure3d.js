/* 3D-человек (чёрный манекен) для сцен падения и зала. Правка 21.12.2026, вшит по прямому «да» пользователя.
   Рисует модель в свой скрытый WebGL-холст и отдаёт этот холст в stage.js, который вставляет его в слой `fig` через drawImage
   (поэтому буквы остаются поверх фигуры, а помехи считаются по силуэту, как раньше у заглушки).
   Время клипа = фаза скролла: ничего не зависит от реального времени, стоп = поза стоит, назад = анимация назад.

   Как пользоваться: stage.js каждый кадр вызывает Figure3D.render(state, S, h) и рисует результат.
   state: { stage: 0 падение | 1 приземление | 2 паника, fall: фаза цикла (дробная часть), land: 0..1, panic: фаза цикла,
            blend: 0..1 (запасной вариант без клипа land: перетекание падение → паника), view: 0..1 (0 сверху вниз, 1 камера зала),
            cy, cz: положение камеры зала в единицах tunnel.js (y 330, z -760) }
   Если WebGL или модель недоступны, Figure3D.ready остаётся false, и сайт рисует прежнюю заглушку.
   Подробности и как дорабатывать персонажа: CHARACTER.md в корне проекта. */
import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';

const MODEL = 'assets/figure/man.glb?v=2';
const K = 1.78 / 430;            // единицы tunnel.js (FIG_H = 430) → метры модели
const HEIGHT = 1.78;
const CLAMP_PX = 1400;           // потолок размера скрытого холста

const api = { ready: false, hasLand: false, clips: [], error: null };
window.Figure3D = api;

let renderer, scene, camera, model, mixer, rimA, rimB, hemi, spot, shadowLight, shadowPlane;
const actions = {};
let curPx = 0;

function setup(gltf) {
  renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true, premultipliedAlpha: true, preserveDrawingBuffer: false });
  renderer.setPixelRatio(1);
  renderer.setClearColor(0x000000, 0);
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.VSMShadowMap;   // мягкий край тени
  scene = new THREE.Scene();
  camera = new THREE.PerspectiveCamera(40, 1, 0.05, 200);
  rimA = new THREE.DirectionalLight(0xdfe4ff, 3.2);
  rimB = new THREE.DirectionalLight(0xdfe4ff, 2.2);
  hemi = new THREE.HemisphereLight(0x000000, 0x3a3a3e, 0.35);
  spot = new THREE.SpotLight(0xe8e8ea, 0, 12, 0.55, 0.9, 1.4);
  spot.position.set(0, 5.5, 0); spot.target.position.set(0, 0, 0);
  scene.add(rimA, rimB, rimA.target, rimB.target, hemi, spot, spot.target);
  // Тень на полу (правка 21.12.2026): человек отбрасывает тень на светлый островок. Свет сверху-спереди (с другой стороны от камеры зала),
  // тень ложится на пол вправо от фигуры (строго к камере она уходит за нижний край кадра: человек в зале стоит у низа). Лампа почти не светит на фигуру (0.02), нужна только для карты теней; пол невидим, видна лишь тень.
  shadowLight = new THREE.DirectionalLight(0xffffff, 0.02);
  shadowLight.position.set(3.2, 4.4, 0.3); shadowLight.target.position.set(0, 0, 0);
  shadowLight.castShadow = true;
  shadowLight.shadow.mapSize.set(1024, 1024);
  Object.assign(shadowLight.shadow.camera, { left: -2.4, right: 2.4, top: 2.4, bottom: -2.4, near: 1, far: 70 });
  shadowLight.shadow.radius = 9; shadowLight.shadow.blurSamples = 20; shadowLight.shadow.bias = -0.0004;
  shadowPlane = new THREE.Mesh(new THREE.PlaneGeometry(60, 60), new THREE.ShadowMaterial({ opacity: 0, transparent: true, depthWrite: false }));
  shadowPlane.rotation.x = -Math.PI / 2; shadowPlane.position.y = 0.003; shadowPlane.receiveShadow = true;
  scene.add(shadowLight, shadowLight.target, shadowPlane);

  model = gltf.scene;
  model.traverse((o) => {
    if (!o.isMesh) return;
    o.frustumCulled = false;
    o.castShadow = true;
    const m = o.material;
    // лёгкий френелевый контур, сильнее сверху (не неоновая обводка)
    m.onBeforeCompile = (sh) => {
      sh.uniforms.uRim = { value: 0.32 }; m.userData.sh = sh;
      sh.fragmentShader = 'uniform float uRim;\n' + sh.fragmentShader.replace('#include <dithering_fragment>', `
        { vec3 Vd = normalize(vViewPosition); float fr = pow(1.0 - clamp(dot(normal, Vd), 0.0, 1.0), 3.0);
          float up = 0.35 + 0.65 * smoothstep(-0.4, 0.7, normal.y);
          gl_FragColor.rgb += vec3(0.86, 0.88, 0.95) * fr * up * uRim; }
        #include <dithering_fragment>`);
    };
  });
  scene.add(model);
  mixer = new THREE.AnimationMixer(model);
  for (const clip of gltf.animations) {
    const a = mixer.clipAction(clip);
    a.play(); a.enabled = false; a.timeScale = 0; a.setEffectiveWeight(0);
    if (clip.name === 'land') { a.setLoop(THREE.LoopOnce, 1); a.clampWhenFinished = true; }   // land не зациклен: на конце держится последняя поза (= первый кадр panic)
    actions[clip.name] = a;
  }
  api.clips = Object.keys(actions);
  api.hasLand = !!actions.land;
  api.ready = !!(actions.fall && actions.panic);
  api.model = model; api.camera = camera; api.renderer = renderer; api.actions = actions; api.THREE = THREE;
}

const frac = (x) => x - Math.floor(x);
const lerp = (a, b, k) => a + (b - a) * k;

function setClip(name, phase, weight) {
  const a = actions[name];
  if (!a) return;
  a.enabled = weight > 0;
  a.setEffectiveWeight(weight);
  const dur = a.getClip().duration;
  a.time = Math.min(Math.max(phase, 0), 1) * dur - (name === 'land' && phase >= 1 ? 1e-4 : 0);
}

// Нарисовать фигуру в квадрат S×S (css-пикселей) так, чтобы рост модели занимал h пикселей
api.render = function (st, S, h, dpr) {
  if (!api.ready) return null;
  const px = Math.max(64, Math.min(CLAMP_PX, Math.ceil(S * (dpr || 1))));
  if (px !== curPx) { renderer.setSize(px, px, false); curPx = px; }

  // ---- поза: время клипа = фаза скролла
  let wFall = 0, wLand = 0, wPanic = 0, tFall = 0, tLand = 0, tPanic = 0;
  tFall = frac(st.fall || 0);
  if (st.stage === 2) { wPanic = 1; tPanic = frac(st.panic || 0); }
  else if (st.stage === 1 && actions.land) { wLand = 1; tLand = st.land || 0; }
  else { wFall = 1 - (st.blend || 0); wPanic = st.blend || 0; tPanic = 0; }
  setClip('fall', tFall, wFall);
  setClip('land', tLand, wLand);
  setClip('panic', tPanic, wPanic);
  mixer.update(0);

  // ---- камера: сверху вниз (падение) → камера зала за спиной (по тому же view, что и камера тоннеля)
  const k = Math.min(1, Math.max(0, st.view || 0));
  const ratio = S / Math.max(1, h);                       // сколько ростов умещается по высоте кадра
  const cy = (st.cy != null ? st.cy : 330) * K, cz = (st.cz != null ? st.cz : -760) * K;
  const topC = new THREE.Vector3(0, 0.95, 0), hallC = new THREE.Vector3(0, 0.89, 0);
  const dTop = ratio * HEIGHT / 2 / Math.tan(THREE.MathUtils.degToRad(20));
  const topP = new THREE.Vector3(0, 0.95 + dTop, 0), hallP = new THREE.Vector3(0, cy, cz);
  const dHall = hallP.distanceTo(hallC);
  const hallFov = THREE.MathUtils.radToDeg(2 * Math.atan(ratio * HEIGHT / 2 / dHall));
  camera.position.lerpVectors(topP, hallP, k);
  const tgt = new THREE.Vector3().lerpVectors(topC, hallC, k);
  camera.up.set(0, 0, 1).lerp(new THREE.Vector3(0, 1, 0), k).normalize();
  camera.fov = lerp(40, hallFov, k);
  camera.aspect = 1; camera.updateProjectionMatrix();
  camera.lookAt(tgt);

  // ---- свет: сверху (падение) → контур из-за фигуры (зал)
  rimA.position.set(lerp(0, -2.0, k), lerp(0.95 + 2.6, 0.89 + 2.6, k), lerp(0, 3.2, k));
  rimB.position.set(lerp(0, 2.4, k), lerp(0.95 + 1.8, 0.89 + 1.8, k), lerp(0, 3.0, k));
  rimA.target.position.copy(tgt); rimB.target.position.copy(tgt);
  rimA.target.updateMatrixWorld(); rimB.target.updateMatrixWorld();
  rimA.intensity = lerp(3.2, 2.4, k); rimB.intensity = lerp(2.2, 1.6, k);
  hemi.intensity = lerp(0.35, 0.9, k);
  spot.intensity = 18 * k;
  model.traverse((o) => { if (o.isMesh && o.material.userData.sh) o.material.userData.sh.uniforms.uRim.value = lerp(0.32, 0.22, k); });

  // тень (правка 21.12.2026): это тень самой фигуры, а не пятно. Пока человек падает, невидимый пол далеко под ним (на экране тень маленькая и
  // бледная), к приземлению пол приближается, тень растёт, темнеет и становится чётче; при касании пол стоит на y = 0.
  // Свет чуть наклонён, чтобы тень была видна рядом с телом, а не пряталась под ним (камера сверху смотрит ровно вниз).
  const ease3 = (x) => x * x * (3 - 2 * x), r01 = (x, a, b) => Math.min(1, Math.max(0, (x - a) / (b - a)));
  let near = 1, tilt = 1;            // near: 0 пол далеко, 1 касание; tilt: 0 свет почти сверху, 1 боковой свет для зала
  if (st.stage === 0) { near = Math.min(1, Math.max(0, st.near || 0)); tilt = 0; }
  else if (st.stage === 1) tilt = ease3(r01(st.land || 0, 0, 0.3));
  const floorY = 0.003 - 20 * Math.pow(1 - near, 1.6);
  const show = st.stage === 0 ? ease3(r01(near, 0.02, 0.2)) : 1;
  shadowPlane.position.y = floorY;
  shadowPlane.material.opacity = (0.3 + 0.32 * near) * show;
  shadowPlane.visible = show > 0.001;
  const ld = new THREE.Vector3(lerp(0.42, 0.73, tilt), 1, lerp(0.14, 0.07, tilt)).normalize();
  shadowLight.position.set(0, 0.9, 0).addScaledVector(ld, 25);
  shadowLight.target.position.set(0, 0.9, 0); shadowLight.target.updateMatrixWorld();
  shadowLight.updateMatrixWorld();

  renderer.render(scene, camera);
  return renderer.domElement;
};

try {
  const gltf = await new GLTFLoader().loadAsync(MODEL);
  setup(gltf);
} catch (e) {
  api.error = String(e && e.message || e);
  console.warn('Figure3D: модель не загружена, остаётся заглушка', e);
}
