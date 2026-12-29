/* Neon ink for marquees / welcome / cursor.
   One color write on ticker roots (children inherit) — never loop every
   deco node (that painted the whole animated marquee on each palette snap). */

const MARQUEE_NEONS = [
  "#39ff14",
  "#00ff9f",
  "#00f0ff",
  "#00a2ff",
  "#7a00ff",
  "#ff00e5",
  "#ff073a",
  "#ff5e00",
  "#ffe600",
];

let lastColor = "";
let pointerX = null;
let pointerY = null;
let rafPending = false;
let lastNeonMs = 0;
let neonRoots = null;

function collectNeonRoots() {
  neonRoots = [
    ...document.querySelectorAll(".edge-ticker"),
    document.querySelector(".welcome-title"),
  ].filter(Boolean);
}

function applyNeon(hex) {
  if (hex === lastColor) return;
  lastColor = hex;
  document.documentElement.style.setProperty("--cursor-neon", hex);
  if (!neonRoots) collectNeonRoots();
  for (let i = 0; i < neonRoots.length; i++) {
    neonRoots[i].style.color = hex;
  }
  window.__setCursorNeon?.(hex);
}

function updateNeonFromPointer() {
  const now = performance.now();
  if (now - lastNeonMs < 50) return;
  lastNeonMs = now;

  const w = Math.max(1, window.innerWidth);
  const h = Math.max(1, window.innerHeight);
  const mx = pointerX == null ? w * 0.5 : pointerX;
  const my = pointerY == null ? h * 0.5 : pointerY;
  const t = (((mx / w) * 0.85 + (my / h) * 0.15) % 1 + 1) % 1;
  const i = Math.floor(t * MARQUEE_NEONS.length) % MARQUEE_NEONS.length;
  applyNeon(MARQUEE_NEONS[i]);
}

function onPointer(e) {
  const point = e.touches?.[0] || e.changedTouches?.[0] || e;
  if (!point || !Number.isFinite(point.clientX)) return;
  pointerX = point.clientX;
  pointerY = point.clientY;
  if (rafPending) return;
  rafPending = true;
  requestAnimationFrame(() => {
    rafPending = false;
    updateNeonFromPointer();
  });
}

collectNeonRoots();
applyNeon(MARQUEE_NEONS[0]);
window.setTimeout(collectNeonRoots, 0);
window.setTimeout(collectNeonRoots, 500);

window.addEventListener("pointermove", onPointer, { passive: true });
window.addEventListener("touchmove", onPointer, { passive: true });

window.__refreshNeonNodes = collectNeonRoots;
