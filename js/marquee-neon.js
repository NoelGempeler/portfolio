/* p5: cursor → neon color for marquee dividers + collab promo */

const MARQUEE_NEONS = [
  "#39ff14", // lime
  "#00ff9f", // spring
  "#00f0ff", // cyan
  "#00a2ff", // electric blue
  "#7a00ff", // violet
  "#ff00e5", // magenta
  "#ff073a", // neon red
  "#ff5e00", // orange
  "#ffe600", // yellow
];

window.__marqueeNeonP5 = new p5((p) => {
  let lastColor = MARQUEE_NEONS[0];

  p.setup = () => {
    p.noCanvas();
    p.colorMode(p.RGB, 255);
    applyNeon(lastColor);
  };

  p.draw = () => {
    const w = Math.max(1, p.windowWidth);
    const h = Math.max(1, p.windowHeight);
    const mx = Number.isFinite(p.mouseX) ? p.mouseX : w * 0.5;
    const my = Number.isFinite(p.mouseY) ? p.mouseY : h * 0.5;

    // Cursor sweeps the neon strip; Y adds a little phase so vertical move also shuffles
    const t =
      (((mx / w) * 0.85 + (my / h) * 0.15) % 1 + 1) % 1;
    const scaled = t * MARQUEE_NEONS.length;
    const i0 = Math.floor(scaled) % MARQUEE_NEONS.length;
    const i1 = (i0 + 1) % MARQUEE_NEONS.length;
    const f = scaled - Math.floor(scaled);

    const c0 = p.color(MARQUEE_NEONS[i0]);
    const c1 = p.color(MARQUEE_NEONS[i1]);
    const mixed = p.lerpColor(c0, c1, f);
    const hex = rgbToHex(p.red(mixed), p.green(mixed), p.blue(mixed));

    if (hex !== lastColor) {
      lastColor = hex;
      applyNeon(hex);
    }
  };

  function applyNeon(hex) {
    document.documentElement.style.setProperty("--marquee-neon", hex);
  }

  function rgbToHex(r, g, b) {
    const to = (n) =>
      Math.max(0, Math.min(255, Math.round(n)))
        .toString(16)
        .padStart(2, "0");
    return `#${to(r)}${to(g)}${to(b)}`;
  }
});
