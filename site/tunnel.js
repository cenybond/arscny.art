/* Тоннель работ (реф The Zoetrope с доски). Настоящая камера в 3D на обычном холсте:
   1) спуск: смотрим сверху вниз в колодец из экранов, на дне круглый пол;
   2) камера переворачивается на уровень глаз, за спину человеку;
   3) зал: скролл крутит стену, очередная работа выезжает вперёд, слева название;
   4) конец: работы выстраиваются в спираль и уходят вверх, финальная фраза; следом наплывает раздел категорий.
   Всё зависит только от u (0..1), то есть листается в обе стороны.
   Чтобы поставить настоящие работы: заполнить title, note и src в WORKS. */
(function () {
  'use strict';

  var WORKS = [];
  // пока заглушки: случайные кадры 16:9 (GPT Image), потом заменить на настоящие работы
  for (var n = 1; n <= 8; n++) WORKS.push({ title: 'WORK 0' + n, note: 'Role, year and a short line — to be added', src: 'assets/works/work-0' + n + '.jpg' });

  // текстура для стены (уменьшенная копия) и средний цвет, чтобы далёкие карточки не мигали при подгрузке
  var TEX_W = 768, TEX_H = 432;
  WORKS.forEach(function (w) {
    if (!w.src) return;
    w.img = new Image();
    w.img.onload = function () {
      var c = document.createElement('canvas');
      c.width = TEX_W; c.height = TEX_H;
      c.getContext('2d').drawImage(w.img, 0, 0, TEX_W, TEX_H);
      try {
        var t = document.createElement('canvas');
        t.width = t.height = 8;
        var tx = t.getContext('2d');
        tx.drawImage(c, 0, 0, 8, 8);
        var d = tx.getImageData(0, 0, 8, 8).data, r = 0, g = 0, b = 0;
        for (var i = 0; i < d.length; i += 4) { r += d[i]; g += d[i + 1]; b += d[i + 2]; }
        w.avg = 'rgb(' + Math.round(r / 64) + ',' + Math.round(g / 64) + ',' + Math.round(b / 64) + ')';
      } catch (e) { w.avg = null; }
      w.tex = c;
    };
    w.img.src = w.src;
  });

  var PALETTE = [['#f52702', '#f6f3f9'], ['#c8fa01', '#000000'], ['#f6f3f9', '#f52702'], ['#232326', '#c8fa01'],
    ['#8a2be2', '#f6f3f9'], ['#ff3d97', '#000000'], ['#2440ff', '#f6f3f9'], ['#b9b7bf', '#000000']];

  var R = 1000, RINGS = 12, RING_H = 420, CARD_H = 318, PER = 10, SPAN = 6.2832 / PER * 0.9, STRIPS = 3;
  var FIG_H = 430, NEAR = 60;
  // спираль в конце: лента карточек перед камерой, 12 штук на виток
  var COIL_N = 12, COIL_R = 520, COIL_Z = 700, COIL_PITCH = 560, COIL_H = 300, COIL_DTH = 6.2832 / COIL_N * 0.92;

  function clamp(v) { return v < 0 ? 0 : v > 1 ? 1 : v; }
  function range(v, a, b) { return clamp((v - a) / (b - a)); }
  function ease(t) { return t * t * (3 - 2 * t); }
  function lerp(a, b, t) { return a + (b - a) * t; }
  function mix(a, b, t) { return { y: lerp(a.y, b.y, t), z: lerp(a.z, b.z, t), pitch: lerp(a.pitch, b.pitch, t) }; }

  // extra: насколько камера выше стартовой точки (подлёт издалека перед спуском), 0 = обычное положение
  function state(u, W, H, extra) {
    var top = { y: RINGS * RING_H * 0.95, z: 0, pitch: 1.5708 };
    var low = { y: RING_H * 3.1, z: 0, pitch: 1.5708 };
    var hall = { y: 330, z: -760, pitch: -0.05 };
    var cam = mix(top, low, ease(range(u, 0, 0.27)));
    if (u > 0.27) cam = mix(low, hall, ease(range(u, 0.27, 0.4)));
    if (u > 0.86) {
      // финал: камера отъезжает назад и чуть поднимается, взгляд следует за улетающими вверх работами; человек остаётся на месте.
      // При ex = 0 это ровно положение зала (y 330, z -760, взгляд чуть вверх), без скачка.
      var ex = ease(range(u, 0.86, 0.915)), cy = 330 + 570 * ex, D = 760 + 2640 * ex, ty = 368 + 700 * ex;
      cam = { y: cy, z: -D, pitch: Math.atan2(cy - ty, D) };
    }
    if (extra) cam = { y: cam.y + extra, z: cam.z, pitch: cam.pitch };

    var browse = range(u, 0.4, 0.86) * (WORKS.length - 0.001);
    var index = Math.floor(browse), frac = browse - index;
    var step = 6.2832 / PER;
    var hallK = ease(range(u, 0.37, 0.43)) * (1 - ease(range(u, 0.84, 0.89)));
    return {
      u: u, W: W, H: H, cam: cam, F: Math.max(W, H) * 0.62, exit: range(u, 0.86, 1),
      // камера отъезжает (u 0.86–0.915) и замирает, работы доулетают к 0.925; сразу в этом кадре быстро, но плавно гаснут человек и свет под ногами (u 0.918–0.936, ≈ 130 px); дальше фраза держится до u 1, и раздел категорий наплывает
      glow: 1 - ease(range(u, 0.918, 0.936)),
      index: index, frac: frac,
      spin: u * 2.4 + (index + ease(range(frac, 0.75, 1))) * step,
      hall: hallK,
      // работа отрывается от стены и летит в центр сверху (0 = на стене, 1 = в центре), в конце возвращается на своё место
      fly: hallK * ease(range(frac, 0.03, 0.34)) * (1 - ease(range(frac, 0.78, 1))),
      flyQ: null
    };
  }

  // мир → камера
  function toCam(s, p) {
    var c = Math.cos(s.cam.pitch), sn = Math.sin(s.cam.pitch);
    var x = p[0], y = p[1] - s.cam.y, z = p[2] - s.cam.z;
    return [x, y * c + z * sn, -y * sn + z * c];
  }
  function screen(s, q) { return [s.W / 2 + s.F * q[0] / q[2], s.H / 2 - s.F * q[1] / q[2]]; }

  // многоугольник, обрезанный ближней плоскостью
  function project(s, pts) {
    var cam = pts.map(function (p) { return toCam(s, p); }), out = [];
    for (var i = 0; i < cam.length; i++) {
      var a = cam[i], b = cam[(i + 1) % cam.length];
      if (a[2] >= NEAR) out.push(a);
      if ((a[2] >= NEAR) !== (b[2] >= NEAR)) {
        var t = (NEAR - a[2]) / (b[2] - a[2]);
        out.push([lerp(a[0], b[0], t), lerp(a[1], b[1], t), NEAR]);
      }
    }
    return out.map(function (q) { return screen(s, q); });
  }

  function path(ctx, pts) {
    ctx.beginPath();
    for (var i = 0; i < pts.length; i++) ctx[i ? 'lineTo' : 'moveTo'](pts[i][0], pts[i][1]);
    ctx.closePath();
  }

  // треугольник текстуры на холсте 2D: аффинное отображение куска картинки в треугольник на экране
  function tri(ctx, tex, p0, p1, p2, s0, s1, s2) {
    var det = (s1[0] - s0[0]) * (s2[1] - s0[1]) - (s2[0] - s0[0]) * (s1[1] - s0[1]);
    if (!det) return;
    var a = ((p1[0] - p0[0]) * (s2[1] - s0[1]) - (p2[0] - p0[0]) * (s1[1] - s0[1])) / det;
    var b = ((p1[1] - p0[1]) * (s2[1] - s0[1]) - (p2[1] - p0[1]) * (s1[1] - s0[1])) / det;
    var c = ((p2[0] - p0[0]) * (s1[0] - s0[0]) - (p1[0] - p0[0]) * (s2[0] - s0[0])) / det;
    var d = ((p2[1] - p0[1]) * (s1[0] - s0[0]) - (p1[1] - p0[1]) * (s2[0] - s0[0])) / det;
    var e = p0[0] - a * s0[0] - c * s0[1], f = p0[1] - b * s0[0] - d * s0[1];
    // чуть раздуваем треугольник от центра, чтобы между соседями не было швов
    var cx = (p0[0] + p1[0] + p2[0]) / 3, cy = (p0[1] + p1[1] + p2[1]) / 3;
    ctx.save();
    ctx.beginPath();
    [p0, p1, p2].forEach(function (p, i) {
      var dx = p[0] - cx, dy = p[1] - cy, l = Math.hypot(dx, dy) || 1, k = 0.7 / l;
      ctx[i ? 'lineTo' : 'moveTo'](p[0] + dx * k, p[1] + dy * k);
    });
    ctx.closePath();
    ctx.clip();
    ctx.transform(a, b, c, d, e, f);
    ctx.drawImage(tex, 0, 0);
    ctx.restore();
  }

  // кадр работы на всю карточку, без рамки и подписи (и на стене, и в спирали)
  // m: 0 стена, 1 спираль (меняются только пропорции карточки для обрезки cover)
  function paintImage(ctx, s, at, poly, work, fallback, m) {
    var IN = { u0: 0, u1: 1, v0: 0, v1: 1 };
    var x0 = 1e9, x1 = -1e9, y0 = 1e9, y1 = -1e9, i, j;
    poly.forEach(function (p) { x0 = Math.min(x0, p[0]); x1 = Math.max(x1, p[0]); y0 = Math.min(y0, p[1]); y1 = Math.max(y1, p[1]); });
    if (x1 < 0 || x0 > s.W || y1 < 0 || y0 > s.H) return;
    var size = x1 - x0;
    if (size < 60) {
      var flat = project(s, [at(IN.u0, IN.v0), at(IN.u1, IN.v0), at(IN.u1, IN.v1), at(IN.u0, IN.v1)]);
      if (flat.length > 2) { path(ctx, flat); ctx.fillStyle = work.avg || fallback; ctx.fill(); }
      return;
    }
    var nu = size > 320 ? 6 : size > 150 ? 4 : 2, nv = size > 320 ? 3 : 2, g = [];
    for (j = 0; j <= nv; j++) for (i = 0; i <= nu; i++) {
      var q = toCam(s, at(IN.u0 + (IN.u1 - IN.u0) * i / nu, IN.v0 + (IN.v1 - IN.v0) * j / nv));
      g.push(q[2] > NEAR ? screen(s, q) : null);
    }
    // обрезаем картинку под пропорции окна (cover): на стене окно широкое, в спирали карточка почти квадратная
    var du = IN.u1 - IN.u0, dv = IN.v1 - IN.v0;
    var aspect = lerp(du * SPAN * R / (dv * CARD_H), du * COIL_DTH * COIL_R / (dv * COIL_H), m);
    var sw = Math.min(TEX_W, TEX_H * aspect), sx = (TEX_W - sw) / 2;
    var sh = Math.min(TEX_H, TEX_W / aspect), sy = (TEX_H - sh) / 2, row = nu + 1;
    for (j = 0; j < nv; j++) for (i = 0; i < nu; i++) {
      var a = g[j * row + i], b = g[j * row + i + 1], c = g[(j + 1) * row + i], d = g[(j + 1) * row + i + 1];
      if (!a || !b || !c || !d) continue;
      var sa = [sx + sw * i / nu, sy + sh * j / nv], sb = [sx + sw * (i + 1) / nu, sa[1]];
      var sc = [sa[0], sy + sh * (j + 1) / nv], sd = [sb[0], sc[1]];
      tri(ctx, work.tex, a, b, c, sa, sb, sc);
      tri(ctx, work.tex, b, d, c, sb, sd, sc);
    }
  }

  function onWall(th, y, rad, cz) { rad = rad || R; return [Math.sin(th) * rad, y, Math.cos(th) * rad + (cz || 0)]; }

  // пол освещён сверху (правка 21.12.2026): круглое пятно света на полу, а не просто светящийся шар.
  // Белый (не серый) центр с плато, затем плавный спад к краю; пятно лежит в перспективе (эллипс на полу),
  // под человеком мягкая контактная тень, из-за неё пол читается как поверхность, на которую падает свет.
  // Без обрезки по контуру пола: раньше срез по плоскости камеры давал белую линию под человеком, пока камера выезжала за стену.
  // Цвет с прозрачностью (белый → прозрачный), поэтому по краю нет чёрной подложки и нет шва.
  function floorColor(t) {
    var k = 1 - ease(range(t, 0.24, 1));
    k = Math.pow(k, 1.3);
    return 'rgba(255,255,255,' + k.toFixed(4) + ')';
  }
  function floor(ctx, s) {
    var c = toCam(s, [0, 0, 0]), ex = toCam(s, [R, 0, 0]);
    if (c[2] <= NEAR || ex[2] <= NEAR) return;
    var i, mid = screen(s, c), rx = Math.max(1, Math.abs(screen(s, ex)[0] - mid[0]));
    var far = toCam(s, [0, 0, R]), near = toCam(s, [0, 0, -R]);
    var up = far[2] > NEAR ? Math.abs(mid[1] - screen(s, far)[1]) : rx;
    // нижняя половина: если ближний край диска за камерой или у самой плоскости, берём то же значение (без скачка при выезде камеры)
    var dn = up * 2.4;
    if (near[2] > NEAR) dn = Math.min(dn, Math.abs(screen(s, near)[1] - mid[1]));
    var g = ctx.createRadialGradient(0, 0, 0, 0, 0, 1);
    for (i = 0; i <= 24; i++) g.addColorStop(i / 24, floorColor(i / 24));
    // две половины (верх и низ растянуты по перспективе по-разному) стыкуются по границе целого пикселя через обрезку:
    // иначе на стыке полупрозрачные края складывались и давали светлую линию под человеком
    var dpr = ctx.getTransform().d || 1, yb = Math.round(mid[1] * dpr) / dpr;
    [[up, -1e5, yb + 1e5], [dn, yb, 1e5]].forEach(function (h) {   // [полувысота, верх обрезки, высота обрезки]
      ctx.save();
      ctx.beginPath();
      ctx.rect(-1e5, h[1], 2e5, h[2]);
      ctx.clip();
      ctx.translate(mid[0], mid[1]);
      ctx.scale(rx, Math.max(1, h[0]));
      ctx.fillStyle = g;
      ctx.fillRect(-4, -4, 8, 8);
      ctx.restore();
    });
  }

  function wall(ctx, s, alpha) {
    var cards = [];
    // конец (правка 21.12.2026): стена остаётся на месте и листается как раньше, а в финале работы улетают вверх
    // (верхние первыми, чуть закручиваясь), человек стоит, камера отъезжает (см. state). Картины, оказавшиеся ближе к камере,
    // чем человек, гаснут, пока камера выезжает за стену, чтобы на переднем плане работ не было.
    var zFig = toCam(s, [0, FIG_H / 2, 0])[2], swirl = Math.pow(ease(s.exit), 2) * 1.2;
    for (var r = 0; r < RINGS; r++) {
      for (var k = 0; k < PER; k++) {
        var n = r * PER + k, rank = 1 - n / (RINGS * PER);
        var th = (k + (r % 2) * 0.5) / PER * 6.2832 + s.spin + swirl;
        // все работы уходят к exit ≈ 0.46 (u ≈ 0.925), камера к этому времени уже стоит; дальше человек ещё виден в пустоте, потом всё гаснет
        var lift = Math.pow(ease(range(s.exit, rank * 0.14, rank * 0.14 + 0.32)), 2) * 3600;
        var y = r * RING_H + (RING_H - CARD_H) / 2 + lift;
        var c0 = onWall(th, y + CARD_H / 2);
        var z = toCam(s, c0)[2];
        var vis = 1 - ease(range(s.exit, 0, 0.12)) * (1 - ease(range(z - zFig, -250, 150)));
        if (z > -R * 0.3 && vis > 0.01) cards.push({ r: r, k: k, th: th, y: y, z: z, m: 0, vis: vis, id: (r * 3 + k) % WORKS.length, pal: (r * 3 + k) % PALETTE.length });
      }
    }
    cards.sort(function (a, b) { return b.z - a.z; });
    s.flyQ = null;
    var sel = s.fly > 0.001 ? pickCard(s.index, s.W, s.H) : null;
    cards.forEach(function (card) {
      var pal = PALETTE[card.pal], work = WORKS[card.id];
      function at(u, v) {
        var a = onWall(card.th + (u - 0.5) * SPAN, card.y + (1 - v) * CARD_H);
        if (card.m <= 0) return a;
        // у спирали ход по u обратный, чтобы названия на ближней стороне читались, а не зеркалились
        var b = onWall(card.thc - (u - 0.5) * COIL_DTH, card.yc + (1 - v) * COIL_H - (u - 0.5) * coilSlope, COIL_R, COIL_Z);
        return [lerp(a[0], b[0], card.m), lerp(a[1], b[1], card.m), lerp(a[2], b[2], card.m)];
      }
      if (sel && card.r === sel.r && card.k === sel.k) {
        // эта карточка сейчас летит в центр: на стене её нет, углы её места отдаём в front()
        var cq = [at(0, 0), at(1, 0), at(1, 1), at(0, 1)].map(function (pt) { return toCam(s, pt); });
        if (cq.every(function (q) { return q[2] > NEAR; })) s.flyQ = cq.map(function (q) { return screen(s, q); });
        return;
      }
      var outline = [], i;
      for (i = 0; i <= STRIPS; i++) outline.push(at(i / STRIPS, 0));
      for (i = STRIPS; i >= 0; i--) outline.push(at(i / STRIPS, 1));
      var poly = project(s, outline);
      if (poly.length < 3) return;
      var fog = clamp((card.z - 1200) / 4200) * 0.82;
      ctx.globalAlpha = alpha * card.vis;
      path(ctx, poly);
      // с кадром цветной рамки нет: подложка под ним берёт его средний цвет
      ctx.fillStyle = work.tex ? (work.avg || pal[0]) : pal[0];
      ctx.fill();
      if (work.tex) paintImage(ctx, s, at, poly, work, pal[1], card.m);
      else {
        var shape = [];
        for (i = 0; i < 16; i++) {
          var a = i / 16 * 6.2832;
          shape.push(at(0.5 + Math.cos(a) * (card.id % 3 ? 0.18 : 0.3), 0.44 + Math.sin(a) * (card.id % 2 ? 0.26 : 0.14)));
        }
        var inner = project(s, shape);
        if (inner.length > 2) { path(ctx, inner); ctx.fillStyle = pal[1]; ctx.fill(); }
      }
      // подпись, когда карточка достаточно крупная и целиком перед камерой
      var p0 = toCam(s, at(0.07, 0.88)), p1 = toCam(s, at(0.55, 0.88));
      // на карточке с кадром подписи нет (подпись работы только крупная слева в зале)
      var labelA = work.tex ? 0 : 1;
      if (labelA > 0 && p0[2] > NEAR && p1[2] > NEAR) {
        var t0 = screen(s, p0), t1 = screen(s, p1), len = Math.hypot(t1[0] - t0[0], t1[1] - t0[1]);
        if (len > 45 && len < 700) {
          ctx.save();
          ctx.globalAlpha = alpha * labelA;
          ctx.translate(t0[0], t0[1]);
          ctx.rotate(Math.atan2(t1[1] - t0[1], t1[0] - t0[0]));
          ctx.fillStyle = pal[1];
          ctx.font = len * 0.15 + 'px "Departure Mono", monospace';
          ctx.textAlign = 'left';
          ctx.textBaseline = 'alphabetic';
          ctx.fillText(work.title, 0, 0);
          ctx.restore();
        }
      }
      if (fog > 0) { path(ctx, poly); ctx.fillStyle = 'rgba(0,0,0,' + fog + ')'; ctx.fill(); }
    });
    ctx.globalAlpha = 1;
  }

  function back(ctx, s, alpha) {
    ctx.save();
    ctx.globalAlpha = alpha * s.glow;   // в финале свет гаснет полностью (вместе с человеком)
    floor(ctx, s);
    ctx.restore();
    wall(ctx, s, alpha);
  }

  // куда прилетает работа в зале: прямоугольник 16:9 сверху по центру
  function targetRect(W, H) {
    var small = W < 720, w = Math.min(small ? W * 0.82 : W * 0.4, H * 0.68);
    return { x: (W - w) / 2, y: H * (small ? 0.14 : 0.09), w: w, h: w * 9 / 16 };
  }

  // какая именно карточка стены вылетает: та с нужной работой, чей центр ближе всего к месту прилёта.
  // Считается по состоянию на начало работы, поэтому внутри одной работы выбор не прыгает.
  var pickCache = {};
  function pickCard(index, W, H) {
    var key = index + ':' + W + ':' + H;
    if (pickCache[key]) return pickCache[key];
    var u0 = 0.4 + 0.46 * index / (WORKS.length - 0.001) + 0.0004, s0 = state(u0, W, H, 0), T = targetRect(W, H);
    var best = null, bestD = 1e18;
    for (var r = 0; r < RINGS; r++) for (var k = 0; k < PER; k++) {
      if ((r * 3 + k) % WORKS.length !== index) continue;
      var th = (k + (r % 2) * 0.5) / PER * 6.2832 + s0.spin;
      var q = toCam(s0, onWall(th, r * RING_H + (RING_H - CARD_H) / 2 + CARD_H / 2));
      if (q[2] < NEAR) continue;
      var sc = screen(s0, q), d = Math.hypot(sc[0] - W / 2, sc[1] - (T.y + T.h / 2));
      if (d < bestD) { bestD = d; best = { r: r, k: k }; }
    }
    return (pickCache[key] = best || { r: 0, k: 0 });
  }

  // работа летит со своего места на стене в центр: углы плавно переходят из четырёхугольника на стене в прямоугольник
  function flyCard(ctx, s, work, pal) {
    var T = targetRect(s.W, s.H), p = s.fly;
    var tg = [[T.x, T.y], [T.x + T.w, T.y], [T.x + T.w, T.y + T.h], [T.x, T.y + T.h]];
    var q = s.flyQ;
    if (!q) {
      // место на стене не видно (за краем кадра): вырастаем из центра
      var cx = T.x + T.w / 2, cy = T.y + T.h / 2;
      q = tg.map(function (c) { return [cx + (c[0] - cx) * 0.2, cy + (c[1] - cy) * 0.2 + s.H * 0.12]; });
    }
    var P = q.map(function (c, i) { return [lerp(c[0], tg[i][0], p), lerp(c[1], tg[i][1], p)]; });
    function bil(u, v) {
      var top = [lerp(P[0][0], P[1][0], u), lerp(P[0][1], P[1][1], u)], bot = [lerp(P[3][0], P[2][0], u), lerp(P[3][1], P[2][1], u)];
      return [lerp(top[0], bot[0], v), lerp(top[1], bot[1], v)];
    }
    ctx.save();
    ctx.globalAlpha = 1;
    var im = work.img, ok = im && im.complete && im.naturalWidth;
    if (!ok) {
      path(ctx, P);
      ctx.fillStyle = pal[0];
      ctx.fill();
    } else {
      var nu = 8, nv = 5, iw = im.naturalWidth, ih = im.naturalHeight, g = [], i, j;
      for (j = 0; j <= nv; j++) for (i = 0; i <= nu; i++) g.push(bil(i / nu, j / nv));
      for (j = 0; j < nv; j++) for (i = 0; i < nu; i++) {
        var a = g[j * (nu + 1) + i], b = g[j * (nu + 1) + i + 1], c = g[(j + 1) * (nu + 1) + i], d = g[(j + 1) * (nu + 1) + i + 1];
        var sa = [iw * i / nu, ih * j / nv], sb = [iw * (i + 1) / nu, sa[1]], sc = [sa[0], ih * (j + 1) / nv], sd = [sb[0], sc[1]];
        tri(ctx, im, a, b, c, sa, sb, sc);
        tri(ctx, im, b, d, c, sb, sd, sc);
      }
    }
    ctx.restore();
  }

  // размытие движения при спуске: радиальное (как зум) плюс лёгкий поворот; в центре резко, к краю сильнее
  var BL = null;
  function blurAmount(s) {
    var descent = 1 - ease(range(s.u, 0.18, 0.27));              // весь спуск по колонне, гаснет только к посадке
    var t2 = range(s.u, 0.27, 0.4), t3 = range(s.u, 0.86, 0.92);
    return Math.max(descent, 0.7 * 4 * t2 * (1 - t2), 0.9 * 4 * t3 * (1 - t3));  // + наклон камеры и подъём спирали в конце
  }
  function backBlur(ctx, s, alpha, amount) {
    if (!(amount > 0.02)) { back(ctx, s, alpha); return; }
    var cv = ctx.canvas, w = cv.width, h = cv.height, dpr = w / s.W;
    if (!BL) {
      BL = { a: document.createElement('canvas'), b: document.createElement('canvas') };
      BL.ac = BL.a.getContext('2d'); BL.bc = BL.b.getContext('2d');
    }
    if (BL.a.width !== w || BL.a.height !== h) { BL.a.width = w; BL.a.height = h; BL.b.width = w >> 1; BL.b.height = h >> 1; }
    BL.ac.setTransform(dpr, 0, 0, dpr, 0, 0);
    BL.ac.clearRect(0, 0, s.W, s.H);
    back(BL.ac, s, alpha);
    var bw = BL.b.width, bh = BL.b.height, bc = BL.bc, N = 9, i;
    bc.setTransform(1, 0, 0, 1, 0, 0);
    bc.globalCompositeOperation = 'source-over';
    bc.globalAlpha = 1;
    bc.clearRect(0, 0, bw, bh);
    for (i = 0; i < N; i++) {
      var f = i / (N - 1), sc = 1 + f * 0.11 * amount;
      bc.save();
      bc.globalAlpha = 1 / (i + 1);
      bc.translate(bw / 2, bh / 2);
      bc.rotate((f - 0.5) * 0.035 * amount);
      bc.scale(sc, sc);
      bc.drawImage(BL.a, -bw / 2, -bh / 2, bw, bh);
      bc.restore();
    }
    var diag = Math.hypot(bw, bh) / 2, g = bc.createRadialGradient(bw / 2, bh / 2, diag * 0.22, bw / 2, bh / 2, diag * 0.7);
    g.addColorStop(0, 'rgba(0,0,0,0)');
    g.addColorStop(1, 'rgba(0,0,0,1)');
    bc.globalCompositeOperation = 'destination-in';
    bc.fillStyle = g;
    bc.fillRect(0, 0, bw, bh);
    ctx.save();
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.drawImage(BL.a, 0, 0);
    ctx.globalAlpha = Math.min(1, amount * 1.9);
    ctx.drawImage(BL.b, 0, 0, bw, bh, 0, 0, w, h);
    // по краю кадра чуть темнее, как на записи
    var vg = ctx.createRadialGradient(w / 2, h / 2, Math.min(w, h) * 0.3, w / 2, h / 2, Math.hypot(w, h) / 2);
    vg.addColorStop(0, 'rgba(0,0,0,0)');
    vg.addColorStop(1, 'rgba(0,0,0,' + (0.35 * amount) + ')');
    ctx.globalAlpha = 1;
    ctx.fillStyle = vg;
    ctx.fillRect(0, 0, w, h);
    ctx.restore();
  }

  // где и каким рисовать человека: падает по оси, приземляется, стоит
  function figure(s) {
    var landed = ease(range(s.u, 0.05, 0.28));   // до касания пола в клипе приземления (u ≈ 0.277)
    var y = lerp(RINGS * RING_H * 0.62, 0, landed);
    var q = toCam(s, [0, y + FIG_H / 2, 0]);
    var mid = q[2] > NEAR ? screen(s, q) : [s.W / 2, s.H / 2];
    // в полёте человек небольшой, крупным становится только в зале
    var most = s.H * lerp(0.3, 0.6, ease(range(s.u, 0.27, 0.4)));
    var h = Math.max(s.H * 0.11, Math.min(most, s.F * FIG_H / Math.max(q[2], NEAR)));
    var falling = 1 - ease(range(s.u, 0.28, 0.38));
    return { x: mid[0], y: mid[1], h: h, rot: falling * (s.u * 14), wave: falling };
  }

  // вылетевшая со стены работа, название слева и финальная фраза
  function front(ctx, s) {
    var W = s.W, H = s.H, small = W < 720;
    ctx.save();
    if (s.hall > 0) {
      var work = WORKS[s.index], pal = PALETTE[s.index % PALETTE.length];
      if (s.fly > 0.001) flyCard(ctx, s, work, pal);
      var shown = s.hall * ease(range(s.frac, 0.05, 0.25)) * (1 - ease(range(s.frac, 0.85, 1)));
      var m = small ? 16 : 48, size = Math.min(W * 0.11, 88);
      ctx.globalAlpha = shown;
      ctx.fillStyle = '#f6f3f9';
      ctx.textAlign = 'left';
      ctx.textBaseline = 'alphabetic';
      ctx.font = '600 ' + size + 'px "Unbounded", sans-serif';
      ctx.fillText(work.title, m, H - 108);
      ctx.font = (small ? 13 : 16) + 'px "Golos Text", sans-serif';
      ctx.fillText(work.note, m, H - 78);
    }
    // фраза загорается сразу, как гаснет человек (u 0.934–0.956) и держится до u 1: после небольшого скролла её накрывает следующий раздел
    var fin = ease(range(s.u, 0.934, 0.956));
    if (fin > 0) {
      ctx.globalAlpha = fin;
      ctx.fillStyle = '#f6f3f9';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      var fs = Math.min(W * 0.085, 104);
      ctx.font = '600 ' + fs + 'px "Unbounded", sans-serif';
      // без свечения (правка 21.12.2026): чистый текст
      ctx.fillText('YOUR PROJECT', W / 2, H / 2 - fs * 0.5);
      ctx.fillText('COULD BE NEXT', W / 2, H / 2 + fs * 0.5);
    }
    ctx.restore();
  }

  window.Tunnel = { state: state, back: back, backBlur: backBlur, blur: blurAmount, figure: figure, front: front };
})();
