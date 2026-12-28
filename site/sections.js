/* Выбор категорий (реф: список Carousels / Rings / Grids).
   Слева список: активная строка чёрная со стрелкой нашего рисунка, остальные бледнеют и размываются (blur)
   по мере удаления от активной, слева шкала из полосок: у активного пункта длинные и тёмные, дальше короче и бледнее.
   Шкала, стрелка, размытие и прозрачность идут от одного плавно бегущего значения focus, поэтому всё следует за пунктом вместе.
   Справа стена картинок без полей. Карточки одни и те же, при смене пункта перелетают в новую раскладку
   и продолжают двигаться; скролл добавляет движения.
   Названия черновые. Настоящие картинки: заполнить IMAGES путями. */
(function () {
  'use strict';
  var IMAGES = [];
  // Три раскладки (карусель, сетка, барабан) чередуются по кругу, соседние пункты не повторяются
  var CATS = [['Identity', 'carousel'], ['Motion', 'roll'], ['3D', 'grid'], ['Interfaces', 'roll'],
    ['Posters', 'carousel'], ['Characters', 'grid'], ['Video', 'roll']];
  var COLORS = ['#f52702', '#0f0f10', '#c8fa01', '#2440ff', '#b9b7bf', '#8a2be2', '#ff3d97', '#232326'];
  var COUNT = 24;

  var section = document.getElementById('cats');
  var list = document.getElementById('cats-list');
  var view = document.getElementById('cats-view');
  var rail = document.getElementById('cats-rail');
  var canvas = rail.firstChild, ctx = canvas.getContext('2d');
  var pin = section.querySelector('.cats-pin');
  var calm = matchMedia('(prefers-reduced-motion: reduce)').matches;
  var active = -1;

  section.style.height = (CATS.length * 45 + 100) + 'vh';

  // стрелка одна: штрих 0.1em как у букв Golos, наконечник под 45°, концы срезаны; едет по вертикали за активным пунктом, текст отъезжает от неё вправо
  var ARROW = '<svg class="cats-arrow" viewBox="0 0 92 64"><path d="M4 32H82M52 4L82 32L52 60"/></svg>';
  var arrowBox = document.createElement('div');
  arrowBox.className = 'cats-arrowbox';
  arrowBox.setAttribute('aria-hidden', 'true');
  arrowBox.innerHTML = ARROW;
  pin.appendChild(arrowBox);

  var BLUR = 1.6; // px размытия на каждый шаг от активного пункта

  var buttons = CATS.map(function (cat, i) {
    var li = document.createElement('li'), b = document.createElement('button');
    b.type = 'button';
    b.appendChild(document.createTextNode(cat[0]));
    b.addEventListener('click', function () {
      var span = section.offsetHeight - window.innerHeight;
      var to = section.offsetTop + span * (i + 0.5) / CATS.length;
      if (window.ArscnyScroll) ArscnyScroll.to(to);
      else window.scrollTo({ top: to, behavior: calm ? 'auto' : 'smooth' });
      select(i);
    });
    b.addEventListener('pointerenter', function (e) { if (e.pointerType !== 'touch') select(i); });
    li.appendChild(b);
    list.appendChild(li);
    return b;
  });

  var cards = [];
  for (var n = 0; n < COUNT; n++) {
    var el = document.createElement('div'), c = COLORS[n % COLORS.length], c2 = COLORS[(n + 3) % COLORS.length];
    el.className = 'cats-card';
    if (IMAGES[n]) el.style.backgroundImage = 'url("' + IMAGES[n] + '")';
    else el.style.background = n % 3 === 0 ? 'radial-gradient(circle at 50% 46%, ' + c2 + ' 0 24%, ' + c + ' 24.5%)'
      : n % 3 === 1 ? 'linear-gradient(160deg, ' + c + ' 0 58%, ' + c2 + ' 58.2%)' : c;
    view.appendChild(el);
    cards.push({ el: el, x: 0, y: 0, w: 0, h: 0, r: 0, o: 0, set: false });
  }

  function wrap(v, len) { return ((v % len) + len) % len; }

  // Куда должна встать карточка i в раскладке kind: центр, размер, поворот, прозрачность, слой
  var LAYOUTS = {
    grid: function (i, W, H, t) {
      var cols = 3, col = i % cols, row = Math.floor(i / cols), g = 6;
      var w = W * 0.46, hs = [1.25, 0.8, 1.05], h = w * hs[col], per = Math.ceil(COUNT / cols) * (h + g);
      var y = wrap(row * (h + g) + t * (col === 1 ? -46 : 30) + col * 90, per) - h;
      return { x: (col - 1) * (w + g) + W / 2 + W * 0.12, y: y, w: w, h: h, r: 0, o: 1, z: 1 };
    },
    carousel: function (i, W, H, t) {
      var w = W * 0.52, step = w * 1.06, per = COUNT * step;
      var x = wrap(i * step - t * 90 + per / 2, per) - per / 2;
      var near = Math.max(0, 1 - Math.abs(x) / W);
      return { x: W / 2 + x, y: H / 2, w: w, h: w * (1.05 + near * 0.35), r: 0, o: 1, z: Math.round(near * 10) };
    },
    roll: function (i, W, H, t) {
      var a = wrap(i / COUNT * 6.2832 * 2 + t * 0.3, 6.2832 * 2), turn = Math.floor((a + 3.1416) / 6.2832) % 2; // колонка меняется, пока карточка сзади
      var front = Math.cos(a), w = W * 0.4;
      return { x: W * (turn ? 0.73 : 0.29), y: H / 2 + Math.sin(a) * H * 0.42, w: w * (0.75 + front * 0.25),
        h: H * 0.2 * Math.max(0.06, Math.abs(front)), r: 0, o: front > -0.15 ? 1 : 0, z: Math.round(front * 10) + 10 };
    }
  };

  var clock = 0, extra = 0, lastScroll = window.scrollY, last = 0;

  function frame(now) {
    requestAnimationFrame(frame);
    var dt = Math.min(0.05, (now - last) / 1000 || 0.016);
    last = now;
    var y = window.scrollY, moved = y - lastScroll;
    lastScroll = y;
    var r = section.getBoundingClientRect();
    if (r.bottom < 0 || r.top > window.innerHeight) return;
    if (!calm && Math.abs(active - focus) > 0.001) {
      focus += (active - focus) * (1 - Math.exp(-dt * 8));
      if (Math.abs(active - focus) < 0.001) focus = active;
      applyFocus();
    }
    // скролл разгоняет движение и плавно отпускает
    extra += moved * 0.004;
    var push = extra * Math.min(1, dt * 5);
    extra -= push;
    clock += (calm ? 0 : dt) + push;

    var W = view.clientWidth, H = view.clientHeight, place = LAYOUTS[CATS[active][1]];
    var k = 1 - Math.pow(0.002, dt); // мягкий перелёт между раскладками
    cards.forEach(function (card, i) {
      var t = place(i, W, H, clock);
      // карточка, переехавшая с одного края на другой, не летит через весь экран
      var jump = !card.set || Math.abs(t.y - card.y) > H * 1.1 || Math.abs(t.x - card.x) > W * 1.2;
      var a = jump ? 1 : k;
      card.x += (t.x - card.x) * a;
      card.y += (t.y - card.y) * a;
      card.w += (t.w - card.w) * a;
      card.h += (t.h - card.h) * a;
      card.r += Math.atan2(Math.sin(t.r - card.r), Math.cos(t.r - card.r)) * a;
      card.o += (t.o - card.o) * a;
      card.set = true;
      var s = card.el.style;
      s.width = card.w + 'px';
      s.height = card.h + 'px';
      s.opacity = card.o;
      s.zIndex = t.z;
      s.transform = 'translate(' + (card.x - card.w / 2) + 'px,' + (card.y - card.h / 2) + 'px) rotate(' + card.r + 'rad)';
    });
  }

  function select(i) {
    if (i === active) return;
    active = i;
    buttons.forEach(function (b, n) { b.setAttribute('aria-current', n === i); });
    if (calm) { focus = i; applyFocus(); }
  }

  // ---- шкала и всё, что следует за активным пунктом ----
  var textLeft = 0, fontPx = 16, focus = 0, centers = [], itemH = 80, railW = 28, railH = 0, dpr = 1, inkColor = '#000';

  function measure() {
    var ul = list, textX = ul.offsetLeft + parseFloat(getComputedStyle(ul).paddingLeft);
    var fs = parseFloat(getComputedStyle(buttons[0]).fontSize);
    var gap = Math.min(fs * 0.32, textX * 0.4);
    railW = Math.max(12, Math.min(fs * 0.3, textX - gap - 4));
    textLeft = textX; fontPx = fs;
    centers = buttons.map(function (b) { var li = b.parentNode; return li.offsetTop + li.offsetHeight / 2; });
    itemH = buttons[0].parentNode.offsetHeight;
    railH = ul.offsetHeight;
    dpr = Math.min(2, window.devicePixelRatio || 1);
    rail.style.left = (textX - gap - railW) + 'px';
    rail.style.top = ul.offsetTop + 'px';
    canvas.style.cssText = 'position:absolute;left:0;top:0;width:' + railW + 'px;height:' + railH + 'px';
    canvas.width = Math.round(railW * dpr);
    canvas.height = Math.round(railH * dpr);
    inkColor = getComputedStyle(section).color;
    arrowBox.style.fontSize = fs + 'px';
    arrowBox.style.top = ul.offsetTop + 'px';
    arrowBox.style.left = textX + 'px';
  }

  function focusY() {
    var i = Math.max(0, Math.min(centers.length - 1, Math.floor(focus))), f = Math.min(1, focus - i);
    var a = centers[i], b = centers[Math.min(centers.length - 1, i + 1)];
    return a + (b - a) * f;
  }

  // полоски как в рефе: у активного пункта длинные и плотные, к краям короче и бледнее (эффект лупы)
  function drawRail() {
    var fy = focusY(), pitch = itemH / 9, sigma = itemH * 1.1;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, railW, railH);
    ctx.fillStyle = inkColor;
    for (var y = pitch * 0.5; y < railH; y += pitch) {
      var d = (y - fy) / sigma, g = Math.exp(-d * d);
      var len = 4 + (railW - 4) * g;
      ctx.globalAlpha = 0.14 + 0.5 * g;
      ctx.fillRect(0, Math.round(y), len, 1);
    }
    ctx.globalAlpha = 1;
  }

  // всё, что зависит от focus: стрелка выезжает и прорисовывается, текст темнеет, размытие уходит
  function applyFocus() {
    buttons.forEach(function (b, n) {
      var d = Math.abs(n - focus), w = Math.max(0, 1 - d);
      w = w * w * (3 - 2 * w);
      b.style.setProperty('--w', w.toFixed(3));
      b.style.opacity = d < 1 ? 1 - 0.5 * d : Math.max(0.16, 0.6 - d * 0.1);
      b.style.filter = d < 0.02 ? 'none' : 'blur(' + (d * BLUR).toFixed(2) + 'px)';
    });
    arrowBox.style.transform = 'translateY(' + (focusY() - fontPx * 0.315) + 'px)';
    drawRail();
  }

  function onScroll() {
    var r = section.getBoundingClientRect();
    var p = Math.min(0.999, Math.max(0, -r.top / (r.height - window.innerHeight)));
    select(Math.floor(p * CATS.length));
  }
  window.addEventListener('scroll', onScroll, { passive: true });
  window.addEventListener('resize', function () { measure(); applyFocus(); });
  select(0);
  measure();
  applyFocus();
  if (document.fonts && document.fonts.ready) document.fonts.ready.then(function () { measure(); applyFocus(); });
  onScroll();
  requestAnimationFrame(frame);
})();
