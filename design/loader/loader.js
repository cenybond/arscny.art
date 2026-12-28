/* arscny.art — загрузочный экран.
   Одна линия заполняется по мере загрузки, в конце разделяется на три отрезка,
   каждый поворачивается под наклон знака, вытягивается в штрих и набирает толщину
   до своей фигуры логотипа,
   и камера пролетает сквозь готовый знак в сайт.

   const loader = ArscnyLoader.create({ onReveal() {}, onDone() {} });
   loader.start();
   loader.setProgress(0.4);          // только при track: 'manual'
   loader.addTask(fetch('/model'));  // при track: 'auto' дождётся и этого
   loader.finished.then(...);        // то же, что onDone
*/
(function (global) {
  'use strict';

  var NS = 'http://www.w3.org/2000/svg';
  var VB = { x: 161, y: 411, w: 940, h: 439 };
  var LOGO = [
    'M389 411 683 850H380.5a219.5 219.5 0 0 1 0-439Z',
    'M492 411H702L996 850H786Z',
    'M805 411H1101L953 632Z'
  ];
  var CY = VB.y + VB.h / 2;          // 630.5, вертикальный центр знака
  var DASH_W = 180, DASH_GAP = 90;   // черты в единицах логотипа
  var ARC_N = 48;                    // точек на дуге полукруга

  // Тайминги в миллисекундах при скорости 1 (по умолчанию скорость 0.75, всё идёт в 1/0.75 раза дольше).
  var T = {
    lineIn: 600,                                  // линия загрузки прорисовывается
    minLoad: 1600, maxLoad: 8000,                 // загрузка не короче и не дольше
    counterOut: [0, 500], tracksOut: [0, 200],    // счётчик уходит вниз
    split: [0, 320],                              // линия разделяется на три отрезка
    morph: [250, 1100], morphStagger: 0,          // отрезки -> штрихи по диагонали -> фигуры
    fly: [1450, 420],                             // пролёт камеры сквозь знак
    veil: [1720, 280],                            // белый знак вблизи растворяется в сайт
    end: 2000,
    reducedMin: 300, fadeOut: 320
  };

  // ---------- кривые ----------
  function bezier(x1, y1, x2, y2) {
    var cx = 3 * x1, bx = 3 * (x2 - x1) - cx, ax = 1 - cx - bx;
    var cy = 3 * y1, by = 3 * (y2 - y1) - cy, ay = 1 - cy - by;
    function sx(t) { return ((ax * t + bx) * t + cx) * t; }
    function sy(t) { return ((ay * t + by) * t + cy) * t; }
    function dx(t) { return (3 * ax * t + 2 * bx) * t + cx; }
    return function (x) {
      if (x <= 0) return 0;
      if (x >= 1) return 1;
      var t = x, i, e, d;
      for (i = 0; i < 8; i++) {
        e = sx(t) - x;
        if (Math.abs(e) < 1e-6) return sy(t);
        d = dx(t);
        if (Math.abs(d) < 1e-6) break;
        t -= e / d;
      }
      var lo = 0, hi = 1; t = x;
      for (i = 0; i < 30; i++) {
        e = sx(t);
        if (Math.abs(e - x) < 1e-6) break;
        if (e < x) lo = t; else hi = t;
        t = (lo + hi) / 2;
      }
      return sy(t);
    };
  }
  var easeInOut = bezier(0.76, 0, 0.24, 1);   // --ease-inout
  var easeOut = bezier(0.16, 1, 0.3, 1);      // --ease-out
  var easeSoft = bezier(0.65, 0, 0.35, 1);

  var easeFly = bezier(0.5, 0, 0.75, 0.5);    // пролёт: разгон без торможения

  function clamp(v, a, b) { return v < a ? a : v > b ? b : v; }
  function prog(t, start, dur) { return clamp((t - start) / dur, 0, 1); }
  function lerp(a, b, k) { return a + (b - a) * k; }
  function r2(v) { return Math.round(v * 100) / 100; }

  // ---------- геометрия ----------
  var LINE_W = 3 * DASH_W + 2 * DASH_GAP;        // единая линия загрузки
  var LINE_X0 = VB.x + (VB.w - LINE_W) / 2;
  function dashRect(i, h) {
    var x0 = LINE_X0 + i * (DASH_W + DASH_GAP);
    return { x0: x0, x1: x0 + DASH_W, y0: CY - h / 2, y1: CY + h / 2 };
  }
  // Отрезок i при разделении линии: k = 0 — три стыкующихся трети единой линии
  // (с нахлёстом 0.5, чтобы не было шва), k = 1 — разошедшиеся черты.
  function splitRect(i, h, k) {
    var third = LINE_W / 3, d = dashRect(i, h);
    var c0 = LINE_X0 + i * third - (i > 0 ? 0.5 : 0);
    var c1 = LINE_X0 + (i + 1) * third + (i < 2 ? 0.5 : 0);
    return { x0: lerp(c0, d.x0, k), x1: lerp(c1, d.x1, k), y0: d.y0, y1: d.y1 };
  }
  // Пролёт идёт в центр средней полосы: она первой закрывает весь экран.
  var FOCUS = [744, CY];
  var STRIPE_LEN = Math.hypot(294, 439);
  var STRIPE_HALF = 210 * 439 / STRIPE_LEN / 2;  // половина толщины полосы поперёк наклона
  function rectPath(x0, y0, x1, y1) {
    if (x1 - x0 < 0.01) return 'M0 0Z';
    return 'M' + r2(x0) + ' ' + r2(y0) + 'H' + r2(x1) + 'V' + r2(y1) + 'H' + r2(x0) + 'Z';
  }

  // Морф в два шага, все три черты синхронно:
  //  a) черта поворачивается под наклон логотипа и вытягивается в штрих вдоль своей диагонали;
  //  b) штрих набирает толщину и становится фигурой (углы штриха идут в углы фигуры),
  //     у полудиска дуга в это же время выгибается из левой стороны штриха.
  // Ни на одном шаге фигура не сплющивается по высоте.
  var SPINE = [                       // диагональ, вдоль которой вытягивается черта
    [[389, 411], [683, 850]],         // срез полудиска
    [[597, 411], [891, 850]],         // ось наклонной полосы
    [[805, 411], [953, 632]]          // левая сторона треугольника
  ];
  var FINAL = [                       // углы фигур: верх-лево, верх-право, низ-право, низ-лево
    [[380.5, 411], [389, 411], [683, 850], [380.5, 850]],
    [[492, 411], [702, 411], [996, 850], [786, 850]],
    [[805, 411], [1101, 411], [953, 632], [953, 632]]
  ];
  var ARC_C = [380.5, CY], ARC_R = 219.5;
  function arcPt(th) { return [ARC_C[0] + ARC_R * Math.cos(th), ARC_C[1] + ARC_R * Math.sin(th)]; }
  function mix(p, q, k) { return [lerp(p[0], q[0], k), lerp(p[1], q[1], k)]; }

  // Штрих: прямоугольник толщиной h, который поворачивается и вытягивается.
  // При a = 0 это ровно черта, при a = 1 он лежит на диагонали SPINE[i].
  function strokeQuad(i, d, a) {
    var s = SPINE[i], h = d.y1 - d.y0;
    var cx = lerp((d.x0 + d.x1) / 2, (s[0][0] + s[1][0]) / 2, a);
    var cy = lerp((d.y0 + d.y1) / 2, (s[0][1] + s[1][1]) / 2, a);
    var ang = Math.atan2(s[1][1] - s[0][1], s[1][0] - s[0][0]) * a;
    var L = lerp(d.x1 - d.x0, Math.hypot(s[1][0] - s[0][0], s[1][1] - s[0][1]), a);
    var dx = Math.cos(ang), dy = Math.sin(ang), nx = -dy * h / 2, ny = dx * h / 2;
    var sx = cx - dx * L / 2, sy = cy - dy * L / 2, ex = cx + dx * L / 2, ey = cy + dy * L / 2;
    return [[sx + nx, sy + ny], [sx - nx, sy - ny], [ex - nx, ey - ny], [ex + nx, ey + ny]];
  }

  function morphPath(i, d, a, b, c) {
    if (a >= 1 && b >= 1 && c >= 1) return LOGO[i];
    var st = strokeQuad(i, d, a), q = [], pts, j;
    for (j = 0; j < 4; j++) q.push(mix(st[j], FINAL[i][j], b));
    pts = q.slice();
    if (i === 0) {
      // дуга выгибается из левой стороны штриха одновременно с утолщением
      for (j = 1; j < ARC_N; j++) {
        var th = Math.PI / 2 + Math.PI * j / ARC_N;
        pts.push(mix(mix(q[3], q[0], j / ARC_N), arcPt(th), c));
      }
    }
    var s = '';
    for (j = 0; j < pts.length; j++) s += (j ? 'L' : 'M') + r2(pts[j][0]) + ' ' + r2(pts[j][1]);
    return s + 'Z';
  }

  function el(tag, cls, parent, ns) {
    var n = ns ? document.createElementNS(NS, tag) : document.createElement(tag);
    if (cls) n.setAttribute('class', cls);
    if (parent) parent.appendChild(n);
    return n;
  }

  // ---------- загрузчик ----------
  function Loader(opts) {
    var o = {
      track: 'auto',           // 'auto': шрифты, картинки, load; 'manual': setProgress
      minDuration: T.minLoad,
      maxDuration: T.maxLoad,
      speed: 0.75,             // темп всей анимации; 1 — быстрее, 0.25 — для разбора кадров
      reducedMotion: null,     // null — по настройке системы
      onReveal: null,          // начался пролёт: пора запускать анимации страницы
      onDone: null
    };
    for (var k in opts) if (Object.prototype.hasOwnProperty.call(opts, k)) o[k] = opts[k];
    this.o = o;
    this.speed = o.speed;
    this.phase = 'idle';
    this.paused = false;
    this.total = 0;
    this.loaded = 0;
    this.manual = 0;
    var self = this;
    this.finished = new Promise(function (res) { self._resolve = res; });
    this._tick = this._tick.bind(this);
    this._onResize = function () { self.geo = null; if (self.phase !== 'idle') self._render(); };
  }

  Loader.prototype.start = function () {
    if (this.phase !== 'idle') return this;
    var o = this.o;
    this.reduced = o.reducedMotion == null
      ? !!(global.matchMedia && global.matchMedia('(prefers-reduced-motion: reduce)').matches)
      : !!o.reducedMotion;
    this._mount();
    document.documentElement.classList.add('ldr-lock');
    document.documentElement.classList.remove('ldr-pending', 'ldr-revealed');
    if (o.track === 'auto') this._trackAuto();
    global.addEventListener('resize', this._onResize);
    this.phase = 'load';
    this.tLoad = 0;
    this.tOut = 0;
    this.p = 0;
    this.last = null;
    this._render();
    this.raf = requestAnimationFrame(this._tick);
    return this;
  };

  Loader.prototype._mount = function () {
    var root = el('div', 'ldr' + (this.reduced ? ' ldr--static' : ''));
    root.setAttribute('role', 'progressbar');
    root.setAttribute('aria-label', 'Загрузка сайта');
    root.setAttribute('aria-valuemin', '0');
    root.setAttribute('aria-valuemax', '100');
    root.setAttribute('aria-valuenow', '0');
    var curtain = el('div', 'ldr__curtain', root);
    var wrap = el('div', 'ldr__count-wrap', curtain);
    wrap.setAttribute('aria-hidden', 'true');
    this.countEl = el('span', 'ldr__count', wrap);
    this.countEl.textContent = '000';

    var svg = el('svg', 'ldr__mark', root, true);
    svg.setAttribute('viewBox', VB.x + ' ' + VB.y + ' ' + VB.w + ' ' + VB.h);
    svg.setAttribute('aria-hidden', 'true');
    this.tracks = []; this.fills = [];
    for (var i = 0; i < 3; i++) {
      var t = el('path', 'ldr__track', svg, true);
      t.setAttribute('d', 'M0 0Z');
      this.tracks.push(t);
    }
    for (i = 0; i < 3; i++) {
      var f = el('path', 'ldr__fill', svg, true);
      f.setAttribute('d', this.reduced ? LOGO[i] : 'M0 0Z');
      this.fills.push(f);
    }
    // Слой пролёта: чёрный лист с вырезами в форме знака и белые фигуры поверх вырезов.
    var portal = el('svg', 'ldr__portal', root, true);
    portal.setAttribute('aria-hidden', 'true');
    portal.style.display = 'none';
    this.zoomEl = el('g', '', portal, true);
    this.holeEl = el('path', 'ldr__hole', this.zoomEl, true);
    this.holeEl.setAttribute('fill-rule', 'evenodd');
    this.veilEl = el('g', 'ldr__veil', this.zoomEl, true);
    for (i = 0; i < 3; i++) el('path', '', this.veilEl, true).setAttribute('d', LOGO[i]);
    this.portal = portal;

    this.root = root; this.curtain = curtain; this.mark = svg; this.countWrap = wrap;
    document.body.appendChild(root);
    this.geo = null;
  };

  Loader.prototype._trackAuto = function () {
    var self = this;
    if (document.fonts && document.fonts.ready) this.addTask(document.fonts.ready);
    Array.prototype.forEach.call(document.images, function (img) {
      if (img.complete) return;
      self.addTask(new Promise(function (res) {
        img.addEventListener('load', res, { once: true });
        img.addEventListener('error', res, { once: true });
      }));
    });
    if (document.readyState !== 'complete') {
      this.addTask(new Promise(function (res) { global.addEventListener('load', res, { once: true }); }));
    }
  };

  /** Добавить своё ожидание (промис) в автоматический прогресс. */
  Loader.prototype.addTask = function (promise) {
    var self = this;
    this.total++;
    function done() { self.loaded++; }
    Promise.resolve(promise).then(done, done);
    return promise;
  };

  /** Прогресс 0..1 при track: 'manual'. */
  Loader.prototype.setProgress = function (v) {
    this.manual = clamp(+v || 0, 0, 1);
    return this;
  };

  Loader.prototype._real = function () {
    if (this.o.track === 'manual') return this.manual;
    return this.total ? this.loaded / this.total : 1;
  };

  Loader.prototype.pause = function () { this.paused = true; return this; };
  Loader.prototype.resume = function () { this.paused = false; this.last = null; return this; };

  /** Стоп-кадр для просмотра: phase 'load' (t, progress) или 'outro' (t в мс). */
  Loader.prototype.seek = function (phase, t, progress) {
    if (this.phase === 'idle' || this.phase === 'gone' || this.phase === 'leaving') return this;
    this.paused = true;
    if (phase === 'load') {
      this.phase = 'load';
      this.tLoad = Math.max(0, t || 0);
      this.p = progress == null ? this.p : clamp(progress, 0, 1);
      this._setRevealed(false);
    } else {
      this.phase = 'outro';
      this.p = 1;
      this.tOut = clamp(t || 0, 0, T.end);
      this._setRevealed(this.tOut >= T.fly[0]);
    }
    this._render();
    return this;
  };

  /** Пропустить: быстро убрать экран и показать страницу. */
  Loader.prototype.skip = function () {
    if (this.phase === 'idle' || this.phase === 'gone' || this.phase === 'leaving') return this;
    var self = this;
    this.phase = 'leaving';
    this.paused = false;
    this._setRevealed(true);
    this.root.classList.add('ldr--leaving');
    setTimeout(function () { self._finish(); }, T.fadeOut);
    return this;
  };

  Loader.prototype.destroy = function () {
    cancelAnimationFrame(this.raf);
    global.removeEventListener('resize', this._onResize);
    if (this.root && this.root.parentNode) this.root.parentNode.removeChild(this.root);
    document.documentElement.classList.remove('ldr-lock');
    this.phase = 'gone';
    return this;
  };

  Loader.prototype._finish = function () {
    if (this.phase === 'gone') return;
    this._setRevealed(true);
    this.destroy();
    if (this.o.onDone) this.o.onDone();
    this._resolve();
  };

  Loader.prototype._setRevealed = function (on) {
    var html = document.documentElement;
    if (on === html.classList.contains('ldr-revealed')) return;
    html.classList.toggle('ldr-revealed', on);
    if (on && this.o.onReveal) this.o.onReveal();
  };

  Loader.prototype._tick = function (now) {
    if (this.phase === 'gone') return;
    var dt = this.last == null ? 16.7 : Math.min(64, now - this.last);
    this.last = now;
    if (!this.paused) this._advance(dt * this.speed);
    if (this.phase !== 'gone') {
      this._render();
      this.raf = requestAnimationFrame(this._tick);
    }
  };

  Loader.prototype._advance = function (d) {
    var o = this.o;
    if (this.phase === 'load') {
      this.tLoad += d;
      var real = this._real();
      if (this.reduced) {
        if ((real >= 1 && this.tLoad >= T.reducedMin) || this.tLoad >= o.maxDuration) this.skip();
        return;
      }
      var cap = this.tLoad >= o.maxDuration ? 1 : clamp(this.tLoad / o.minDuration, 0, 1);
      var target = this.tLoad >= o.maxDuration ? 1 : Math.min(real, cap);
      this.p += (target - this.p) * (1 - Math.exp(-d / 140));
      if (target >= 1 && this.p > 0.998) this.p = 1;
      var introDone = this.tLoad >= T.lineIn;
      if (this.p >= 1 && introDone) { this.phase = 'outro'; this.tOut = 0; }
    } else if (this.phase === 'outro') {
      this.tOut += d;
      if (this.tOut >= T.fly[0]) this._setRevealed(true);
      if (this.tOut >= T.end) this._finish();
    }
  };

  Loader.prototype._measure = function () {
    var vw = document.documentElement.clientWidth || global.innerWidth;
    var vh = global.innerHeight;
    var W = clamp(vw * (vw < 720 ? 0.56 : 0.36), 180, 460);
    W = Math.min(W, vh * 0.42 * VB.w / VB.h);
    var H = W * VB.h / VB.w;
    this.mark.style.width = W + 'px';
    this.mark.style.height = H + 'px';
    var unit = W / VB.w;                         // px на единицу логотипа
    var g = { vw: vw, vh: vh, W: W, H: H, sx: (vw - W) / 2, sy: (vh - H) / 2, dashH: (W > 300 ? 4 : 3) / unit, unit: unit };
    // масштаб в конце пролёта: средняя полоса накрывает все углы экрана
    var reach = (vw / 2) * (439 / STRIPE_LEN) + (vh / 2) * (294 / STRIPE_LEN);
    g.unitEnd = 1.04 * Math.max(reach / STRIPE_HALF, (vh / 2) / (VB.h / 2));
    this.geo = g;
    return g;
  };

  Loader.prototype._render = function () {
    if (!this.root || this.phase === 'gone' || this.phase === 'leaving') return;
    var g = this.geo || this._measure();
    var i, d;

    var pct = Math.floor(this.p * 100 + 1e-6);
    if (pct !== this._pct) {
      this._pct = pct;
      this.countEl.textContent = ('00' + pct).slice(-3);
      this.root.setAttribute('aria-valuenow', String(pct));
    }

    if (this.reduced) {
      this.mark.style.transform = 'translate(' + g.sx + 'px,' + g.sy + 'px)';
      return;
    }

    if (this.phase === 'load') {
      var t = this.tLoad;
      // одна сплошная линия: дорожка прорисовывается, заполнение идёт слева направо
      var y0 = CY - g.dashH / 2, y1 = CY + g.dashH / 2;
      var drawn = easeOut(prog(t, 0, T.lineIn));
      var filled = Math.min(drawn, this.p);
      this.tracks[0].setAttribute('d', rectPath(LINE_X0, y0, LINE_X0 + LINE_W * drawn, y1));
      this.fills[0].setAttribute('d', rectPath(LINE_X0, y0, LINE_X0 + LINE_W * filled, y1));
      for (i = 0; i < 3; i++) {
        if (i) { this.tracks[i].setAttribute('d', 'M0 0Z'); this.fills[i].setAttribute('d', 'M0 0Z'); }
        this.tracks[i].style.opacity = '';
      }
      this.mark.style.transform = 'translate(' + r2(g.sx) + 'px,' + r2(g.sy) + 'px)';
      this.countWrap.style.opacity = String(easeOut(prog(t, 0, T.lineIn)));
      this.countEl.style.transform = '';
      this._fly(g, 0, 0);
      return;
    }

    // outro
    var u = this.tOut;
    var c = easeInOut(prog(u, T.counterOut[0], T.counterOut[1]));
    this.countEl.style.transform = 'translateY(' + r2(c * 105) + '%)';
    this.countWrap.style.opacity = '1';
    var tr = String(1 - prog(u, T.tracksOut[0], T.tracksOut[1]));
    var k = easeInOut(prog(u, T.split[0], T.split[1]));   // линия разделяется на три отрезка
    this.tracks[0].setAttribute('d', rectPath(LINE_X0, CY - g.dashH / 2, LINE_X0 + LINE_W, CY + g.dashH / 2));
    for (i = 0; i < 3; i++) {
      d = splitRect(i, g.dashH, k);
      var s = T.morph[0] + i * T.morphStagger, dur = T.morph[1];
      var a = easeInOut(prog(u, s, dur * 0.5));                                  // поворот и вытягивание
      var b = easeInOut(prog(u, s + dur * 0.42, dur * 0.58));                    // толщина и дуга
      var cc = i === 0 ? b : 1;
      this.tracks[i].style.opacity = tr;
      this.fills[i].setAttribute('d', morphPath(i, d, a, b, cc));
    }

    this.mark.style.transform = 'translate(' + r2(g.sx) + 'px,' + r2(g.sy) + 'px)';
    this._fly(g, prog(u, T.fly[0], T.fly[1]), easeSoft(prog(u, T.veil[0], T.veil[1])));
  };

  // f = 0..1: камера летит сквозь знак. Масштаб растёт по экспоненте,
  // чтобы приближение читалось как движение камеры, а не как раздувание картинки.
  Loader.prototype._fly = function (g, f, melt) {
    var on = f > 0;
    this.portal.style.display = on ? '' : 'none';
    this.curtain.style.visibility = this.mark.style.visibility = on ? 'hidden' : '';
    if (!on) return;
    var unit = g.unit * Math.pow(g.unitEnd / g.unit, easeFly(f));
    var k = (1 - g.unit / unit) / (1 - g.unit / g.unitEnd);      // наведение на цель
    var x = lerp(g.sx + (FOCUS[0] - VB.x) * g.unit, g.vw / 2, k);
    var y = lerp(g.sy + (FOCUS[1] - VB.y) * g.unit, g.vh / 2, k);
    this.zoomEl.setAttribute('transform', 'translate(' + r2(x) + ' ' + r2(y) + ') scale(' + unit.toFixed(5) + ') translate(' + -FOCUS[0] + ' ' + -FOCUS[1] + ')');
    var pad = 8;                                                 // запас за краями экрана
    this.holeEl.setAttribute('d', rectPath(
      FOCUS[0] - (x + pad) / unit, FOCUS[1] - (y + pad) / unit,
      FOCUS[0] + (g.vw - x + pad) / unit, FOCUS[1] + (g.vh - y + pad) / unit) + LOGO.join(''));
    this.veilEl.style.opacity = String(1 - melt);
  };

  global.ArscnyLoader = {
    create: function (opts) { return new Loader(opts || {}); },
    TIMING: T,
    LOGO: LOGO,
    VIEWBOX: VB
  };
})(window);
