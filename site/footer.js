/* Футер: «Сотворение Адама» символами. Рука Адама (слева) собрана на костях: плечо → локоть →
   запястье → пальцы, каждая точка картинки привязана к костям с весами и едет за ними
   (линейный скиннинг). Точки раскладываются по ячейкам сетки, яркость ячейки → символ.
   Рука Бога (справа) почти неподвижна, лишь подаётся навстречу; в финале пальцы касаются.
   Поза зависит только от скролла (футер начал появляться → футер целиком на экране),
   поэтому листается в обе стороны. Сверху по времени: вспышка и рябь в момент касания,
   дыхание, шум символов, искры, уплотнение символов у курсора.

   КАК ЗАМЕНИТЬ РУКИ
   - положить свои PNG (светлая рука на чёрном, одинаковая высота) в ADAM_SRC / GOD_SRC
   - переписать BONE (суставы в пикселях PNG Адама) и TIP (кончики указательных пальцев) */
(function () {
  'use strict';

  var ADAM_SRC = 'assets/hand-adam.png';   // 660×341, предплечье уходит за левый край
  var GOD_SRC = 'assets/hand-god.png';     // 669×341, предплечье за правый край
  var TIP = { adam: [632, 164], god: [28, 160] };
  var BONE = {
    shoulder: [-520, 260],     // за кадром слева
    elbow: [10, 195],          // у края картинки
    wrist: [298, 96],
    index: [468, 84],          // костяшка указательного
    fingers: [470, 140],       // остальные пальцы и большой
    wristX: [255, 335],        // зона перехода предплечье → кисть (по x)
    indexR: [14, 24]           // толщина указательного: полный вес → ноль
  };
  // углы (рад; минус — вверх/раскрыть). Старт: рука опущена, кисть повисла, пальцы поджаты
  var POSE0 = { arm: 0.06, elbow: 0.06, wrist: 0.32, index: 0.28, fingers: 0.30 };
  var POSE1 = { arm: 0, elbow: -0.02, wrist: -0.04, index: -0.09, fingers: -0.07 };
  var BASE_Y = 328;            // низ предплечья Бога в картинке (из 341): ложится на нижнюю кромку, выше неё остаётся BOTTOM_GAP
  var BOTTOM_GAP = 28;         // чёрный зазор под руками, px
  var GOD_X = -14;            // финальный сдвиг руки Бога навстречу, px исходника
  var DONE = 0.9;              // доля прогресса, на которой пальцы встречаются
  // 70 символов по росту плотности (классическая шкала): больше градаций света и тени
  var RAMP = ' .\'`^",:;Il!i><~+_-?][}{1)(|/tfjrxnuvczXYUJCLQ0OZmwqpdbkhao*#MW&8%B@$';
  var EDGE = '|/-\\';           // знаки контура: вертикаль, диагональ /, горизонталь, диагональ \
  var SPARK = ['.', '\'', '*', '+', '·', ':'];
  // свечение (идея из NeonGlyphs, но цвет остаётся чёрно-белым): оттенки «просыпающихся» символов, набор символов, bloom
  var TONES = ['#f6f3f9', '#aeb4d6', '#d9d7e3'];
  var CHARS = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789#$%&*+=<>?!';
  // уровни bloom: доля размера холста, подкраска (null = цвет символов, то есть белое свечение), число проходов, вес
  var BLOOM = [[0.5, null, 1, 0.085], [0.25, null, 1, 0.085], [0.125, null, 1, 0.05]];   // только близкое мягкое свечение, без широкой дымки под руками
  var WAVE_LIFE = 5;          // сколько секунд живёт волна после касания
  var STEP = 2;                // шаг выборки точек из картинки, px исходника

  var foot = document.getElementById('contact');
  var box = foot && foot.querySelector('.foot-art');
  if (!box) return;
  var cv = document.createElement('canvas');
  box.appendChild(cv);
  var ctx = cv.getContext('2d');
  var calm = matchMedia('(prefers-reduced-motion: reduce)').matches;

  function img(src) { var i = new Image(); i.src = src; return i; }
  var adam = img(ADAM_SRC), god = img(GOD_SRC);

  function clamp(v) { return v < 0 ? 0 : v > 1 ? 1 : v; }
  function range(p, a, b) { return clamp((p - a) / (b - a)); }
  function ease(t) { return t * t * (3 - 2 * t); }
  function lerp(a, b, t) { return a + (b - a) * t; }
  function smooth(a, b, v) { return ease(clamp((v - a) / (b - a))); }
  function rnd(n) { var x = Math.sin(n * 127.1 + 311.7) * 43758.5453; return x - Math.floor(x); }

  // аффинные матрицы как в canvas: [a, b, c, d, e, f]
  function mul(m, n) {
    return [m[0] * n[0] + m[2] * n[1], m[1] * n[0] + m[3] * n[1],
      m[0] * n[2] + m[2] * n[3], m[1] * n[2] + m[3] * n[3],
      m[0] * n[4] + m[2] * n[5] + m[4], m[1] * n[4] + m[3] * n[5] + m[5]];
  }
  function rot(a, p) {
    var c = Math.cos(a), s = Math.sin(a);
    return [c, s, -s, c, p[0] - c * p[0] + s * p[1], p[1] - s * p[0] - c * p[1]];
  }
  function move(x, y) { return [1, 0, 0, 1, x, y]; }
  function apply(m, x, y) { return [m[0] * x + m[2] * y + m[4], m[1] * x + m[3] * y + m[5]]; }

  // точки картинки: координата, яркость, веса костей (кисть, указательный, пальцы)
  function points(im, rigged) {
    var c = document.createElement('canvas'), w = im.naturalWidth, h = im.naturalHeight;
    c.width = w; c.height = h;
    var g = c.getContext('2d', { willReadFrequently: true });
    g.drawImage(im, 0, 0);
    var d = g.getImageData(0, 0, w, h).data, out = [];
    var K = BONE.index, T = TIP.adam, vx = T[0] - K[0], vy = T[1] - K[1], vv = vx * vx + vy * vy;
    for (var y = 0; y < h; y += STEP) for (var x = 0; x < w; x += STEP) {
      var l = d[(y * w + x) * 4] / 255;
      if (l < 0.04) continue;
      var wh = 0, wi = 0, wf = 0;
      if (rigged) {
        wh = smooth(BONE.wristX[0], BONE.wristX[1], x);
        var t = clamp(((x - K[0]) * vx + (y - K[1]) * vy) / vv);
        var dx = x - K[0] - vx * t, dy = y - K[1] - vy * t, dist = Math.sqrt(dx * dx + dy * dy);
        // сторона от оси указательного: s > 0 ниже оси (там средний палец и костяшки), s < 0 выше
        var sd = (x - K[0]) * (-vy) / Math.sqrt(vv) + (y - K[1]) * vx / Math.sqrt(vv);
        // ниже оси указательный отпускает точки быстрее, иначе костяшка среднего пальца едет с ним, отстаёт от остальных и торчит бугром («шестой палец»)
        var r0 = sd < 0 ? BONE.indexR[0] : 9, r1 = sd < 0 ? BONE.indexR[1] : 15;
        wi = (1 - smooth(r0, r1, dist)) * smooth(440, 490, x);
        wf = (1 - wi) * smooth(400, 440, x) * Math.max(smooth(135, 165, y), smooth(4, 20, sd));
      }
      out.push(x, y, l, wh, wi, wf);
    }
    return new Float32Array(out);
  }

  var ptsA = null, ptsG = null;
  var W = 0, H = 0, dpr = 1, cw = 8, ch = 14, cols = 0, rows = 0, font = '', buf = null, lum = null;
  var visible = false, running = false, hover = 0, last = 0, t0 = performance.now();
  var pointer = { x: 0, y: 0, on: false };
  var sparks = [], touchAt = -1, touched = false;
  var levels = [];

  // уровни свечения: каждый вдвое меньше предыдущего, так картинка честно размывается без фильтров canvas
  function buildLevels() {
    levels = [];
    var prev = 1;
    BLOOM.forEach(function (b) {
      var c = document.createElement('canvas');
      c.width = Math.max(1, Math.round(cv.width * b[0])); c.height = Math.max(1, Math.round(cv.height * b[0]));
      var g = c.getContext('2d');
      g.imageSmoothingEnabled = true; g.imageSmoothingQuality = 'high';
      levels.push({ c: c, g: g, tint: b[1], reps: b[2], gain: b[3] });
    });
  }

  // свечение вокруг символов: сжимаем картинку цепочкой, подкрашиваем и добавляем обратно со сложением
  function bloom(boost) {
    var i, L, src = cv;
    for (i = 0; i < levels.length; i++) {
      L = levels[i];
      L.g.globalCompositeOperation = 'source-over';
      L.g.clearRect(0, 0, L.c.width, L.c.height);
      L.g.drawImage(src, 0, 0, L.c.width, L.c.height);
      src = L.c;
    }
    for (i = 0; i < levels.length; i++) {
      L = levels[i];
      if (!L.tint) continue;
      L.g.globalCompositeOperation = 'multiply';
      L.g.fillStyle = L.tint;
      L.g.fillRect(0, 0, L.c.width, L.c.height);
    }
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.globalCompositeOperation = 'lighter';
    ctx.imageSmoothingEnabled = true; ctx.imageSmoothingQuality = 'high';
    for (i = 0; i < levels.length; i++) {
      L = levels[i];
      ctx.globalAlpha = Math.min(1, L.gain * boost);
      for (var k = 0; k < L.reps; k++) ctx.drawImage(L.c, 0, 0, cv.width, cv.height);
    }
    ctx.globalAlpha = 1;
    ctx.globalCompositeOperation = 'source-over';
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  }

  function resize() {
    W = box.clientWidth; H = box.clientHeight;
    // на телефоне чёткость важнее: плотность экрана до 3x, колонок вдвое больше, чем раньше (символ ~4 px)
    dpr = Math.min(window.devicePixelRatio || 1, W < 768 ? 3 : 2);
    cv.width = Math.round(W * dpr); cv.height = Math.round(H * dpr);
    buildLevels();
    cols = W < 768 ? Math.max(96, Math.round(W / 4.2)) : Math.round(Math.min(240, W / 6.4));
    cw = W / cols; ch = cw * 1.8;
    rows = Math.ceil(H / ch);
    buf = new Float32Array(cols * rows);
    lum = new Float32Array(cols * rows);
    font = Math.round(cw * 1.62 * 10) / 10 + 'px "Departure Mono", ui-monospace, monospace';
    draw(performance.now());
  }

  // прогресс: 0 — верх футера у нижней кромки экрана, 1 — докручено до конца страницы (высокий блок, экран закреплён)
  function progress() {
    var r = foot.getBoundingClientRect(), vh = window.innerHeight;
    return clamp((vh - r.top) / r.height);
  }

  // кости Адама при заданной позе и сдвиге плеча
  function rig(q, sx, sy) {
    var arm = mul(move(sx, sy), mul(rot(q.arm, BONE.shoulder), rot(q.elbow, BONE.elbow)));
    var hand = mul(arm, rot(q.wrist, BONE.wrist));
    return { arm: arm, hand: hand, index: mul(hand, rot(q.index, BONE.index)), fingers: mul(hand, rot(q.fingers, BONE.fingers)) };
  }

  // поза по прогрессу: суставы стартуют с задержкой — плечо, локоть, кисть, пальцы
  function pose(p, t) {
    var mob = W < 768, srcW = adam.naturalWidth + god.naturalWidth;
    var compW = W * (mob ? 1.85 : 1.32), k = compW / srcW;
    // на низком экране руки не выше 57% высоты, иначе они съедают ряд с контактами
    k = Math.min(k, (H - BOTTOM_GAP) * 0.57 / (BASE_Y - 15));
    compW = srcW * k;
    // руки у нижней кромки: низ предплечий (строка BASE_Y картинки) лежит выше края на BOTTOM_GAP, под ними чёрный зазор
    var ox = (W - compW) / 2, oy = H - BOTTOM_GAP - BASE_Y * k;
    var s = {
      shoulder: ease(range(p, 0, DONE * 0.62)), elbow: ease(range(p, DONE * 0.12, DONE * 0.74)),
      wrist: ease(range(p, DONE * 0.32, DONE * 0.88)), fingers: ease(range(p, DONE * 0.48, DONE)),
      index: ease(range(p, DONE * 0.56, DONE)), god: ease(range(p, DONE * 0.55, DONE))
    };
    var q = {
      arm: lerp(POSE0.arm, POSE1.arm, s.shoulder), elbow: lerp(POSE0.elbow, POSE1.elbow, s.elbow),
      wrist: lerp(POSE0.wrist, POSE1.wrist, s.wrist), index: lerp(POSE0.index, POSE1.index, s.index),
      fingers: lerp(POSE0.fingers, POSE1.fingers, s.fingers)
    };
    // Бог: слегка подаётся навстречу и чуть опускает руку
    var far = 1 - s.god, gx0 = adam.naturalWidth + GOD_X;
    var G = mul(move(gx0 + far * 40, -far * 10), rot(far * 0.03, [god.naturalWidth, god.naturalHeight / 2]));
    // финальный сдвиг плеча подобран так, чтобы кончики сошлись (заходят друг в друга на 7 px исходника, чтобы в сетке символов пальцы смыкались без щели)
    var ft = apply(rig(POSE1, 0, 0).index, TIP.adam[0], TIP.adam[1]);
    var fx = gx0 + TIP.god[0] - ft[0] + 7, fy = TIP.god[1] - ft[1];
    var back = W * 0.24 / k;
    var A = rig(q, lerp(fx - back, fx, s.shoulder), lerp(fy + 20, fy, s.shoulder));
    // дыхание: обе руки качаются вместе, контакт не рвётся
    var bx = calm ? 0 : Math.sin(t * 0.8) * 2.5, by = calm ? 0 : Math.sin(t * 0.6 + 1.3) * 2;
    var tip = apply(A.index, TIP.adam[0], TIP.adam[1]);
    return { k: k, ox: ox + bx * k, oy: oy + by * k, A: A, G: G, tip: tip };
  }

  function splat(pts, P, rigged) {
    var k = P.k, ox = P.ox, oy = P.oy, A = P.A, G = P.G, ic = 1 / cw, ir = 1 / ch;
    for (var i = 0; i < pts.length; i += 6) {
      var x = pts[i], y = pts[i + 1], X, Y;
      if (rigged) {
        var wh = pts[i + 3], wi = pts[i + 4], wf = pts[i + 5], wp = 1 - wi - wf, m, w;
        X = 0; Y = 0;
        // линейный скиннинг: сумма положений по костям с весами
        if ((w = 1 - wh) > 0) { m = A.arm; X += w * (m[0] * x + m[2] * y + m[4]); Y += w * (m[1] * x + m[3] * y + m[5]); }
        if ((w = wh * wp) > 0) { m = A.hand; X += w * (m[0] * x + m[2] * y + m[4]); Y += w * (m[1] * x + m[3] * y + m[5]); }
        if ((w = wh * wi) > 0) { m = A.index; X += w * (m[0] * x + m[2] * y + m[4]); Y += w * (m[1] * x + m[3] * y + m[5]); }
        if ((w = wh * wf) > 0) { m = A.fingers; X += w * (m[0] * x + m[2] * y + m[4]); Y += w * (m[1] * x + m[3] * y + m[5]); }
      } else {
        X = G[0] * x + G[2] * y + G[4]; Y = G[1] * x + G[3] * y + G[5];
      }
      var c = ((ox + X * k) * ic) | 0, r = ((oy + Y * k) * ir) | 0;
      if (c < 0 || r < 0 || c >= cols || r >= rows) continue;
      buf[r * cols + c] += pts[i + 2];
    }
  }

  function draw(now) {
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, W, H);   // холст прозрачный: под символами видны лучи света (footer-rays.js)
    if (!ptsA || !ptsG || !cols) return;
    var t = (now - t0) / 1000;
    var p = calm ? 1 : progress();
    var P = pose(p, t);

    // касание: вспышка и рябь запускаются, когда пальцы сошлись; сбрасываются, когда разошлись
    if (!calm) {
      if (p >= DONE && !touched) { touched = true; touchAt = t; burst(P); }
      else if (p < DONE * 0.96) touched = false;
    }

    buf.fill(0);
    splat(ptsA, P, true);
    splat(ptsG, P, false);
    var norm = (P.k * STEP) * (P.k * STEP) / (cw * ch);   // доля ячейки на одну точку

    ctx.font = font;
    ctx.textBaseline = 'middle';
    ctx.textAlign = 'center';
    var n = RAMP.length - 1, tick = calm ? 0 : Math.floor(t * 9);
    var px = pointer.x / cw, py = pointer.y / ch, R = W < 768 ? 9 : 14, hv = hover;
    var tc = (P.ox + P.tip[0] * P.k) / cw, tr = (P.oy + P.tip[1] * P.k) / ch;
    var age = touchAt < 0 ? 99 : t - touchAt, live = age < WAVE_LIFE;
    // касание: мягкая вспышка (нарастает 0.3 с) и ОДНА волна, которая тихо уходит от пальцев через весь футер
    // и расплывается. Волна без свечения: только едва видные ASCII-символы разных бледно-серых оттенков
    // (рисуются после bloom, поэтому не светятся)
    var flash = live ? ease(range(age, 0, 0.3)) * Math.exp(-Math.max(0, age - 0.3) * 2.2) : 0;
    var waveR = age * Math.sqrt(W * W + H * H) / 3.4;                 // радиус гребня, px
    var waveW = W * 0.05 + age * W * 0.035;                           // половина ширины, px (растёт)
    var waveA = live ? ease(range(age, 0, 0.5)) * Math.exp(-age * 0.45) : 0;
    var wave = waveR / cw, wid = waveW / cw;

    // проход 1: яркость каждой ячейки с наведением и вспышкой касания
    for (var r = 0; r < rows; r++) {
      for (var c = 0; c < cols; c++) {
        var l = buf[r * cols + c] * norm;
        if (hv > 0.01) {   // курсор уплотняет символы вокруг себя
          var dx = c - px, dy = (r - py) * 1.8, d = Math.sqrt(dx * dx + dy * dy) / R;
          if (d < 1 && l > 0.03) l = l * (1 + hv * 0.9 * (1 - d)) + hv * 0.05 * (1 - d);
        }
        lum[r * cols + c] = l;
      }
    }

    // проход 2: символ по яркости; на контурах знак по направлению края; свет и тень разной силой
    for (r = 0; r < rows; r++) {
      for (c = 0; c < cols; c++) {
        l = lum[r * cols + c];
        var j = 0, cx = c * cw + cw / 2, cy = r * ch + ch / 2;
        if (l < 0.07) continue;
        var g = Math.pow(clamp(l), 1.3);   // гамма > 1 оставляет светотень на ярком мраморе
        if (tick) { var q = rnd(c * 7.31 + r * 91.7 + tick * 13.1); if (q > 0.86) j += q > 0.93 ? 1 : -1; }
        var i = Math.max(1, Math.min(n, Math.round(g * n) + j));
        var gx = (c + 1 < cols ? lum[r * cols + c + 1] : l) - (c > 0 ? lum[r * cols + c - 1] : l);
        var gy = ((r + 1 < rows ? lum[(r + 1) * cols + c] : l) - (r > 0 ? lum[(r - 1) * cols + c] : l)) * 0.6;
        var mag = Math.sqrt(gx * gx + gy * gy), glyph;
        if (mag > 0.32 && g > 0.18 && g < 0.85) {
          var ax = Math.abs(gx), ay = Math.abs(gy);
          glyph = ax > ay * 2 ? EDGE[0] : ay > ax * 2 ? EDGE[2] : (gx * gy > 0 ? EDGE[3] : EDGE[1]);
        } else glyph = RAMP[i];
        // тень приглушена и холоднее, свет белый, на контуре ярче
        var br = 0.32 + 0.68 * g + Math.min(0.25, mag * 0.5);
        ctx.globalAlpha = br > 1 ? 1 : br;
        ctx.fillStyle = g < 0.38 ? '#aeb4d6' : '#f6f3f9';
        ctx.fillText(glyph, cx, cy);
      }
    }
    ctx.globalAlpha = 1;
    ctx.fillStyle = '#f6f3f9';

    if (!calm) sparksStep(P, p, now);
    // тихое свечение поверх всего; в момент касания чуть сильнее
    bloom(1 + flash * 0.1);
    if (live && waveA > 0.01) waveGlyphs(t, tc, tr, wave, wid, waveA);
  }

  // волна: ASCII-символы того же набора, что у рук, но бледные и без свечения; гребень плотнее, края редеют.
  // Символы медленно перебираются; оттенки серого разные, от почти чёрного до светло-серого
  var GREYS = ['#d9d7e3', '#aeb4d6', '#8d8b91', '#6b6970', '#4a4950'];
  function waveGlyphs(t, tc, tr, wave, wid, waveA) {
    var n = RAMP.length - 1, step = Math.floor(t * 2.2);
    ctx.font = font; ctx.textBaseline = 'middle'; ctx.textAlign = 'center';
    for (var r = 0; r < rows; r++) {
      for (var c = 0; c < cols; c++) {
        if (lum[r * cols + c] >= 0.07) continue;           // поверх рук волна не рисуется
        var ex = c - tc, ey = (r - tr) * 1.8, a1 = (Math.sqrt(ex * ex + ey * ey) - wave) / wid;
        var ring = waveA * Math.exp(-a1 * a1 * 2);          // 0..1, плавный профиль гребня
        if (ring < 0.05) continue;
        var q = rnd(c * 2.93 + r * 43.1 + 9);
        if (q > 0.18 + 0.55 * ring) continue;               // плотность символов растёт к гребню
        var s = rnd(c * 1.9 + r * 7.7), flick = rnd(c * 5.3 + r * 11.9 + step * 7.7);
        var gi = Math.max(1, Math.min(n, Math.round((0.12 + 0.55 * ring * (0.6 + 0.4 * flick)) * n)));
        ctx.globalAlpha = Math.min(0.1, 0.02 + 0.08 * ring) * (0.7 + 0.3 * s);
        ctx.fillStyle = GREYS[(s * GREYS.length) | 0];
        ctx.fillText(RAMP[gi], c * cw + cw / 2, r * ch + ch / 2);
      }
    }
    ctx.globalAlpha = 1;
  }

  function screenTip(P) { return [P.ox + P.tip[0] * P.k, P.oy + P.tip[1] * P.k]; }

  function spark(x, y, sp) {
    var a = Math.random() * Math.PI * 2, v = sp * (0.4 + Math.random());
    sparks.push({ x: x, y: y, vx: Math.cos(a) * v, vy: Math.sin(a) * v * 0.6, life: 0,
      max: 0.4 + Math.random() * 0.7, ch: SPARK[(Math.random() * SPARK.length) | 0] });
  }
  // всплеск символов при касании
  function burst(P) { var s = screenTip(P); for (var i = 0; i < 26; i++) spark(s[0], s[1], 190); }

  // после касания в точке контакта изредка вылетают искры, при наведении чаще
  function sparksStep(P, p, now) {
    var dt = Math.min(0.05, (now - (last || now)) / 1000); last = now;
    var s = screenTip(P);
    if (p >= DONE && Math.random() < (0.8 + hover * 5) * dt) spark(s[0], s[1], 50);
    for (var i = sparks.length - 1; i >= 0; i--) {
      var o = sparks[i];
      o.life += dt; o.x += o.vx * dt; o.y += o.vy * dt; o.vx *= 0.96; o.vy *= 0.96;
      if (o.life > o.max) { sparks.splice(i, 1); continue; }
      ctx.globalAlpha = 0.3 * (1 - o.life / o.max);   // искры бледные, не яркое пятно
      var c = Math.floor(o.x / cw), r = Math.floor(o.y / ch);
      ctx.fillText(o.ch, c * cw + cw / 2, r * ch + ch / 2);
    }
    ctx.globalAlpha = 1;
  }

  function loop(now) {
    if (!visible) { running = false; last = 0; return; }
    hover += ((pointer.on ? 1 : 0) - hover) * 0.08;
    draw(now);
    requestAnimationFrame(loop);
  }
  function start() { if (!running && visible && !calm) { running = true; requestAnimationFrame(loop); } }

  new IntersectionObserver(function (es) {
    visible = es[0].isIntersecting;
    if (calm) draw(performance.now()); else start();
  }).observe(foot);

  // наведение; на телефоне касание считается наведением
  function track(e) {
    var r = box.getBoundingClientRect();
    pointer.x = e.clientX - r.left; pointer.y = e.clientY - r.top;
    pointer.on = !calm;
  }
  foot.addEventListener('pointermove', track);
  foot.addEventListener('pointerdown', track);
  foot.addEventListener('pointerleave', function () { pointer.on = false; });
  foot.addEventListener('pointerup', function (e) { if (e.pointerType !== 'mouse') pointer.on = false; });
  foot.addEventListener('pointercancel', function () { pointer.on = false; });

  function loaded() {
    if (!adam.naturalWidth || !god.naturalWidth) return;
    ptsA = points(adam, true); ptsG = points(god, false);
    draw(performance.now());
  }
  adam.onload = god.onload = loaded;
  if (adam.complete && god.complete) loaded();
  window.addEventListener('resize', resize);
  if (document.fonts && document.fonts.load) document.fonts.load('16px "Departure Mono"').then(function () { draw(performance.now()); });
  resize();
})();
