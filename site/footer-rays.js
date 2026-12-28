/* Футер: лучи света сверху (LightRays из React Bits, без зависимостей).
   Оставлено только нужное: луч из верхнего центра, дымка, свечение у источника, плавное появление.
   Курсор НЕ участвует: луч не поворачивается за ним, тени от курсора и вспышек по клику нет.
   Цвет чёрно-белый (atmosphere = 0 убирает синеву). Холст лежит под ASCII-руками (footer.js).
   Настройки в OPT вверху. */
(function () {
  'use strict';

  var OPT = {
    speed: 1,          // скорость анимации, 0 замораживает
    spread: 0.5,       // раскрытие луча
    length: 3,         // длина лучей (в ширинах контейнера): ряд над руками стал выше, свет тянется до рук
    density: 1,        // число отдельных лучей
    sharpness: 0.35,   // чёткость краёв лучей
    glow: 0.3,         // свечение у источника
    haze: 0.25,        // дымка, рвущая лучи
    intensity: 0.55,   // общая яркость
    fade: 2.2,         // на каком расстоянии лучи гаснут
    opacity: 0.8,
    maxRatio: 2
  };
  var PIXEL_BUDGET = 2.4e6;

  var pin = document.querySelector('#contact .foot-pin');
  if (!pin) return;
  var canvas = document.createElement('canvas');
  canvas.className = 'foot-rays';
  canvas.setAttribute('aria-hidden', 'true');
  pin.insertBefore(canvas, pin.firstChild);

  var gl = canvas.getContext('webgl2', { alpha: true, premultipliedAlpha: true, antialias: false, depth: false, stencil: false, powerPreference: 'high-performance' });
  if (!gl) return;

  var VERTEX = '#version 300 es\n' +
    'const vec2 corners[3] = vec2[3](vec2(-1.0, -1.0), vec2(3.0, -1.0), vec2(-1.0, 3.0));\n' +
    'void main() { gl_Position = vec4(corners[gl_VertexID], 0.0, 1.0); }';

  var FRAGMENT = '#version 300 es\n' +
    'precision highp float;\n' +
    'uniform vec2 uResolution; uniform float uScale; uniform float uTime; uniform vec2 uSource; uniform vec2 uAim; uniform float uReach;\n' +
    'uniform float uSpread; uniform float uLength; uniform float uFade; uniform float uDensity; uniform float uSharpness;\n' +
    'uniform float uGlow; uniform float uHaze; uniform float uIntensity; uniform vec2 uIntro; uniform float uOpacity;\n' +
    'out vec4 fragColor;\n' +
    'float hash(vec2 p) { p = fract(p * vec2(123.34, 456.21)); p += dot(p, p + 45.32); return fract(p.x * p.y); }\n' +
    'float valueNoise(vec2 p) {\n' +
    '  vec2 i = floor(p); vec2 f = p - i; vec2 w = f * f * f * (f * (f * 6.0 - 15.0) + 10.0);\n' +
    '  return mix(mix(hash(i), hash(i + vec2(1.0, 0.0)), w.x), mix(hash(i + vec2(0.0, 1.0)), hash(i + vec2(1.0, 1.0)), w.x), w.y);\n' +
    '}\n' +
    'float shape(float strength, float width) {\n' +
    '  float edge = max(mix(0.5, 0.08, uSharpness), width);\n' +
    '  return mix(strength, smoothstep(0.62 - edge, 0.62 + edge, strength), uSharpness);\n' +
    '}\n' +
    'void main() {\n' +
    '  vec2 coord = vec2(gl_FragCoord.x, uResolution.y - gl_FragCoord.y) / uScale;\n' +
    '  vec2 delta = coord - uSource;\n' +
    '  float distance = length(delta);\n' +
    '  vec2 dir = delta / max(distance, 1e-4);\n' +
    '  float cosAngle = dot(dir, uAim);\n' +
    '  float angle = cosAngle;\n' +
    '  float slope = fwidth(angle);\n' +
    '  float depth = distance / uReach;\n' +
    '  float source = exp(-depth * depth * 9.0) * 0.9 + exp(-depth * 3.2) * 0.25;\n' +
    '  float glowLight = uGlow * source * smoothstep(-0.2, 0.6, cosAngle);\n' +
    '  float spread = pow(max(angle, 0.0), 1.0 / uSpread);\n' +
    '  float lengthFalloff = clamp(1.0 - distance / (uReach * uLength), 0.0, 1.0);\n' +
    '  float fadeFalloff = clamp(1.0 - distance / (uReach * uFade), 0.5, 1.0);\n' +
    '  float envelope = spread * lengthFalloff * fadeFalloff;\n' +
    '  float reveal = uIntensity * uIntro.y * (1.0 - smoothstep(uIntro.x - 0.35, uIntro.x, depth));\n' +
    '  if ((envelope * 1.6 + glowLight) * reveal < 0.0015) { fragColor = vec4(0.0); return; }\n' +
    '  float phaseA = angle * 36.2214 * uDensity + uTime * 1.5;\n' +
    '  float phaseB = -angle * 21.11349 * uDensity + uTime * 1.5;\n' +
    '  float phaseC = angle * 22.3991 * uDensity + uTime * 1.1;\n' +
    '  float phaseD = -angle * 18.0234 * uDensity + uTime * 1.1;\n' +
    '  float strengthA = clamp(0.75 + 0.15 * sin(phaseA) + 0.2 * cos(phaseB), 0.0, 1.0);\n' +
    '  float strengthB = clamp(0.75 + 0.15 * sin(phaseC) + 0.2 * cos(phaseD), 0.0, 1.0);\n' +
    '  float widthA = abs(0.15 * 36.2214 * cos(phaseA) + 0.2 * 21.11349 * sin(phaseB)) * uDensity * slope;\n' +
    '  float widthB = abs(0.15 * 22.3991 * cos(phaseC) + 0.2 * 18.0234 * sin(phaseD)) * uDensity * slope;\n' +
    '  float rayLight = envelope * (0.5 * shape(strengthA, widthA) + 0.4 * shape(strengthB, widthB));\n' +
    '  if (uHaze > 0.0) {\n' +
    '    float around = atan(uAim.x * dir.y - uAim.y * dir.x, cosAngle);\n' +
    '    vec2 drift = vec2(around * 2.2 + uTime * 0.035, depth * 2.6 - uTime * 0.11);\n' +
    '    float fog = 0.65 * valueNoise(drift * vec2(3.0, 1.0)) + 0.35 * valueNoise(drift * vec2(7.0, 2.3) + 4.1);\n' +
    '    rayLight *= mix(1.0, 0.25 + 1.2 * fog, uHaze);\n' +
    '  }\n' +
    '  float light = (rayLight + glowLight) * reveal;\n' +
    // чёрно-белый: нейтральный серо-белый тон вместо голубоватого
    '  vec3 hue = vec3(0.9);\n' +
    '  float grain = (fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(0.06711056, 0.00583715)))) - 0.5) / 255.0;\n' +
    '  float level = light < 0.75 ? light : 0.75 + 0.25 * (1.0 - exp(-(light - 0.75) / 0.25));\n' +
    '  float top = max(hue.r, max(hue.g, hue.b));\n' +
    '  hue = mix(hue, vec3(top), smoothstep(0.8, 1.0, level) * 0.45);\n' +
    '  vec3 shown = clamp(hue * level, 0.0, 1.0) * level;\n' +
    '  fragColor = vec4(clamp(shown + grain, 0.0, level) * uOpacity, level * uOpacity);\n' +
    '}';

  function compile(type, src) {
    var s = gl.createShader(type);
    gl.shaderSource(s, src); gl.compileShader(s);
    if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) { console.error(gl.getShaderInfoLog(s)); return null; }
    return s;
  }
  var vs = compile(gl.VERTEX_SHADER, VERTEX), fs = compile(gl.FRAGMENT_SHADER, FRAGMENT);
  if (!vs || !fs) return;
  var prog = gl.createProgram();
  gl.attachShader(prog, vs); gl.attachShader(prog, fs); gl.linkProgram(prog);
  if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) { console.error(gl.getProgramInfoLog(prog)); return; }
  var U = {};
  ['uResolution', 'uScale', 'uTime', 'uSource', 'uAim', 'uReach', 'uSpread', 'uLength', 'uFade', 'uDensity', 'uSharpness',
    'uGlow', 'uHaze', 'uIntensity', 'uIntro', 'uOpacity'].forEach(function (n) { U[n] = gl.getUniformLocation(prog, n); });
  var vao = gl.createVertexArray();

  var calm = matchMedia('(prefers-reduced-motion: reduce)').matches;
  var size = { w: 1, h: 1, ratio: 1 };
  var time = 0, opening = calm ? 1 : 0, raf = 0, last = 0, visible = false, started = false;

  function clamp(v, a, b) { return Math.min(b, Math.max(a, v)); }
  function smoother(t) { var x = clamp(t, 0, 1); return x * x * x * (x * (x * 6 - 15) + 10); }

  function resize() {
    var r = pin.getBoundingClientRect(), w = Math.max(1, r.width), h = Math.max(1, r.height);
    var detail = OPT.density * (0.35 + 0.65 * OPT.sharpness);
    var ratio = Math.min(window.devicePixelRatio || 1, OPT.maxRatio, clamp(0.35 + 0.3 * detail, 0.5, 2), Math.sqrt(PIXEL_BUDGET / (w * h)));
    var pw = Math.max(1, Math.round(w * ratio)), ph = Math.max(1, Math.round(h * ratio));
    if (canvas.width !== pw || canvas.height !== ph) { canvas.width = pw; canvas.height = ph; }
    size.w = w; size.h = h; size.ratio = pw / w;
  }

  function frame(now) {
    raf = 0;
    if (!visible) return;
    var dt = clamp((now - last) / 1000 || 0, 0, 0.05);
    last = now;
    time += dt * OPT.speed * (calm ? 0.35 : 1);
    if (opening < 1) opening = Math.min(1, opening + dt / 1.8);
    var eased = 1 - Math.pow(1 - opening, 3);
    gl.viewport(0, 0, canvas.width, canvas.height);
    gl.clearColor(0, 0, 0, 0);
    gl.clear(gl.COLOR_BUFFER_BIT);
    gl.useProgram(prog);
    gl.bindVertexArray(vao);
    gl.uniform2f(U.uResolution, canvas.width, canvas.height);
    gl.uniform1f(U.uScale, size.ratio);
    gl.uniform1f(U.uTime, time);
    gl.uniform2f(U.uSource, size.w * 0.5, -0.2 * size.h);   // источник над верхним краем, по центру
    gl.uniform2f(U.uAim, 0, 1);                              // луч всегда строго вниз: курсор его не двигает
    gl.uniform1f(U.uReach, Math.max(size.w, size.h));
    gl.uniform1f(U.uSpread, OPT.spread);
    gl.uniform1f(U.uLength, OPT.length);
    gl.uniform1f(U.uFade, OPT.fade);
    gl.uniform1f(U.uDensity, OPT.density);
    gl.uniform1f(U.uSharpness, OPT.sharpness);
    gl.uniform1f(U.uGlow, OPT.glow);
    gl.uniform1f(U.uHaze, OPT.haze);
    gl.uniform1f(U.uIntensity, OPT.intensity);
    gl.uniform2f(U.uIntro, eased * 2.6, smoother(opening / 0.5));
    gl.uniform1f(U.uOpacity, OPT.opacity);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
    if (OPT.speed > 0 || opening < 1) raf = requestAnimationFrame(frame);
  }

  function wake() { if (!raf && visible) { last = performance.now(); raf = requestAnimationFrame(frame); } }

  // лучи «вырастают» из источника, когда футер впервые попадает в кадр; вне кадра ничего не считаем
  new IntersectionObserver(function (es) {
    visible = es[0].isIntersecting;
    if (visible) { started = true; wake(); }
  }).observe(pin.parentNode);
  new ResizeObserver(function () { resize(); wake(); }).observe(pin);
  document.addEventListener('visibilitychange', function () { if (!document.hidden) wake(); });
  resize();
})();
