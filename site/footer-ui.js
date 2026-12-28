/* Футер: интерфейс поверх рук.
   1. Шапка прячется, как только футер начал заезжать на экран: лого теперь внутри футера, отдельной шапки в нём нет.
   2. Перебор букв для ссылок .scramble (в футере сейчас нет: почта убрана).
   2б. Значки соцсетей: слой заливки снизу вверх.
   3. Список разделов: [data-goto] ведёт к блоку страницы, [data-story] ведёт stage.js. */
(function () {
  'use strict';
  var calm = matchMedia('(prefers-reduced-motion: reduce)').matches;
  var foot = document.getElementById('contact');
  var head = document.querySelector('.site-head');
  if (!foot) return;

  // 1. шапка
  var away = false, queued = false;
  function check() {
    queued = false;
    var gone = foot.getBoundingClientRect().top < window.innerHeight * 0.75;
    if (gone !== away) { away = gone; head.classList.toggle('is-away', gone); }
  }
  function onScroll() { if (!queued) { queued = true; requestAnimationFrame(check); } }
  if (head) {
    window.addEventListener('scroll', onScroll, { passive: true });
    window.addEventListener('resize', onScroll);
    check();
  }

  // 2. перебор букв: слева направо, шаг 30 мс, ~60 мс на букву
  var ABC = 'ABCDEFGHIKLMNORSTUVXYZ0123456789#/_';
  foot.querySelectorAll('.scramble').forEach(function (el) {
    var text = el.dataset.text || el.textContent, timer = 0;
    function run() {
      if (calm) return;
      var step = 0;
      clearInterval(timer);
      timer = setInterval(function () {
        var out = '';
        for (var i = 0; i < text.length; i++) out += (i < step || text[i] === '@' || text[i] === '.') ? text[i] : ABC[(Math.random() * ABC.length) | 0];
        el.textContent = out;
        if ((step += 0.5) > text.length) { clearInterval(timer); el.textContent = text; }
      }, 30);
    }
    el.addEventListener('pointerenter', function (e) { if (e.pointerType !== 'touch') run(); });
    el.addEventListener('focus', run);
  });

  // 2б. значки соцсетей: слой заливки снизу вверх = белый квадрат + чёрная копия знака, обрезка поднимается при наведении (footer.css)
  var NS = 'http://www.w3.org/2000/svg';
  foot.querySelectorAll('.foot-social svg').forEach(function (svg) {
    var rise = document.createElementNS(NS, 'g');
    rise.setAttribute('class', 'rise');
    var r = document.createElementNS(NS, 'rect');
    r.setAttribute('class', 'rise-fill');
    r.setAttribute('x', '.5'); r.setAttribute('y', '.5'); r.setAttribute('width', '31'); r.setAttribute('height', '31');
    rise.appendChild(r);
    svg.querySelectorAll('.g, .gl').forEach(function (n) { rise.appendChild(n.cloneNode(true)); });
    svg.appendChild(rise);
  });

  // 3. переходы
  function goTo(top) {
    if (window.ArscnyScroll) ArscnyScroll.to(top);
    else window.scrollTo({ top: top, behavior: calm ? 'auto' : 'smooth' });
  }
  foot.querySelectorAll('[data-goto]').forEach(function (a) {
    a.addEventListener('click', function (e) {
      e.preventDefault();
      var id = a.dataset.goto, el = id === 'top' ? null : document.getElementById(id);
      goTo(el ? el.getBoundingClientRect().top + window.scrollY : 0);
    });
  });

  // Появление ряда при подъезде футера: лого не трогаем, чтобы оно сменило шапку без мигания
  if (!calm && window.gsap && window.ScrollTrigger) {
    gsap.from('#contact .foot-line, #contact .foot-list li', {
      opacity: 0, y: 16, duration: 0.9, ease: 'power3.out', stagger: 0.06,
      scrollTrigger: { trigger: '#contact', start: 'top 55%', toggleActions: 'play none none reverse' }
    });
  }
})();
