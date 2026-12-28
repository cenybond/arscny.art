// Наведение на лого: три части по очереди слегка подпрыгивают.
addEventListener('pointerover', e => {
  const logo = e.target.closest('svg.logo, svg.site-logo');
  if (!logo || logo.contains(e.relatedTarget) || logo.hopping) return;
  if (matchMedia('(prefers-reduced-motion: reduce)').matches) return;
  logo.hopping = true;
  const hops = [...logo.querySelectorAll('path')].map((path, i) => path.animate(
    // сдвиг в единицах viewBox лого (высота 439)
    [{ transform: 'translateY(0)' }, { transform: 'translateY(-24px)' }, { transform: 'translateY(0)' }],
    { duration: 560, delay: i * 120, easing: 'ease-in-out' }
  ));
  hops.at(-1).finished.finally(() => { logo.hopping = false; });
});
