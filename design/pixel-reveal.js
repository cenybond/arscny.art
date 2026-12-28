// Появление текста из квадратиков: крупные вспышки, затем всё более мелкая мозаика, затем сам текст.
// pixelReveal(el) запускает эффект, повторный вызов начинает заново.
// pixelReveal(el, n) замораживает шаг n (для проверки).
(() => {
  // [старт, мс; сторона квадрата в долях кегля; сколько квадратов показать: штуки (>1) или доля]
  const STEPS = [
    [0, 0.7, 3],
    [140, 0.7, 5],
    [300, 0.34, 1],
    [430, 0.19, 0.9],
    [540, 0.085, 1]
  ];
  const END = 660;

  document.head.insertAdjacentHTML('beforeend',
    '<style>.px-hide, .px-hide * { color: transparent !important; }</style>');

  // Рисует текст элемента на canvas буква в букву там, где он стоит на странице.
  function paint(el, pad, dpr) {
    const box = el.getBoundingClientRect();
    const canvas = document.createElement('canvas');
    canvas.width = Math.ceil((box.width + pad * 2) * dpr);
    canvas.height = Math.ceil((box.height + pad * 2) * dpr);
    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    ctx.scale(dpr, dpr);
    const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
    const range = document.createRange();
    for (let node; (node = walker.nextNode());) {
      const style = getComputedStyle(node.parentElement);
      ctx.font = `${style.fontWeight} ${style.fontSize} ${style.fontFamily}`;
      ctx.fillStyle = style.color;
      const spacing = parseFloat(style.letterSpacing) || 0;
      for (let i = 0; i < node.length; i++) {
        range.setStart(node, i);
        range.setEnd(node, i + 1);
        const r = range.getBoundingClientRect();
        const char = style.textTransform === 'uppercase' ? node.data[i].toUpperCase() : node.data[i];
        if (!char.trim() || !r.width) continue;
        const m = ctx.measureText(char);
        ctx.save();
        ctx.translate(r.left - box.left + pad, r.top - box.top + pad + m.fontBoundingBoxAscent);
        ctx.scale((r.width - spacing) / m.width, 1); // учитывает узкое начертание
        ctx.fillText(char, 0, 0);
        ctx.restore();
      }
    }
    return canvas;
  }

  // Квадраты сетки, в которых достаточно буквы, с её цветом.
  function mosaic({ data, width, height }, size) {
    const cells = [];
    for (let y = 0; y < height; y += size) {
      for (let x = 0; x < width; x += size) {
        let sum = 0, count = 0, best = 0, at = 0;
        for (let j = y; j < Math.min(y + size, height); j += 2) {
          for (let i = x; i < Math.min(x + size, width); i += 2) {
            const k = (j * width + i) * 4;
            sum += data[k + 3];
            count++;
            if (data[k + 3] > best) { best = data[k + 3]; at = k; }
          }
        }
        if (sum / (count * 255) > 0.3) cells.push([x, y, `rgb(${data[at]} ${data[at + 1]} ${data[at + 2]})`]);
      }
    }
    return cells;
  }

  window.pixelReveal = (el, hold) => {
    el.stopReveal?.();
    el.classList.remove('px-hide');
    if (matchMedia('(prefers-reduced-motion: reduce)').matches) return;

    const fontSize = parseFloat(getComputedStyle(el).fontSize);
    const pad = fontSize * 0.3;
    const dpr = devicePixelRatio || 1;
    const source = paint(el, pad, dpr);
    const pixels = source.getContext('2d').getImageData(0, 0, source.width, source.height);

    const canvas = document.createElement('canvas');
    canvas.width = source.width;
    canvas.height = source.height;
    canvas.setAttribute('aria-hidden', 'true');
    canvas.style.cssText = `position:absolute;left:${-pad}px;top:${-pad}px;width:${source.width / dpr}px;height:${source.height / dpr}px;pointer-events:none`;
    el.style.position = 'relative';
    el.classList.add('px-hide');
    el.append(canvas);
    const ctx = canvas.getContext('2d');

    const draw = step => {
      const [, part, keep] = STEPS[step];
      const size = Math.max(2, Math.round(fontSize * part * dpr));
      let cells = mosaic(pixels, size);
      if (keep > 1) cells = cells.sort(() => Math.random() - 0.5).slice(0, keep);
      else if (keep < 1) cells = cells.filter(() => Math.random() < keep);
      ctx.clearRect(0, 0, canvas.width, canvas.height);
      for (const [x, y, color] of cells) {
        ctx.fillStyle = color;
        ctx.fillRect(x, y, size, size);
      }
    };

    const timers = [];
    el.stopReveal = () => {
      timers.forEach(clearTimeout);
      canvas.remove();
      el.classList.remove('px-hide');
      el.stopReveal = null;
    };
    if (hold !== undefined) return draw(hold);
    STEPS.forEach(([at], step) => timers.push(setTimeout(draw, at, step)));
    timers.push(setTimeout(el.stopReveal, END));
  };
})();
