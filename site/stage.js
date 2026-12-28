/* Сцена 1–4 на одном холсте: буквы → провал сквозь стекло → падение с текстом → тоннель работ (tunnel.js).
   Всё, кроме покачивания и помех, зависит только от скролла, поэтому листается в обе стороны.

   КАК ЗАМЕНИТЬ ЗАГЛУШКИ
   - буквы:      положить PNG с прозрачностью и вписать путь в LETTER_SRC (порядок: A R S C N Y P O R T F O L I O)
   - персонаж:   вписать путь в FIGURE_SRC (анфас, прозрачный PNG)
   - работы:     заполнить WORKS в tunnel.js
   - навыки:     переписать SKILLS */
(function () {
  'use strict';

  // 3D-буквы из Nano Banana, вырезаны с прозрачным фоном (источники: Downloads/Nano Banana 3 2026-12-21 00-46*.png)
  var LETTER_SRC = ['01-a', '02-r', '03-s', '04-c', '05-n', '06-y', '07-p', '08-o', '09-r', '10-t', '11-f', '12-o', '13-l', '14-i', '15-o']
    .map(function (n) { return 'assets/letters/' + n + '.png?v=5'; });
  var FIGURE_SRC = null;    // например 'assets/me.png'

  // Черновой текст: заменить на настоящие навыки.
  var SKILLS = ('MOTION THAT HAS WEIGHT.|SHAPE, LIGHT AND TIMING.|' +
    'THREE-DIMENSIONAL TYPE.|CHARACTERS THAT MOVE.|ART DIRECTION.|IDENTITY SYSTEMS.|INTERFACES YOU WANT TO TOUCH.|' +
    'FROM SKETCH TO RELEASE.|ONE IDEA, MANY FORMATS.|CURIOUS ABOUT EVERY TOOL.|DETAILS OVER DECORATION.|' +
    'IF IT LOOKS ALMOST RIGHT, IT IS NOT DONE.|DESIGN. MOTION. 3D. WEB.|KEEP IT BOLD.|KEEP IT READABLE.|' +
    'MAKE IT FEEL ALIVE.|THEN MAKE IT FASTER.').split('|');

  var COL = { red: '#f52702', lime: '#c8fa01', paper: '#f6f3f9', silver: '#b9b7bf', violet: '#8a2be2', pink: '#ff3d97' };
  var LETTER_COL = ['red', 'lime', 'silver', 'violet', 'red', 'paper', 'lime', 'pink', 'paper', 'red', 'silver', 'lime', 'silver', 'paper', 'pink'];
  var WORDS = ['ARSCNY', 'PORTFOLIO'];
  // Слой каждой буквы: 0 дальняя, 1 ближняя. Соседние буквы всегда на разных слоях (разница не меньше 0.25),
  // поэтому любое наплывание читается как «эта ближе», а не как случайное наложение. Порядок как у LETTER_SRC.
  var DEPTH = [0.9, 0.3, 0.7, 0.2, 0.8, 0.4,   0.6, 0.95, 0.25, 0.75, 1.0, 0.9, 0.2, 0.7, 0.45];
  // зазор между буквами в долях ширины: у PORTFOLIO теснее, у ARSCNY почти впритык
  var SPACING = [1.03, 0.94];

  var story = document.getElementById('story');
  var cv = document.getElementById('stage');
  var ctx = cv.getContext('2d');
  var hint = document.getElementById('hint');
  var heroGrid = document.getElementById('hero-grid');
  var calm = matchMedia('(prefers-reduced-motion: reduce)').matches;

  function mk() { return document.createElement('canvas'); }
  var hero = mk(), hctx = hero.getContext('2d');       // буквы
  var fig = mk(), fctx = fig.getContext('2d');         // персонаж
  var tint = mk(), tctx = tint.getContext('2d');       // цветные копии для помех
  var probe = mk(), pctx = probe.getContext('2d', { willReadFrequently: true });
  probe.width = probe.height = 96;

  function img(src) { if (!src) return null; var i = new Image(); i.src = src; return i; }
  function ready(i) { return i && i.complete && i.naturalWidth; }
  // после загрузки каждой картинки раскладка пересчитывается: ширина буквы зависит от её пропорций
  var letterImgs = LETTER_SRC.map(function (s) {
    var i = img(s);
    if (i) i.addEventListener('load', function () { layout(); });
    return i;
  });
  var figImg = img(FIGURE_SRC);

  var W = 0, H = 0, dpr = 1, letters = [], order = [], zone = null;
  var pointer = { x: -1, y: -1, inside: false }, tapped = false;
  var scatter = 0, scatterV = 0, progress = 0, last = 0, textX = [], pvel = 0, pPrev = 0;

  function clamp(v) { return v < 0 ? 0 : v > 1 ? 1 : v; }
  function range(p, a, b) { return clamp((p - a) / (b - a)); }
  function ease(t) { return t * t * (3 - 2 * t); }
  function lerp(a, b, t) { return a + (b - a) * t; }
  function rnd(n) { var x = Math.sin(n * 127.1 + 311.7) * 43758.5453; return x - Math.floor(x); }

  function resize() {
    dpr = Math.min(window.devicePixelRatio || 1, 1.5);
    W = cv.clientWidth; H = cv.clientHeight;
    [cv, hero].forEach(function (c) { c.width = Math.round(W * dpr); c.height = Math.round(H * dpr); });
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    hctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    layout();
    textX = [];
  }

  // Две строки, каждая целиком в ширину экрана
  function layout() {
    var base = 200;
    hctx.font = '800 ' + base + 'px "Unbounded", "Arial Black", sans-serif';
    // ширина буквы в долях кегля: у картинки по её пропорциям (высота картинки 0.95 кегля), у заглушки по шрифту;
    // множитель SPACING сближает или раздвигает буквы строки
    function unit(n, ch, row) {
      var im = letterImgs[n];
      if (ready(im)) return 0.95 * im.naturalWidth / im.naturalHeight * SPACING[row];
      return hctx.measureText(ch).width / base * 1.02;
    }
    var idx = 0, units = WORDS.map(function (word, row) {
      return word.split('').map(function (ch) { return unit(idx++, ch, row); });
    });
    var widths = units.map(function (row) { return row.reduce(function (s, v) { return s + v; }, 0); });
    var size = Math.min(W * 0.86 / Math.max.apply(null, widths), H * 0.3);
    var lineH = size * 1.1, i = 0;
    letters = [];
    WORDS.forEach(function (word, row) {
      var x = (W - widths[row] * size) / 2, y = H / 2 + (row - 0.5) * lineH;
      word.split('').forEach(function (ch, c) {
        var cw = units[row][c] * size;
        var n = i++;
        letters.push({ ch: ch, x: x + cw / 2, y: y, w: cw, size: size, n: n, col: COL[LETTER_COL[n]], z: DEPTH[n] != null ? DEPTH[n] : rnd(n + 21) });
        x += cw;
      });
    });
    // рисуем от дальних к ближним: ближняя буква ложится поверх
    order = letters.slice().sort(function (a, b) { return a.z - b.z; });
    var half = Math.max.apply(null, widths) * size / 2;
    zone = { x0: W / 2 - half, x1: W / 2 + half, y0: H / 2 - lineH, y1: H / 2 + lineH };
    planScatter();
  }

  // Точки разлёта считаются один раз: у каждой буквы свой габарит с учётом поворота, перекрытия раздвигаются.
  // Середину экрана (фигуру) обходим, пока это возможно; буквы друг на друга не заходят, если есть место.
  // Если места не хватает, остаётся лёгкое наплывание, и оно читается как глубина (слои z, тень от ближней).
  function planScatter() {
    if (!letters.length) return;
    // отрицательный зазор: соседние буквы могут слегка наплывать друг на друга (слои z), но не слипаться
    var gap = -letters[0].size * 0.08;
    var items = letters.map(function (l) {
      var im = letterImgs[l.n], ih = l.size * 0.95, iw = ready(im) ? ih * im.naturalWidth / im.naturalHeight : l.w;
      var roll = (rnd(l.n + 2) - 0.5) * 0.14 + (rnd(l.n + 9) - 0.5) * 1.1;   // тот же угол, что в drawLetters при разлёте
      var c = Math.abs(Math.cos(roll)), s = Math.abs(Math.sin(roll));
      var dx = l.x - W / 2, dy = l.y - H / 2 + (rnd(l.n + 7) - 0.5) * H * 0.3, len = Math.hypot(dx, dy) || 1;
      var far = Math.min(W, H) * (0.34 + rnd(l.n + 3) * 0.3);
      var zs = 0.93 + 0.14 * l.z;   // ближние буквы чуть крупнее (как в drawLetters)
      return { l: l, hw: (iw * c + ih * s) / 2 * zs * 1.03, hh: (iw * s + ih * c) / 2 * zs * 1.03, x: l.x + dx / len * far, y: l.y + dy / len * far };
    });
    // буква всегда целиком в кадре (с запасом на увеличение ближней буквы и поворот)
    function bound(it) {
      var mx = it.hw * 1.08 + 4, my = it.hh * 1.08 + 4;
      var x0 = mx, x1 = W - mx, y0 = my + 44, y1 = H - my;
      it.x = x0 > x1 ? W / 2 : Math.max(x0, Math.min(x1, it.x));
      it.y = y0 > y1 ? H / 2 : Math.max(y0, Math.min(y1, it.y));
    }
    // человек в центре: буквы на него не заходят никогда (жёсткое условие, проверяется последним на каждом проходе)
    var fw = H * 0.2, avoidFigure = W > H * 1.1;
    function clearFigure(it) {
      if (!avoidFigure) return;
      var edge = fw + it.hw;
      if (Math.abs(it.x - W / 2) < edge) it.x = W / 2 + (it.x < W / 2 ? -1 : 1) * edge;
    }
    if (avoidFigure) {
      // стартовая раскладка: буквы делятся на левую и правую половины и встают сеткой по две в ряд,
      // верхняя строка слова остаётся сверху, нижняя снизу
      var sides = [[], []];
      items.forEach(function (it) { sides[it.l.x < W / 2 ? 0 : 1].push(it); });
      while (Math.abs(sides[0].length - sides[1].length) > 1) {
        var hv = sides[0].length > sides[1].length ? 0 : 1, lt = 1 - hv;
        sides[hv].sort(function (a, b) { return Math.abs(a.l.x - W / 2) - Math.abs(b.l.x - W / 2); });
        sides[lt].push(sides[hv].shift());
      }
      sides.forEach(function (arr, s) {
        arr.sort(function (a, b) { return a.l.y - b.l.y || a.l.x - b.l.x; });
        var rows = Math.ceil(arr.length / 2);
        var sx0 = s ? W / 2 + fw : 0, sw = s ? W - sx0 : W / 2 - fw;
        arr.forEach(function (it, k) {
          var r = Math.floor(k / 2), c = k % 2, alone = arr.length % 2 && k === arr.length - 1;
          var cx = alone ? 0.5 : (c ? 0.75 : 0.25) + (r % 2 ? 0.06 : -0.06);
          it.x = sx0 + sw * (cx + (rnd(it.l.n + 31) - 0.5) * 0.12);
          it.y = 50 + (H - 60) * ((r + 0.5) / rows + (rnd(it.l.n + 32) - 0.5) * 0.08);
        });
      });
    }
    for (var iter = 0; iter < 320; iter++) {
      for (var a = 0; a < items.length; a++) for (var b = a + 1; b < items.length; b++) {
        var p = items[a], q = items[b];
        var ox = p.hw + q.hw + gap - Math.abs(p.x - q.x), oy = p.hh + q.hh + gap - Math.abs(p.y - q.y);
        if (ox <= 0 || oy <= 0) continue;
        if (ox < oy) { var sx = (p.x >= q.x ? 1 : -1) * ox / 2; p.x += sx; q.x -= sx; }
        else { var sy = (p.y >= q.y ? 1 : -1) * oy / 2; p.y += sy; q.y -= sy; }
      }
      items.forEach(bound);
      items.forEach(clearFigure);
    }
    items.forEach(function (it) { bound(it); clearFigure(it); it.l.tx = it.x; it.l.ty = it.y; });
  }

  function shade(hex, f) {
    var n = parseInt(hex.slice(1), 16);
    return 'rgb(' + Math.round((n >> 16) * f) + ',' + Math.round((n >> 8 & 255) * f) + ',' + Math.round((n & 255) * f) + ')';
  }

  function drawLetters(t) {
    hctx.clearRect(0, 0, W, H);
    hctx.textAlign = 'center';
    hctx.textBaseline = 'middle';
    order.forEach(function (l) {
      var ph = rnd(l.n) * 6.28, move = calm ? 0 : 1;
      var bob = Math.sin(t * 0.9 + ph) * l.size * 0.035 * move;
      // разлёт: от центра к краям, у каждой буквы своё направление
      var dx = l.x - W / 2, dy = l.y - H / 2 + (rnd(l.n + 7) - 0.5) * H * 0.3;
      var len = Math.hypot(dx, dy) || 1;
      var far = Math.min(W, H) * (0.34 + rnd(l.n + 3) * 0.3);
      var near = pointer.inside ? Math.max(0, 1 - Math.hypot(pointer.x - l.x, pointer.y - l.y) / (l.size * 2.5)) : 0;
      var yaw = (rnd(l.n + 1) - 0.5) * 0.5 + Math.sin(t * 0.6 + ph) * 0.12 * move +
        (pointer.inside ? (pointer.x - l.x) / W * 0.7 : 0) + (rnd(l.n + 5) - 0.5) * 1.6 * scatter;
      var roll = (rnd(l.n + 2) - 0.5) * 0.14 + Math.sin(t * 0.7 + ph) * 0.03 * move + (rnd(l.n + 9) - 0.5) * 1.1 * scatter;
      var im = letterImgs[l.n], pic = ready(im);
      // у картинок нет ни сжатия по ширине (разворота), ни уменьшения при разлёте: буквы всегда целые
      // перспектива слоёв: ближняя буква крупнее и отбрасывает тень на те, что дальше
      var scale = (0.93 + 0.14 * l.z) * (1 + near * 0.08) - (pic ? 0 : scatter * 0.25);

      hctx.save();
      if (pic) {
        // тень видна только там, где ложится на другую букву (на чёрном фоне её не видно)
        hctx.shadowColor = 'rgba(0,0,0,' + (0.35 + 0.35 * l.z) + ')';
        hctx.shadowBlur = l.size * (0.05 + 0.1 * l.z) * dpr;
        hctx.shadowOffsetX = l.size * 0.025 * dpr;
        hctx.shadowOffsetY = l.size * (0.03 + 0.05 * l.z) * dpr;
      }
      // точка разлёта посчитана заранее в planScatter: на экране, без наездов друг на друга
      hctx.translate(lerp(l.x, l.tx, clamp(scatter)), lerp(l.y, l.ty, clamp(scatter)) + bob);
      hctx.rotate(roll);
      hctx.scale((pic ? 1 : Math.cos(yaw)) * scale, scale);
      if (ready(im)) {
        var ih = l.size * 0.95, iw = ih * im.naturalWidth / im.naturalHeight;
        hctx.drawImage(im, -iw / 2, -ih / 2, iw, ih);
      } else {
        hctx.font = '800 ' + l.size + 'px "Unbounded", "Arial Black", sans-serif';
        var depth = l.size * 0.09, steps = 10, sx = Math.sin(yaw) * depth * 2.2;
        hctx.fillStyle = shade(l.col, 0.45);
        for (var s = steps; s > 0; s--) hctx.fillText(l.ch, sx * s / steps, depth * s / steps);
        hctx.fillStyle = l.col;
        hctx.fillText(l.ch, 0, 0);
      }
      hctx.restore();
    });
  }

  // ASCII: фигура из символов (реф «ascii art» с доски)
  var RAMP = ' .:-=+*#%@';
  var asc = mk(), actx = asc.getContext('2d', { willReadFrequently: true });
  function drawAscii(box, alpha, color) {
    var cell = Math.max(6, Math.round(box.S / 70)), n = Math.ceil(box.S / cell);
    if (asc.width !== n) asc.width = asc.height = n;
    actx.clearRect(0, 0, n, n);
    actx.drawImage(fig, 0, 0, n, n);
    var d = actx.getImageData(0, 0, n, n).data;
    ctx.save();
    ctx.globalAlpha = alpha;
    ctx.fillStyle = color;
    ctx.font = cell * 1.35 + 'px "Departure Mono", monospace';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    for (var y = 0; y < n; y++) for (var x = 0; x < n; x++) {
      var i = (y * n + x) * 4;
      if (d[i + 3] < 70) continue;
      var lum = (d[i] * 0.3 + d[i + 1] * 0.59 + d[i + 2] * 0.11) / 255;
      if (f3.k > 0.5) lum = 0.3 + lum * 0.7;   // чёрная модель темнее заглушки: символы всё равно читаются
      ctx.fillText(RAMP[1 + Math.floor(lum * (RAMP.length - 2))], box.x + (x + 0.5) * cell, box.y + (y + 0.5) * cell);
    }
    ctx.restore();
  }

  // Состояние 3D-человека (figure3d.js): задаёт кадр сцены, k = доля 3D (0 — на главном экране рисуется заглушка)
  var f3 = { k: 0, stage: 0, fall: 0, land: 0, panic: 0, blend: 0, view: 0, cy: 330, cz: -760 };

  // Персонаж: на главном экране заглушка, дальше (падение, зал) чёрный 3D-человек, со скроллом заглушка перетекает в него.
  function paintFigure(S, h, rot, wave, t) {
    fctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    fctx.clearRect(0, 0, S, S);
    fctx.translate(S / 2, S / 2);
    fctx.rotate(rot);
    var F3 = window.Figure3D, use3 = f3.k > 0.001 && F3 && F3.ready;
    if (!use3 || f3.k < 0.999) {
      fctx.save();
      fctx.globalAlpha = use3 ? 1 - f3.k : 1;
      paintPlaceholder(S, h, wave, t);
      fctx.restore();
    }
    if (use3) {
      var c3 = F3.render(f3, S, h, dpr);
      if (c3) {
        fctx.save();
        fctx.globalAlpha = f3.k;
        fctx.drawImage(c3, -S / 2, -S / 2, S, S);
        fctx.restore();
      }
    }
  }

  // Заглушка персонажа. wave: 0 — стоит анфас, 1 — машет руками и ногами
  function paintPlaceholder(S, h, wave, t) {
    if (ready(figImg)) {
      var iw = h * figImg.naturalWidth / figImg.naturalHeight;
      fctx.drawImage(figImg, -iw / 2, -h / 2, iw, h);
      return;
    }
    var u = h / 100, g = fctx.createLinearGradient(0, -50 * u, 0, 50 * u);
    g.addColorStop(0, '#f6f3f9'); g.addColorStop(0.5, '#9fb4ff'); g.addColorStop(1, '#3b4bd8');
    fctx.strokeStyle = fctx.fillStyle = g;
    fctx.lineCap = fctx.lineJoin = 'round';
    function limb(x, y, a1, l1, a2, l2, width) {
      var x1 = x + Math.sin(a1) * l1 * u, y1 = y + Math.cos(a1) * l1 * u;
      var x2 = x1 + Math.sin(a2) * l2 * u, y2 = y1 + Math.cos(a2) * l2 * u;
      fctx.lineWidth = width * u; fctx.beginPath(); fctx.moveTo(x, y); fctx.lineTo(x1, y1); fctx.stroke();
      fctx.lineWidth = width * u * 0.78; fctx.beginPath(); fctx.moveTo(x1, y1); fctx.lineTo(x2, y2); fctx.stroke();
    }
    [-1, 1].forEach(function (side) {
      var flap = Math.sin(t * 7 + (side > 0 ? 1.6 : 0)) * wave;
      var arm = side * lerp(0.22, 2.1 + flap * 0.8, wave);
      limb(side * 11 * u, -26 * u, arm, 19, arm + side * lerp(-0.08, 0.3 + flap * 0.6, wave), 18, 7.5);
      var leg = side * lerp(0.07, 0.45 + flap * 0.35, wave);
      limb(side * 6 * u, 4 * u, leg, 22, leg - side * lerp(0.03, 0.5 - flap * 0.4, wave), 21, 9.5);
    });
    fctx.beginPath();
    fctx.moveTo(-12 * u, -29 * u); fctx.lineTo(12 * u, -29 * u); fctx.lineTo(9 * u, 6 * u); fctx.lineTo(-9 * u, 6 * u);
    fctx.closePath(); fctx.lineWidth = 6 * u; fctx.stroke(); fctx.fill();
    fctx.beginPath(); fctx.arc(0, -40 * u, 7.5 * u, 0, 6.2832); fctx.fill();
  }

  // Помехи: цветные копии, сдвинутые полосы, квадраты, рамки с номерами, точки
  function drawFigure(o, t) {
    // у 3D-человека запас по краям больше: на полу под ним лежит тень
    var S = Math.ceil(o.h * (1.5 + 0.8 * f3.k)), px = Math.ceil(S * dpr);
    if (fig.width !== px) fig.width = fig.height = tint.width = tint.height = px;
    paintFigure(S, o.h, o.rot, o.wave, t);
    // строчная развёртка только по самой фигуре
    fctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    fctx.globalCompositeOperation = 'source-atop';
    fctx.fillStyle = 'rgba(0,0,0,0.35)';
    // (у 3D-человека развёртки нет: она давала чёрные полосы на теле и на тени)
    if (f3.k < 0.5) for (var sy = 0; sy < S; sy += 5) fctx.fillRect(0, sy, S, 1);
    // на главном экране человек виден по пояс: ниже ноги растворяются в темноте
    if (o.fade > 0.01) {
      var fg = fctx.createLinearGradient(0, S / 2 + o.h * 0.04, 0, S / 2 + o.h * 0.34);
      fg.addColorStop(0, 'rgba(0,0,0,0)');
      fg.addColorStop(0.45, 'rgba(0,0,0,' + 0.6 * o.fade + ')');
      fg.addColorStop(1, 'rgba(0,0,0,' + o.fade + ')');
      fctx.globalCompositeOperation = 'destination-out';
      fctx.fillStyle = fg;
      fctx.fillRect(0, S / 2 + o.h * 0.04, S, S);
    }
    fctx.globalCompositeOperation = 'source-over';
    var x = o.x - S / 2, y = o.y - S / 2;
    // правка 21.12.2026: помехи только у человека на главном экране (заглушка), у 3D-человека их нет совсем
    var clean = 1 - f3.k;
    var burst = calm ? 0 : Math.max(o.glitch, Math.pow(Math.max(0, Math.sin(t * 1.7)), 24) * 0.8) * clean;
    var tick = Math.floor(t * 12);

    ctx.save();
    var solid = o.alpha * (1 - (o.ascii || 0));
    // у чёрной 3D-модели цветные копии слабее: в покое лёгкая кромка, при всплеске помех сильнее
    ctx.globalAlpha = solid * 0.55 * clean;
    ctx.globalCompositeOperation = 'lighter';
    if (clean > 0.01) [[COL.red, -1], [COL.lime, 1]].forEach(function (c) {
      tctx.setTransform(1, 0, 0, 1, 0, 0);
      tctx.globalCompositeOperation = 'copy';
      tctx.drawImage(fig, 0, 0);
      tctx.globalCompositeOperation = 'source-in';
      tctx.fillStyle = c[0];
      tctx.fillRect(0, 0, px, px);
      ctx.drawImage(tint, x + c[1] * (3 + burst * 16), y, S, S);
    });
    ctx.globalCompositeOperation = 'source-over';
    ctx.globalAlpha = solid;
    var rows = f3.k > 0.5 ? 1 : 28, rh = S / rows;   // у 3D-человека одним куском: полосы с нахлёстом по 0.5 px темнили полупрозрачную тень
    for (var r = 0; r < rows; r++) {
      var off = rnd(tick * 31 + r) < burst * 0.35 ? (rnd(tick + r * 7) - 0.5) * o.h * 0.18 : 0;
      ctx.drawImage(fig, 0, r * px / rows, px, px / rows, x + off, y + r * rh, S, rows > 1 ? rh + 0.5 : rh);
    }
    ctx.globalAlpha = o.alpha * clean;
    if (!calm && clean > 0.01) {
      ctx.lineWidth = 1;
      ctx.font = '11px "Departure Mono", monospace';
      ctx.textAlign = 'left';
      ctx.textBaseline = 'bottom';
      var slow = Math.floor(t * 3);
      for (var b = 0; b < 4; b++) {
        var bx = o.x + (rnd(slow + b * 11) - 0.5) * o.h * 0.6, by = o.y + (rnd(slow + b * 17) - 0.5) * o.h * 0.9;
        var bw = 14 + rnd(slow + b) * o.h * 0.12;
        ctx.strokeStyle = ctx.fillStyle = b % 2 ? COL.lime : COL.paper;
        ctx.strokeRect(bx - bw / 2, by - bw / 2, bw, bw);
        ctx.fillText(String(100 + Math.floor(rnd(slow + b * 5) * 899)), bx - bw / 2, by - bw / 2 - 2);
      }
      ctx.fillStyle = COL.paper;
      for (var d = 0; d < 60; d++) ctx.fillRect(o.x + (rnd(d * 3 + slow) - 0.5) * o.h * 0.9, o.y + (rnd(d * 5 + slow) - 0.5) * o.h, 2, 2);
    }
    ctx.restore();
    return { S: S, x: x, y: y };
  }

  var SCRAMBLE_ABC = 'ABCDEFGHIKLMNORSTUVXYZ0123456789#/_', scr = [];

  // Текст облипает фигуру: строки подходят к её краям слева и справа
  function drawSkills(box, p) {
    var show = range(p, 0.2, 0.29), split = ease(range(p, 0.48, 0.57));
    // правка 21.12.2026: когда внизу уже виден тоннель, надписи гаснут (прозрачнее и прозрачнее), к входу человека в тоннель их нет совсем
    var fade = ease(range(p, 0.3, 0.39));
    if (show <= 0 || split >= 1 || fade >= 1) return;
    pctx.clearRect(0, 0, 96, 96);
    pctx.drawImage(fig, 0, 0, 96, 96);
    var a = pctx.getImageData(0, 0, 96, 96).data;
    // .t-label из дизайн-системы: Departure Mono, заглавные, 11 px (шрифт чёткий только на кратных 11)
    var small = W < 720, size = 11, step = small ? 18 : 22, gap = small ? 10 : 26;
    var maxW = Math.min(W * (small ? 0.34 : 0.25), 340), top = H * 0.13, count = Math.floor(H * 0.76 / step);
    var shift = Math.floor(p * 60);
    ctx.save();
    ctx.font = '400 ' + size + 'px "Departure Mono", ui-monospace, Consolas, monospace';
    ctx.textBaseline = 'middle';
    var cw = ctx.measureText('M').width;
    // строки, которые влезают в колонку: моноширинный текст не сжимаем
    var fits = SKILLS.filter(function (s) { return s.length * cw <= maxW; });
    if (!fits.length) fits = SKILLS;
    var lastL = box.x + box.S * 0.4, lastR = box.x + box.S * 0.6;
    for (var i = 0; i < count; i++) {
      var y = top + i * step, row = Math.floor((y - box.y) / box.S * 96), min = 96, max = -1;
      for (var rr = row - 2; rr <= row + 2; rr++) {
        if (rr < 0 || rr > 95) continue;
        for (var c = 0; c < 96; c++) if (a[(rr * 96 + c) * 4 + 3] > 60) { if (c < min) min = c; if (c > max) max = c; }
      }
      if (max >= 0) { lastL = box.x + min / 96 * box.S; lastR = box.x + (max + 1) / 96 * box.S; }
      var cur = textX[i] || (textX[i] = [lastL, lastR]);
      cur[0] = lerp(cur[0], lastL, 0.18);
      cur[1] = lerp(cur[1], lastR, 0.18);
      var appear = ease(range(show * 1.6 - i / count * 0.6, 0, 1));
      for (var side = 0; side < 2; side++) {
        var seed = i * 2 + side;
        var text = fits[(seed + shift) % fits.length], tw = text.length * cw;
        ctx.globalAlpha = appear * (1 - split) * (1 - fade);
        ctx.fillStyle = COL.paper;   // только белые, зелёных строк нет (правка 21.12.2026)
        ctx.textAlign = side ? 'left' : 'right';
        // в конце текст «трескается»
        var tx = cur[side] + (side ? gap : -gap) + (side ? 1 : -1) * split * (80 + rnd(seed) * W * 0.4);
        var room = Math.min(maxW, side ? W - (cur[1] + gap) - 8 : cur[0] - gap - 8);
        if (tw > room) continue;
        var ty = y + (rnd(seed + 3) - 0.5) * split * H * 0.5;

        // перебор букв при наведении (как у ссылки в дизайн-системе): шаг 30 мс, ~60 мс на букву, слева направо
        var slot = scr[seed] || (scr[seed] = { t0: -9, on: false });
        var hx0 = side ? tx : tx - tw;
        var hov = !calm && pointer.inside && split < 0.02 && fade < 0.3 && appear > 0.9 &&
          pointer.x >= hx0 - 4 && pointer.x <= hx0 + tw + 4 && Math.abs(pointer.y - ty) <= step / 2;
        if (hov && !slot.on) slot.t0 = last;
        slot.on = hov;
        var shown = text, tick = Math.floor((last - slot.t0) / 0.03), done = tick * 0.5;
        if (tick >= 0 && done <= text.length) {
          shown = '';
          for (var n = 0; n < text.length; n++) {
            var ch = text.charAt(n);
            shown += (n < done || ch === ' ') ? ch : SCRAMBLE_ABC.charAt(Math.floor(rnd(tick * 17.3 + n * 3.1 + seed) * SCRAMBLE_ABC.length));
          }
        }
        // целые пиксели: пиксельный шрифт на дробных координатах мылится
        ctx.fillText(shown, Math.round(tx), Math.round(ty));
      }
    }
    ctx.restore();
  }


  function frame(now) {
    requestAnimationFrame(frame);
    var t = now / 1000, dt = Math.min(0.05, t - last || 0.016);
    last = t;
    var rect = story.getBoundingClientRect();
    if (rect.bottom < 0) return;
    progress = clamp(-rect.top / (rect.height - H));
    // пороги ниже заданы в «экранах / 8»: тоннель получает весь остаток скролла после 0.52
    var p = progress * 1.875;
    // скорость скролла (сглаженная): от неё зависит размытие движения при спуске
    pvel += (Math.abs(p - pPrev) / Math.max(dt, 0.001) - pvel) * Math.min(1, dt * 8);
    pPrev = p;

    var over = pointer.inside && zone && pointer.x > zone.x0 && pointer.x < zone.x1 && pointer.y > zone.y0 && pointer.y < zone.y1;
    // разлёт только от скролла (решение 21.12.2026): наведение и тап на буквы ничего не разводят
    var target = (p >= 0.015 && p < 0.3) ? 1 : 0;
    // пружина: плавно разъезжаются и возвращаются
    scatterV += ((target - scatter) * 38 - scatterV * 11) * dt;
    scatter += scatterV * dt;

    var crack = range(p, 0.03, 0.075), br = range(p, 0.075, 0.2), fly = ease(range(p, 0.085, 0.2)), enter = ease(range(p, 0.5, 0.64));
    // тоннель заканчивается чуть раньше конца скролла: последнюю «страницу» накрывает раздел категорий
    // подлёт издалека: камера начинает очень высоко над колодцем и ровно (по логарифму расстояния) снижается,
    // колодец сначала крошечный тёмный круг в центре, потом растёт; до начала спуска (p 0.52) подлёт заканчивается
    var gk = range(p, 0.3, 0.55), g = 0.5 * gk + 0.5 * (1 - (1 - gk) * (1 - gk));
    var far = gk >= 1 ? 0 : 300 * Math.pow(120, 1 - g) - 300;
    var tun = gk > 0 ? Tunnel.state(range(p, 0.52, 1.75), W, H, far) : null;
    var baseH = Math.min(H * 0.66, W * 1.1);
    // камера уходит вниз вслед за человеком (для букв)
    var camY = ease(range(p, 0.085, 0.22)) * H * 0.7 + ease(range(p, 0.23, 0.33)) * H * 0.35;

    ctx.clearRect(0, 0, W, H);

    // ветер падения (правка 21.12.2026): пока человек падает в тоннель, ASCII-штрихи летят ОТ ЦЕНТРА к краям, вытягиваясь вдоль луча
    // и крупнея к краю (как будто и правда падаем вглубь); после приземления остаются прежние бледные колонки, идущие вверх
    if (fly > 0 && !calm) {
      var fallK = tun ? 1 - ease(range(tun.u, 0.27, 0.4)) : 1;
      var gglyphs = '|!:;1l0I/\\\'.';
      ctx.save();
      if (fallK > 0.01) {
        var rcx = W / 2, rcy = H * 0.5, maxR = Math.hypot(W, H) / 2 * 1.05;
        ctx.textBaseline = 'middle';
        ctx.textAlign = 'center';
        for (var ri = 0; ri < 110; ri++) {
          var th = rnd(ri) * 6.2832, spd = 0.6 + 0.8 * rnd(ri + 2), rlen = 2 + Math.floor(rnd(ri + 4) * 3);
          var rr = ((rnd(ri + 1) * maxR + p * H * 5 * spd + t * 70 * spd) % maxR + maxR) % maxR, rk = rr / maxR;
          var rsize = 8 + 9 * rk, rstep = rsize * 1.25, rin = ease(range(rk, 0.07, 0.3));
          if (rin <= 0.01) continue;
          ctx.font = rsize + 'px "Departure Mono", monospace';
          ctx.save();
          ctx.translate(rcx + Math.cos(th) * rr, rcy + Math.sin(th) * rr);
          ctx.rotate(th + Math.PI / 2);
          for (var rj = 0; rj < rlen; rj++) {
            ctx.fillStyle = 'rgba(165,165,172,' + (fly * fallK * rin * (0.16 + 0.16 * rnd(ri + 6)) * (1 - 0.3 * rj / rlen)) + ')';
            ctx.fillText(gglyphs.charAt(Math.floor(rnd(ri * 31 + rj * 7 + Math.floor(t * 5)) * gglyphs.length)), 0, -rj * rstep);
          }
          ctx.restore();
        }
      }
      if (fallK < 0.99) {
        var gstep = 13, gcw = gstep * 0.62;
        ctx.font = '11px "Departure Mono", monospace';
        ctx.textBaseline = 'top';
        ctx.textAlign = 'left';
        for (var i = 0; i < 64; i++) {
          var glen = 2 + Math.floor(rnd(i + 4) * 3), gspan = H + glen * gstep;
          var ghead = ((rnd(i) * gspan * 2 - p * H * 9 - t * 120 * (0.5 + rnd(i + 2))) % gspan + gspan) % gspan - glen * gstep * 0.5;
          var gx = Math.round(rnd(i + 1) * W / gcw) * gcw, gbase = 0.14 + 0.12 * rnd(i + 6);
          for (var j = 0; j < glen; j++) {
            var gy = ghead + j * gstep;
            if (gy < -gstep || gy > H) continue;
            var ga = fly * (1 - fallK) * gbase * (1 - 0.3 * j / glen);
            var gch = gglyphs.charAt(Math.floor(rnd(i * 31 + j * 7 + Math.floor(t * 5)) * gglyphs.length));
            ctx.fillStyle = 'rgba(150,150,156,' + ga + ')';
            ctx.fillText(gch, gx, gy);
          }
        }
      }
      ctx.restore();
    }

    if (tun) {
      // колодец не проявляется из темноты: он виден издалека и плавно набирает яркость, пока камера подлетает
      Tunnel.backBlur(ctx, tun, ease(range(gk, 0, 0.55)), calm ? 0 : Tunnel.blur(tun) * Math.pow(clamp(pvel / 0.1), 0.6));
      Tunnel.front(ctx, tun);
    }

    // в финале тоннеля человек гаснет вместе со светом под ногами (tun.glow: 1 → 0)
    var alpha = Math.max(clamp(scatter), range(p, 0.015, 0.05)) * (tun ? tun.glow : 1);
    var box = null;
    if (alpha > 0.01) {
      // на главном экране виден по пояс (низ обрезан краем), анфас; со скроллом опускается в центр и уменьшается
      var heroK = 1 - ease(range(p, 0.03, 0.14));
      var h = lerp(baseH * lerp(1, 0.82, fly), H * 0.92, heroK);
      var texted = range(p, 0.24, 0.34) * (1 - range(p, 0.46, 0.54)); // пока вокруг текст, качается спокойнее
      f3.k = ease(range(p, 0.03, 0.14));   // доля 3D-человека (0 — заглушка на главном экране)
      var o = {
        x: W / 2 + Math.sin(p * 17) * W * 0.02 * fly,   // покачивание от скролла, не от времени (без скролла всё стоит)
        y: lerp(H * 0.5 + Math.sin(p * 25) * H * 0.018 * fly + Math.sin(Math.PI * br) * H * 0.07, H * 0.65, heroK),
        fade: heroK,
        h: h,
        rot: fly * Math.sin(p * 14) * lerp(0.32, 0.12, texted),
        wave: fly * lerp(1, 0.45, texted),
        alpha: alpha,
        glitch: Math.max(Math.abs(scatterV) * 0.35, br > 0 && br < 1 ? 0.8 : 0),
        // в тоннель человек влетает символами и собирается обратно у пола
        ascii: ease(range(p, 0.55, 0.66)) * (1 - (tun ? ease(range(tun.u, 0.24, 0.36)) : 0))
      };
      if (tun) {
        // плавно переходим от положения на экране к положению в 3D
        var g = Tunnel.figure(tun), k = ease(range(tun.u, 0, 0.14));
        o.x = lerp(o.x, g.x, k); o.y = lerp(o.y, g.y, k); o.h = lerp(o.h, g.h, k);
        // 3D-человек не крутится кругами: плавное покачивание, к касанию пола (u ≈ 0.275) строго 0, иначе при приземлении повёрнут весь кадр
        if (f3.k > 0.5) g.rot = 0.45 * Math.sin(tun.u * 9) * (1 - ease(range(tun.u, 0.235, 0.272)));
        o.rot = lerp(o.rot, g.rot, k); o.wave = lerp(o.wave, g.wave, k);
      }
      // 3D-человек: клип и его фаза берутся только от скролла (стоп = поза стоит, назад = анимация назад)
      o.ascii *= 1 - f3.k; o.glitch *= 1 - f3.k;
      f3.fall = p * 14;
      f3.stage = 0; f3.blend = 0; f3.near = 0; f3.view = 0; f3.cy = 330; f3.cz = -760;
      if (tun) {
        var tu = tun.u;
        f3.view = ease(range(tu, 0.27, 0.4));
        f3.near = range(tu, 0.04, 0.272);   // насколько близко пол (для тени падающего человека): 0 далеко, 1 касание
        f3.cy = tun.cam.y; f3.cz = tun.cam.z;
        if (tu >= 0.4) { f3.stage = 2; f3.panic = range(tu, 0.4, 0.92) * 1.6; }
        else if (tu > 0.27) {
          var F3 = window.Figure3D;
          if (F3 && F3.hasLand) { f3.stage = 1; f3.land = range(tu, 0.27, 0.4); }
          else f3.blend = f3.view;
        }
      }
      box = drawFigure(o, t);
      if (o.ascii > 0.01) drawAscii(box, alpha * o.ascii, COL.lime);
    }

    if (camY * 1.25 < H) {
      drawLetters(t);
      ctx.drawImage(hero, 0, -camY * 1.25, W, H);
    }
    if (box) drawSkills(box, p);

    // подпись и стрелка плавно гаснут вместе со скроллом, к началу разлёта букв их уже нет
    var hintK = 1 - ease(range(p, 0, 0.02));
    hint.style.opacity = hintK;
    hint.style.visibility = hintK > 0.001 ? 'visible' : 'hidden';
    // сетка гаснет за первые ~2% скролла и после этого полностью скрыта (не рисуется и не анимируется)
    var gridK = 1 - ease(range(p, 0, 0.035));
    heroGrid.style.opacity = gridK;
    heroGrid.style.visibility = gridK > 0.001 ? 'visible' : 'hidden';
  }

  function move(e) {
    var r = cv.getBoundingClientRect();
    pointer.x = e.clientX - r.left;
    pointer.y = e.clientY - r.top;
    pointer.inside = e.pointerType !== 'touch';
  }
  cv.addEventListener('pointermove', move);
  cv.addEventListener('pointerleave', function () { pointer.inside = false; });
  cv.addEventListener('click', function (e) { if (e.pointerType === 'touch') tapped = !tapped; });
  window.addEventListener('scroll', function () { if (window.scrollY > 20) tapped = false; }, { passive: true });

  // Ссылки меню ведут в нужную точку сцены
  document.querySelectorAll('[data-story]').forEach(function (a) {
    a.addEventListener('click', function (e) {
      e.preventDefault();
      var top = story.offsetTop + (story.offsetHeight - H) * +a.dataset.story;
      if (window.ArscnyScroll) ArscnyScroll.to(top);
      else window.scrollTo({ top: top, behavior: calm ? 'auto' : 'smooth' });
    });
  });

  window.addEventListener('resize', resize);
  resize();
  if (document.fonts) {
    document.fonts.load('800 100px "Unbounded"').then(layout);
    document.fonts.load('11px "Departure Mono"');
  }
  requestAnimationFrame(frame);
})();
