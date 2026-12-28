/* Плавный скролл (Lenis) и анимации интерфейса (GSAP + ScrollTrigger).
   Сцены считают прогресс по обычному window.scrollY, поэтому Lenis им не мешает.
   Если CDN недоступен или включено «уменьшить движение», сайт работает на обычном скролле. */
(function () {
  'use strict';
  var calm = matchMedia('(prefers-reduced-motion: reduce)').matches;
  var lenis = null;

  window.ArscnyScroll = {
    to: function (top) {
      if (lenis) lenis.scrollTo(top, { duration: 1.8, easing: function (t) { return 1 - Math.pow(1 - t, 4); } });
      else window.scrollTo({ top: top, behavior: calm ? 'auto' : 'smooth' });
    }
  };

  if (!calm && window.Lenis) {
    lenis = new Lenis({ lerp: 0.09, wheelMultiplier: 0.95, smoothWheel: true });
    if (window.gsap) {
      if (window.ScrollTrigger) { gsap.registerPlugin(ScrollTrigger); lenis.on('scroll', ScrollTrigger.update); }
      gsap.ticker.add(function (time) { lenis.raf(time * 1000); });
      gsap.ticker.lagSmoothing(0);
    } else {
      (function raf(t) { lenis.raf(t); requestAnimationFrame(raf); })(performance.now());
    }
  }

  // Появление интерфейса после загрузки: шапка, подсказка, метка сцены
  window.ArscnyIntro = function () {
    if (calm || !window.gsap) return;
    gsap.from('.site-head .site-logo, .site-nav a', { y: -18, opacity: 0, duration: 0.9, ease: 'power3.out', stagger: 0.08 });
    gsap.from('.hint', { opacity: 0, y: 8, duration: 0.8, ease: 'power2.out', delay: 0.5 });
  };

  // Появление ряда в футере лежит в footer-ui.js

})();
