import { CONFIG, VIEW_MODE_KEY } from "./config.js";
import {
  PROJECTS,
  GALLERIES,
  getCoverPath,
  getMobileCoverPath,
  getScrubPaths,
  isVideoPath,
  getMobileVideoPath,
} from "./projects.js";

console.log("Application initializing...");

/**
 * Tab mood set (sad → happy). Used for title wave + single favicon cycle.
 */
const TAB_MOOD_LEVELS = ["😔", "🙁", "😢", "😞"];

const TAB_SLOT_COUNT = 5;
const TAB_EMOJI_INTERVAL_MS = 260;
/** Degrees per tab tick — full turn ~ every ~3.1s at 260ms */
const FAVICON_SPIN_DEG_PER_TICK = 30;
const FAVICON_SPIN_SIZE = 64;
/** Chrome tab UI (favicon/title) hitches the page cursor — pause while moving */
const TAB_MOOD_IDLE_MS = 900;

let tabMoodFrame = 0;
let tabMoodFrames = [];
let tabFaviconMood = 0;
let tabMoodTimer = null;
let tabMoodIdleTimer = null;
let tabMoodPointerActive = false;
let tabTitleFlip = false;
let tabFaviconIsEmoji = false;
let faviconSpinAngle = 0;
/** @type {HTMLCanvasElement | null} */
let faviconSpinCanvas = null;
/** @type {HTMLCanvasElement | null} */
let faviconDefaultBadge = null;

function clamp(n, min, max) {
  return Math.max(min, Math.min(max, n));
}

/**
 * Parallel diagonal wave — rise then fall (no all-sad snap).
 * L→R up, L→R down, R→L up, R→L down, loop.
 */
function buildTabMoodFrames(levels) {
  const max = levels.length - 1;
  const frames = [];
  let prev = "";

  const push = (state) => {
    const next = state.map((lv) => levels[lv]).join("");
    if (next === prev) return;
    frames.push(next);
    prev = next;
  };

  const riseLeft = (t) => {
    const state = [];
    for (let i = 0; i < TAB_SLOT_COUNT; i++) {
      state.push(clamp(t - i, 0, max));
    }
    return state;
  };

  const riseRight = (t) => {
    const state = [];
    for (let i = 0; i < TAB_SLOT_COUNT; i++) {
      state.push(clamp(t - (TAB_SLOT_COUNT - 1 - i), 0, max));
    }
    return state;
  };

  const steps = TAB_SLOT_COUNT + max;

  // L→R rise
  for (let t = 0; t <= steps; t++) push(riseLeft(t));
  // L→R fall (left leads back down)
  for (let t = 1; t <= steps; t++) {
    push(riseLeft(steps - t));
  }

  // R→L rise
  for (let t = 1; t <= steps; t++) push(riseRight(t));
  // R→L fall (right leads back down)
  for (let t = 1; t <= steps; t++) {
    push(riseRight(steps - t));
  }

  return frames;
}

function emojiToFaviconHref(emoji) {
  const size = 64;
  const canvas = document.createElement("canvas");
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext("2d");
  if (!ctx) return "";
  ctx.clearRect(0, 0, size, size);
  ctx.font = `48px "Apple Color Emoji","Segoe UI Emoji","Noto Color Emoji",sans-serif`;
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.fillText(emoji, size / 2, size / 2 + 1);
  return canvas.toDataURL("image/png");
}

function ensureTabFaviconLink() {
  let link = document.getElementById("favicon");
  if (link) return link;
  link = document.createElement("link");
  link.id = "favicon";
  link.rel = "icon";
  link.type = "image/png";
  document.head.appendChild(link);
  return link;
}

function setTabFaviconEmoji(emoji) {
  const href = emojiToFaviconHref(emoji);
  if (!href) return;
  tabFaviconIsEmoji = true;
  const link = ensureTabFaviconLink();
  link.type = "image/png";
  link.href = href;
}

/**
 * Chrome-style “no favicon” document badge (page + folded corner).
 * Cached once, then rotated each tick.
 */
function ensureDefaultDocumentBadge() {
  if (faviconDefaultBadge) return faviconDefaultBadge;
  const size = FAVICON_SPIN_SIZE;
  const c = document.createElement("canvas");
  c.width = size;
  c.height = size;
  const ctx = c.getContext("2d");
  if (!ctx) return null;

  const s = size;
  const pad = s * 0.16;
  const fold = s * 0.28;
  const left = pad;
  const top = pad;
  const right = s - pad;
  const bottom = s - pad;

  // Soft shadow
  ctx.fillStyle = "rgba(0,0,0,0.08)";
  ctx.beginPath();
  ctx.moveTo(left + 1, top + 2);
  ctx.lineTo(right - fold + 1, top + 2);
  ctx.lineTo(right + 1, top + fold + 2);
  ctx.lineTo(right + 1, bottom + 2);
  ctx.lineTo(left + 1, bottom + 2);
  ctx.closePath();
  ctx.fill();

  // Page body
  ctx.fillStyle = "#ffffff";
  ctx.strokeStyle = "#5f6368";
  ctx.lineWidth = s * 0.045;
  ctx.lineJoin = "round";
  ctx.beginPath();
  ctx.moveTo(left, top);
  ctx.lineTo(right - fold, top);
  ctx.lineTo(right, top + fold);
  ctx.lineTo(right, bottom);
  ctx.lineTo(left, bottom);
  ctx.closePath();
  ctx.fill();
  ctx.stroke();

  // Fold triangle
  ctx.fillStyle = "#e8eaed";
  ctx.beginPath();
  ctx.moveTo(right - fold, top);
  ctx.lineTo(right - fold, top + fold);
  ctx.lineTo(right, top + fold);
  ctx.closePath();
  ctx.fill();
  ctx.strokeStyle = "#5f6368";
  ctx.beginPath();
  ctx.moveTo(right - fold, top);
  ctx.lineTo(right - fold, top + fold);
  ctx.lineTo(right, top + fold);
  ctx.stroke();

  // Text lines
  ctx.strokeStyle = "#bdc1c6";
  ctx.lineWidth = s * 0.055;
  ctx.lineCap = "round";
  const lineLeft = left + s * 0.14;
  const lineRight = right - s * 0.14;
  for (let i = 0; i < 3; i++) {
    const y = top + fold + s * 0.18 + i * s * 0.14;
    const end = i === 2 ? lineLeft + (lineRight - lineLeft) * 0.62 : lineRight;
    ctx.beginPath();
    ctx.moveTo(lineLeft, y);
    ctx.lineTo(end, y);
    ctx.stroke();
  }

  faviconDefaultBadge = c;
  return faviconDefaultBadge;
}

/**
 * Pre-bake spin frames once. Calling toDataURL every tab tick was the
 * spaced cursor hitch (~every TAB_EMOJI_INTERVAL_MS) — encoding a PNG and
 * swapping the favicon stalls the main thread on a fixed rhythm.
 */
let faviconSpinFrames = null;
let faviconSpinFrameIndex = 0;

function ensureFaviconSpinFrames() {
  if (faviconSpinFrames) return faviconSpinFrames;
  const badge = ensureDefaultDocumentBadge();
  if (!badge) return null;

  const size = FAVICON_SPIN_SIZE;
  const canvas = document.createElement("canvas");
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext("2d");
  if (!ctx) return null;

  const steps = Math.max(1, Math.round(360 / FAVICON_SPIN_DEG_PER_TICK));
  const frames = [];
  const half = size / 2;
  for (let i = 0; i < steps; i++) {
    ctx.clearRect(0, 0, size, size);
    ctx.save();
    ctx.translate(half, half);
    ctx.rotate(((i * FAVICON_SPIN_DEG_PER_TICK) * Math.PI) / 180);
    ctx.drawImage(badge, -half, -half, size, size);
    ctx.restore();
    frames.push(canvas.toDataURL("image/png"));
  }
  faviconSpinFrames = frames;
  return faviconSpinFrames;
}

/** Wide tab: spin the browser-default-style document logo. */
function setTabFaviconSpinning() {
  tabFaviconIsEmoji = false;
  const frames = ensureFaviconSpinFrames();
  if (!frames?.length) return;
  const link = ensureTabFaviconLink();
  link.type = "image/png";
  link.href = frames[faviconSpinFrameIndex];
  faviconSpinFrameIndex = (faviconSpinFrameIndex + 1) % frames.length;
}

function rebuildTabMoodFrames() {
  tabMoodFrames = buildTabMoodFrames(TAB_MOOD_LEVELS);
  tabMoodFrame = 0;
}

/** Browsers often ignore identical title sets — flip ZWSP so every tick applies. */
function setTabTitle(text) {
  tabTitleFlip = !tabTitleFlip;
  document.title = tabTitleFlip ? text : `${text}\u200B`;
}

function updateEmojiTabTitle() {
  if (tabMoodPointerActive) return;
  if (document.hidden) return;
  if (!tabMoodFrames.length) rebuildTabMoodFrames();

  if (window.innerWidth < 800) {
    // Mobile: title only — favicon href swaps are what stall Chrome's tab strip
    const mood = TAB_MOOD_LEVELS[tabFaviconMood % TAB_MOOD_LEVELS.length];
    setTabTitle(mood);
    tabFaviconMood = (tabFaviconMood + 1) % TAB_MOOD_LEVELS.length;
    return;
  }

  // Desktop: title wave only. Favicon is set once (spinning href swaps =
  // Chrome-only cursor hitch; Cursor's embedded browser has no tab strip).
  const len = tabMoodFrames.length;
  if (!len) return;
  if (tabMoodFrame >= len) tabMoodFrame = 0;
  setTabTitle(tabMoodFrames[tabMoodFrame]);
  tabMoodFrame += 1;
  if (tabMoodFrame >= len) tabMoodFrame = 0;
}

function scheduleTabMoodTick() {
  if (tabMoodTimer) clearTimeout(tabMoodTimer);
  if (tabMoodPointerActive || document.hidden) return;
  tabMoodTimer = setTimeout(() => {
    updateEmojiTabTitle();
    scheduleTabMoodTick();
  }, TAB_EMOJI_INTERVAL_MS);
}

/** Real Chrome pays for favicon/title updates; pause the whole ticker while the pointer moves. */
function notifyTabMoodPointerActivity() {
  if (!tabMoodPointerActive) {
    tabMoodPointerActive = true;
    if (tabMoodTimer) {
      clearTimeout(tabMoodTimer);
      tabMoodTimer = null;
    }
  }
  if (tabMoodIdleTimer) clearTimeout(tabMoodIdleTimer);
  tabMoodIdleTimer = setTimeout(() => {
    tabMoodPointerActive = false;
    scheduleTabMoodTick();
  }, TAB_MOOD_IDLE_MS);
}

function startEmojiTabTitle() {
  rebuildTabMoodFrames();
  // Static favicon once — never rewrite href on an interval in Chrome
  setTabFaviconSpinning();
  updateEmojiTabTitle();
  scheduleTabMoodTick();
  document.addEventListener("visibilitychange", () => {
    if (document.hidden) {
      if (tabMoodTimer) clearTimeout(tabMoodTimer);
      tabMoodTimer = null;
    } else if (!tabMoodPointerActive) {
      scheduleTabMoodTick();
    }
  });
}

startEmojiTabTitle();

if (navigator.userAgent.includes("Instagram")) {
  const overlay = document.createElement("div");
  overlay.style.position = "fixed";
  overlay.style.top = "0";
  overlay.style.left = "0";
  overlay.style.width = "100%";
  overlay.style.height = "100%";
  overlay.style.zIndex = "99999999";
  overlay.style.background =
    "radial-gradient(circle at top right, rgba(0, 123, 255, 0.4) 0%, transparent 40%), white";
  overlay.style.display = "flex";
  overlay.style.alignItems = "center";
  overlay.style.justifyContent = "center";
  overlay.style.fontFamily = '"Programme", sans-serif';
  overlay.style.fontSize = "1rem";
  overlay.innerText = "please open website on external browser :)";
  document.body.appendChild(overlay);
}

try {
  Element.prototype.setPointerCapture = function () {};
  Element.prototype.releasePointerCapture = function () {};
} catch (e) {}

const shadowObserver = new MutationObserver((mutations) => {
  mutations.forEach((mutation) => {
    if (mutation.addedNodes) {
      mutation.addedNodes.forEach((node) => {
        if (node.nodeType === 1 && node.shadowRoot) {
          injectShadowStyles(node.shadowRoot);
        }
        if (
          node.nodeType === 1 &&
          node.tagName.toLowerCase() === "model-viewer"
        ) {
          if (node.shadowRoot) injectShadowStyles(node.shadowRoot);
        }
      });
    }
  });
});

shadowObserver.observe(document.body, { childList: true, subtree: true });

function injectShadowStyles(shadowRoot) {
  if (shadowRoot.querySelector("style[data-cursor-fix]")) return;
  const style = document.createElement("style");
  style.setAttribute("data-cursor-fix", "true");
  style.textContent = `
    :host, :host *, * { cursor: none !important; caret-color: transparent !important; }
    a, button, input, canvas, div, .container { cursor: none !important; }
  `;
  shadowRoot.appendChild(style);
}

document.querySelectorAll("*").forEach((el) => {
  if (el.shadowRoot) injectShadowStyles(el.shadowRoot);
});

// Blur only — do NOT rewrite style.cursor on mouseover (that hitch
// fired on every element boundary and felt like a patterned glitch).
["mouseup", "click"].forEach((evt) => {
  document.addEventListener(
    evt,
    () => {
      if (
        document.activeElement &&
        document.activeElement !== document.body
      ) {
        document.activeElement.blur();
      }
    },
    { capture: true, passive: true },
  );
});

document.addEventListener("dragstart", (e) => e.preventDefault());
document.addEventListener("selectstart", (e) => e.preventDefault());
document.addEventListener("contextmenu", (e) => e.preventDefault());

const savedViewMode = localStorage.getItem(VIEW_MODE_KEY);
const initialViewMode = "trail";
if (savedViewMode && savedViewMode !== "trail") {
  localStorage.setItem(VIEW_MODE_KEY, "trail");
}

const state = {
  lastX: 0,
  lastY: 0,
  count: 0,
  hasMoved: false,
  isZoomed: false,
  zoomedElement: null,
  /** Accordion strip: marquees open one project, nav grid shows every column closed */
  accordionMode: false,
  gridOverview: false,
  currentGalleryIndex: 0,
  currentSlideIndex: 0,
  isAnimating: false,
  aboutActive: false,
  collisionEdges: {
    top: false,
    bottom: false,
    left: false,
    right: false,
  },
  isMobile: false,
  isLoading: true,
  isMuted: true,
  soundUnlocked: false,
  hasEntered: false,
  viewMode: initialViewMode,
  currentMobileScale: 1,
  anchorEdge: null,
  currentScale: 1,
  currentTx: 0,
  currentTy: 0,
  slideRequestId: 0,
  clickAlt: false,
};

let touchMoved = false;
let touchStartTime = 0;

const HOVER_POOL_SIZE = 10;
const hoverPool = [];
let hoverPoolIndex = 0;

for (let i = 0; i < HOVER_POOL_SIZE; i++) {
  const a = new Audio("sounds/click.mp3");
  a.preload = "auto";
  a.volume = 1.0;
  hoverPool.push(a);
}

const soundOn = new Audio("sounds/on.mp3");
soundOn.preload = "auto";
const soundOff = new Audio("sounds/off.mp3");
soundOff.preload = "auto";
const zoomSound = new Audio("sounds/zoom.mp3");
zoomSound.preload = "auto";
const skipSound = new Audio("sounds/skip.mp3");
skipSound.preload = "auto";
const blingSound = new Audio("sounds/bling.mp3");
blingSound.preload = "auto";
blingSound.volume = 1.0;

const NOTIFY_POOL_SIZE = 3;
const notifyPool = [];
let notifyPoolIndex = 0;
for (let i = 0; i < NOTIFY_POOL_SIZE; i++) {
  const a = new Audio("sounds/notification.mp3");
  a.preload = "auto";
  a.volume = 0.18;
  notifyPool.push(a);
}

const canvas = document.getElementById("canvas");
const aboutPage = document.getElementById("about-page");
const backdrop = document.getElementById("backdrop");
const helperText = document.getElementById("helper-text");
const navCenter = document.getElementById("nav-center");
const navHome = document.getElementById("nav-home");
const navAbout = document.getElementById("nav-about");
const navSound = document.getElementById("nav-sound");
const navScale = document.getElementById("nav-scale");
const scaleHintGlow = document.getElementById("scale-hint-glow");
const SCALE_HINT_DELAY_MS = 4000;
const SCALE_CURSOR_NEAR_PX = 72;
const SCALE_SAD_EMOJIS = ["😔", "🙁", "😢", "😞", "😟", "😕"];
const SCALE_HAPPY_EMOJIS = ["😔", "🙁", "😢", "😞", "😟", "😕"];
let scaleHintTimeout = null;
let scaleHintFromRight = false;
let scaleEmojiTimeout = null;
/** Once the user clicks scale this zoom, never re-hint */
let scaleHintDismissed = false;
const navViewMode = document.getElementById("nav-view-mode");
const navShuffle = document.getElementById("nav-shuffle");
const footerText = document.getElementById("footer-text");
const footerEl = document.querySelector("footer");
const customCursor = document.getElementById("custom-cursor");
const swipeHintEl = document.getElementById("swipe-hint");
const gridView = document.getElementById("grid-view");
const welcomeScreen = document.getElementById("welcome-screen");

let scaleBtnHit = null; // cached {l,r,t,b}; refreshed on zoom/resize
let zoomedHitRect = null;
let pendingTrailPoint = null;
let chromeInsetCache = null;
let cursorLogicRaf = 0;
let pendingCursorX = 0;
let pendingCursorY = 0;
let pendingCursorTarget = null;
let cursorGlyph = "plus"; // plus | left | right
let cursorRotation = 0;
let cursorColor = "#39ff14";
let lastZoomRectMs = 0;
let cursorPosX = -100;
let cursorPosY = -100;
let cursorDrawRaf = 0;
let cursorNeedsRedraw = true;
const cursorCtx = customCursor?.getContext?.("2d", { alpha: true }) || null;

function syncCursorCanvasSize() {
  if (!customCursor || !cursorCtx) return;
  const dpr = Math.min(2, window.devicePixelRatio || 1);
  const cssW = window.innerWidth;
  const cssH = window.innerHeight;
  const w = Math.max(1, Math.floor(cssW * dpr));
  const h = Math.max(1, Math.floor(cssH * dpr));
  if (customCursor.width !== w || customCursor.height !== h) {
    customCursor.width = w;
    customCursor.height = h;
    cursorNeedsRedraw = true;
  }
  cursorCtx.setTransform(dpr, 0, 0, dpr, 0, 0);
}

/** Draw Programme + / ← / → into a static full-viewport canvas (element never moves). */
function paintCustomCursor() {
  if (!customCursor || !cursorCtx || state.isMobile) return;
  syncCursorCanvasSize();
  const w = window.innerWidth;
  const h = window.innerHeight;
  cursorCtx.clearRect(0, 0, w, h);
  if (!customCursor.classList.contains("cursor-active")) return;

  const dpr = window.devicePixelRatio || 1;
  const x = Math.round(cursorPosX * dpr) / dpr;
  const y = Math.round(cursorPosY * dpr) / dpr;

  cursorCtx.save();
  cursorCtx.translate(x, y);
  cursorCtx.rotate((cursorRotation * Math.PI) / 180);
  cursorCtx.fillStyle = cursorColor;
  cursorCtx.font = '700 3rem "Programme", sans-serif';
  cursorCtx.textAlign = "center";
  cursorCtx.textBaseline = "middle";
  const label =
    cursorGlyph === "left" ? "←" : cursorGlyph === "right" ? "→" : "+";
  cursorCtx.fillText(label, 0, 0);
  cursorCtx.restore();
  cursorNeedsRedraw = false;
}

function scheduleCursorDraw() {
  if (cursorDrawRaf || state.isMobile) return;
  cursorDrawRaf = requestAnimationFrame(() => {
    cursorDrawRaf = 0;
    paintCustomCursor();
  });
}

function updateCustomCursor(cx, cy, rotation = cursorRotation) {
  if (!customCursor || state.isMobile) return;
  cursorRotation = rotation;
  cursorPosX = cx;
  cursorPosY = cy;
  cursorNeedsRedraw = true;
  scheduleCursorDraw();
}

function setCursorGlyph(kind) {
  if (kind === cursorGlyph) return;
  cursorGlyph = kind;
  cursorNeedsRedraw = true;
  scheduleCursorDraw();
}

function setCursorRotation(rotation) {
  if (rotation === cursorRotation) return;
  cursorRotation = rotation;
  cursorNeedsRedraw = true;
  scheduleCursorDraw();
}

function setCursorColor(hex) {
  if (!hex || hex === cursorColor) return;
  cursorColor = hex;
  cursorNeedsRedraw = true;
  scheduleCursorDraw();
}
window.__setCursorNeon = setCursorColor;

if (customCursor && !state.isMobile) {
  document.fonts?.ready?.then?.(() => scheduleCursorDraw());
  scheduleCursorDraw();
  window.addEventListener("resize", () => {
    cursorNeedsRedraw = true;
    scheduleCursorDraw();
  });
}

function invalidateChromeInsetCache() {
  chromeInsetCache = null;
}

function refreshCursorHitCaches() {
  if (navScale && navScale.style.display !== "none") {
    const r = navScale.getBoundingClientRect();
    scaleBtnHit =
      r.width > 0 || r.height > 0
        ? { l: r.left, r: r.right, t: r.top, b: r.bottom }
        : null;
  } else {
    scaleBtnHit = null;
  }
  if (state.isZoomed && state.zoomedElement) {
    const r = state.zoomedElement.getBoundingClientRect();
    zoomedHitRect = {
      l: r.left,
      r: r.right,
      t: r.top,
      b: r.bottom,
      w: r.width,
    };
  } else {
    zoomedHitRect = null;
  }
}

function activateWelcomeCursor() {
  if (!state.isMobile && customCursor && welcomeScreen) {
    customCursor.classList.add("cursor-active");
    scheduleCursorDraw();
  }
}

function getProjectByBoxId(boxId) {
  return PROJECTS[boxId - 1] || null;
}

function getProjectByGalleryIndex(galleryIndex) {
  return PROJECTS[galleryIndex] || null;
}

function updateHelperText() {
  if (!helperText) return;
  if (state.viewMode === "grid") {
    helperText.style.opacity = "0";
    return;
  }
  if (!state.hasMoved && state.hasEntered) {
    helperText.style.opacity = "1";
    helperText.querySelector("p").innerText = state.isMobile
      ? "drag to sort · tap to expand :)"
      : "move mouse to drop images. click to expand & slide:)";
  }
}

function setSoundMuted(muted) {
  state.isMuted = muted;
  if (navSound) navSound.innerText = muted ? "unmute" : "mute";
  if (!muted) state.soundUnlocked = true;
  document.querySelectorAll("video").forEach((video) => {
    applyVideoSound(video);
  });
}

/** Keep video playback in sync with mute UI (especially on mobile). */
function applyVideoSound(video) {
  if (!video) return;
  // Trail hover previews stay silent always
  if (video.classList.contains("trail-hover-video")) {
    video.muted = true;
    video.volume = 0;
    return;
  }
  if (state.isMuted) {
    video.muted = true;
    return;
  }
  video.muted = false;
  video.play().catch(() => {
    // iOS blocked unmuted play — keep picture, ask for one unmute tap
    video.muted = true;
    video.play().catch(() => {});
    if (!state.isMuted && state.isMobile) {
      state.isMuted = true;
      if (navSound) navSound.innerText = "unmute";
    }
  });
}

function enableSound() {
  setSoundMuted(false);
  soundOn.currentTime = 0;
  soundOn
    .play()
    .then(() => {
      soundOn.pause();
      soundOn.currentTime = 0;
    })
    .catch(() => {});
}

function enterSite() {
  if (state.hasEntered) return;
  state.hasEntered = true;
  // Mobile: stay muted so videos can autoplay; user taps "unmute" for sound
  if (state.isMobile) {
    setSoundMuted(true);
  } else {
    enableSound();
  }

  if (welcomeScreen) {
    welcomeScreen.classList.add("welcome-dismissed");
    setTimeout(() => welcomeScreen.remove(), 600);
  }

  if (customCursor) {
    customCursor.classList.add("cursor-active");
    scheduleCursorDraw();
  }
  updateHelperText();
  // Phone + desktop: trail only for now
  applyViewMode("trail", { persist: false });
}

if (welcomeScreen) {
  welcomeScreen.addEventListener("click", enterSite);
}

function isGridMode() {
  return state.gridOverview || state.accordionMode;
}

function updateViewModeLabel() {
  if (!navViewMode) return;
  const onGrid = isGridMode();
  navViewMode.innerText = onGrid ? "trail" : "grid";
  navViewMode.dataset.activeMode = onGrid ? "grid" : "trail";
}

function applyViewMode(mode, { persist = true } = {}) {
  state.viewMode = mode;
  document.body.classList.remove("view-trail", "view-grid");
  document.body.classList.add(mode === "grid" ? "view-grid" : "view-trail");
  updateViewModeLabel();

  if (mode === "grid") {
    resetTrail({ respawn: false });
    renderGrid();
    if (gridView) gridView.classList.add("active");
    if (helperText) helperText.style.opacity = "0";
  } else {
    if (gridView) gridView.classList.remove("active");
    resetTrail({ respawn: true });
    updateHelperText();
  }

  if (persist) {
    localStorage.setItem(VIEW_MODE_KEY, mode);
  }
}

function exitGridToTrail() {
  if (state.isZoomed) {
    zoomOut({
      onComplete: () => {
        state.accordionMode = false;
        state.gridOverview = false;
        updateViewModeLabel();
        if (!state.isMobile) resetTrail();
      },
    });
    return;
  }

  clearNeighborRails();
  state.accordionMode = false;
  state.gridOverview = false;
  resetInfo();
  updateViewModeLabel();
  if (!state.isMobile) resetTrail();
  else if (state.hasEntered) spawnMobileProjects();
}

function openGridView() {
  if (!state.hasEntered || state.isLoading || state.isMobile) return;

  if (isGridMode()) {
    exitGridToTrail();
    return;
  }

  const show = () => {
    showEqualProjectStrip();
  };

  if (state.aboutActive) {
    closeAboutThen(show);
    return;
  }

  if (state.isZoomed) {
    zoomOut({ onComplete: show });
    return;
  }

  show();
}

function renderGrid() {
  if (!gridView) return;
  gridView.innerHTML = "";

  PROJECTS.forEach((project, galleryIndex) => {
    const tile = document.createElement("button");
    tile.type = "button";
    tile.className = "grid-tile";
    tile.dataset.galleryIndex = String(galleryIndex);
    tile.dataset.boxId = String(galleryIndex + 1);
    if (project?.id) tile.dataset.projectId = project.id;

    const mediaWrap = document.createElement("div");
    mediaWrap.className = "grid-tile-media";

    if (project.blankCover) {
      mediaWrap.classList.add("grid-tile-blank");
    } else {
      const cover = document.createElement("img");
      cover.className = "grid-tile-cover";
      cover.alt = project.name;
      const coverPath = getCoverPath(project);
      cover.src = isVideoPath(coverPath)
        ? getMobileCoverPath(project)
        : coverPath;
      cover.draggable = false;
      mediaWrap.appendChild(cover);
    }

    const label = document.createElement("span");
    label.className = "grid-tile-label";
    label.textContent = project.name;

    tile.appendChild(mediaWrap);
    tile.appendChild(label);

    tile.addEventListener("mouseenter", () => {
      if (!state.isZoomed && navCenter) {
        navCenter.innerText = project.name;
      }
      playHoverSound();
    });

    tile.addEventListener("mouseleave", () => {
      if (!state.isZoomed) resetInfo();
    });

    tile.addEventListener("click", (e) => {
      e.stopPropagation();
      if (!state.hasEntered || state.isLoading || state.isZoomed) return;
      openGridProject(galleryIndex, tile);
    });

    gridView.appendChild(tile);
  });
}

function openGridProject(galleryIndex, tileEl) {
  const rect = tileEl.getBoundingClientRect();
  const x = rect.left + rect.width / 2;
  const y = rect.top + rect.height / 2;
  const boxId = galleryIndex + 1;

  const container = createProjectBox(galleryIndex, x, y, boxId);
  container.classList.add("from-grid");

  if (!state.isMuted && !state.isMobile) {
    zoomSound.currentTime = 0;
    zoomSound.play().catch(() => {});
  }

  canvas.appendChild(container);
  zoomIn(container, { expandToMax: true });
}

const checkMobile = () => {
  const wasMobile = state.isMobile;
  state.isMobile = window.innerWidth < 800;
  if (state.isMobile) {
    document.body.classList.add("is-mobile");
  } else {
    document.body.classList.remove("is-mobile");
  }
  if (wasMobile !== state.isMobile) {
    updateHelperText();
    if (state.aboutActive) configureAboutModel();
    if (
      state.isMobile &&
      state.hasEntered &&
      state.viewMode === "trail" &&
      !state.isZoomed &&
      !state.aboutActive
    ) {
      spawnMobileProjects();
    }
    if (state.viewMode === "grid") renderGrid();
  }
};
checkMobile();
activateWelcomeCursor();
window.addEventListener("resize", () => {
  invalidateChromeInsetCache();
  checkMobile();
  if (state.isMobile && (state.gridOverview || state.accordionMode)) {
    clearNeighborRails();
    state.accordionMode = false;
    state.gridOverview = false;
    updateViewModeLabel();
    if (state.hasEntered && !state.aboutActive && !state.isZoomed) {
      resetTrail({ respawn: true });
    }
    return;
  }
  if ((state.isZoomed || state.gridOverview) && !state.isMobile) {
    layoutNeighborRails();
  }
  refreshCursorHitCaches();
});

function preloadAllCovers() {
  let loadedCount = 0;
  const total = GALLERIES.length;
  const dots = document.querySelectorAll(".loading-rect");
  let finished = false;

  function finishLoading() {
    if (finished) return;
    finished = true;
    const screen = document.getElementById("loading-screen");
    if (screen) {
      screen.style.opacity = "0";
      setTimeout(() => screen.remove(), 500);
    }
    state.isLoading = false;
  }

  function updateLoader() {
    loadedCount++;
    const ratio = loadedCount / total;
    const dotsToFill = Math.ceil(ratio * 4);
    dots.forEach((dot, idx) => {
      if (idx < dotsToFill) dot.classList.add("filled");
    });
    if (loadedCount >= total) finishLoading();
  }

  // Mobile: skip heavy cover preload — thumbnails load after enter, staggered
  if (state.isMobile) {
    setTimeout(finishLoading, 400);
    return;
  }

  setTimeout(finishLoading, 3000);

  GALLERIES.forEach((gallery) => {
    const src = gallery[0];
    if (!src) {
      updateLoader();
      return;
    }
    const img = new Image();
    img.onload = updateLoader;
    img.onerror = updateLoader;
    img.src = src;
  });
}
preloadAllCovers();

let lastHoverTime = 0;
let trailDrawActive = false;
let trailDrawTimeout = null;

function playHoverSound() {
  if (state.isMobile) return;
  if (state.isMuted) return;
  // Don't fire hover sounds while the trail is being drawn
  if (trailDrawActive) return;
  const now = Date.now();
  const delta = now - lastHoverTime;
  lastHoverTime = now;
  const sound = hoverPool[hoverPoolIndex];
  hoverPoolIndex = (hoverPoolIndex + 1) % HOVER_POOL_SIZE;
  sound.pause();
  sound.currentTime = 0;
  if (delta < 200) {
    sound.playbackRate = 1 + Math.max(0, (200 - delta) / 200);
  } else {
    sound.playbackRate = 1;
  }
  sound.play().catch(() => {});
}

function playPlaceSound() {
  if (state.isMobile) return;
  if (state.isMuted) return;
  const now = Date.now();
  const delta = now - lastHoverTime;
  lastHoverTime = now;
  const sound = hoverPool[hoverPoolIndex];
  hoverPoolIndex = (hoverPoolIndex + 1) % HOVER_POOL_SIZE;
  sound.pause();
  sound.currentTime = 0;
  if (delta < 200) {
    sound.playbackRate = 1 + Math.max(0, (200 - delta) / 200);
  } else {
    sound.playbackRate = 1;
  }
  sound.play().catch(() => {});
}

function markTrailDrawing() {
  trailDrawActive = true;
  stopAllHoverScrubs();
  clearTimeout(trailDrawTimeout);
  trailDrawTimeout = setTimeout(() => {
    trailDrawActive = false;
  }, 450);
}

function playToggleSound(e) {
  if (state.isMobile) return;
  if (state.isMuted) return;
  const el = e.currentTarget;
  const currentState = el.dataset.soundState || "off";
  if (currentState === "on") {
    soundOff.currentTime = 0;
    soundOff.play().catch(() => {});
    el.dataset.soundState = "off";
  } else {
    soundOn.currentTime = 0;
    soundOn.play().catch(() => {});
    el.dataset.soundState = "on";
  }
}

navSound.addEventListener("click", () => {
  const nextMuted = !state.isMuted;
  setSoundMuted(nextMuted);
  if (!nextMuted) {
    soundOn.currentTime = 0;
    soundOn
      .play()
      .then(() => {
        soundOn.pause();
        soundOn.currentTime = 0;
      })
      .catch(() => {});
  } else {
    soundOff.currentTime = 0;
    soundOff.play().catch(() => {});
  }
});

navHome.addEventListener("mouseenter", playHoverSound);
navCenter.addEventListener("mouseenter", playHoverSound);
navAbout.addEventListener("mouseenter", playHoverSound);
navSound.addEventListener("mouseenter", playHoverSound);
navScale.addEventListener("mouseenter", () => {
  playHoverSound();
  if (canEmitScaleEmojis()) startScaleHoverSprinkle();
});
navScale.addEventListener("mouseleave", stopScaleHoverSprinkle);
if (navViewMode) navViewMode.addEventListener("mouseenter", playHoverSound);
if (navShuffle) navShuffle.addEventListener("mouseenter", playHoverSound);

navHome.addEventListener("click", playToggleSound);
navAbout.addEventListener("click", playToggleSound);
navScale.addEventListener("click", playToggleSound);
if (navViewMode) navViewMode.addEventListener("click", playToggleSound);
if (navShuffle) {
  navShuffle.addEventListener("click", playToggleSound);
  navShuffle.addEventListener("click", () => {
    if (!state.hasEntered || !state.isMobile) return;
    if (state.isZoomed || state.aboutActive) return;
    if (state.viewMode !== "trail") return;
    shuffleMobileProjects();
  });
}

if (navViewMode) {
  navViewMode.addEventListener("click", () => {
    openGridView();
  });
}

const modelViewer = document.querySelector("model-viewer");
const aboutLoader = document.getElementById("about-loader");
const aboutLoaderRects = aboutLoader
  ? [...aboutLoader.querySelectorAll(".loading-rect")]
  : [];
let aboutModelLoaded = false;

const ABOUT_ORBIT_THETA = "180deg";
const ABOUT_ORBIT_PHI = "75deg";
// Closer camera = scan appears larger in frame (scale alone was fighting updateFraming)
const ABOUT_ORBIT_RADIUS_MOBILE = "55%";
const ABOUT_ORBIT_RADIUS_DESKTOP = "64%";
const ABOUT_SCALE_MOBILE = "1.6128 1.6128 1.6128";
const ABOUT_SCALE_DESKTOP = "1.6128 1.6128 1.6128";
/** Look-at nudged right so framing sits a bit left of center */
const ABOUT_CAMERA_TARGET = "0.24m auto auto";

function setAboutLoaderProgress(progress) {
  if (!aboutLoaderRects.length) return;
  const filled = Math.min(
    aboutLoaderRects.length,
    Math.floor(Math.max(0, progress) * aboutLoaderRects.length + 0.001),
  );
  aboutLoaderRects.forEach((rect, i) => {
    rect.classList.toggle("filled", i < filled);
  });
}

function showAboutLoader() {
  if (!aboutLoader || aboutModelLoaded) return;
  aboutLoader.classList.add("visible");
  aboutLoader.setAttribute("aria-hidden", "false");
  setAboutLoaderProgress(0);
}

function hideAboutLoader() {
  if (!aboutLoader) return;
  setAboutLoaderProgress(1);
  aboutLoader.classList.remove("visible");
  aboutLoader.setAttribute("aria-hidden", "true");
}

function configureAboutModel() {
  if (!modelViewer) return;
  modelViewer.setAttribute("camera-controls", "");
  modelViewer.setAttribute("touch-action", "none");
  modelViewer.cameraTarget = ABOUT_CAMERA_TARGET;
  if (state.isMobile) {
    modelViewer.scale = ABOUT_SCALE_MOBILE;
    modelViewer.cameraOrbit = `${ABOUT_ORBIT_THETA} ${ABOUT_ORBIT_PHI} ${ABOUT_ORBIT_RADIUS_MOBILE}`;
    modelViewer.fieldOfView = "30deg";
  } else {
    modelViewer.scale = ABOUT_SCALE_DESKTOP;
    modelViewer.cameraOrbit = `${ABOUT_ORBIT_THETA} ${ABOUT_ORBIT_PHI} ${ABOUT_ORBIT_RADIUS_DESKTOP}`;
    modelViewer.fieldOfView = "30deg";
  }
  // Don't call updateFraming() — it pulls the camera back and cancels “bigger” sizing
  requestAnimationFrame(() => {
    window.dispatchEvent(new Event("resize"));
  });
}

if (modelViewer) {
  modelViewer.addEventListener("progress", (event) => {
    const progress = event.detail?.totalProgress ?? 0;
    if (progress < 1) {
      aboutModelLoaded = false;
      showAboutLoader();
      setAboutLoaderProgress(progress);
    }
  });
  modelViewer.addEventListener("load", () => {
    aboutModelLoaded = true;
    hideAboutLoader();
    configureAboutModel();
  });
  modelViewer.addEventListener("error", () => {
    aboutModelLoaded = false;
    hideAboutLoader();
  });
  if (!modelViewer.loaded) showAboutLoader();
  configureAboutModel();
}

function updateAboutScrollSpin() {
  if (!state.isMobile || !aboutPage || !modelViewer) return;
  try {
    const orbit = modelViewer.getCameraOrbit();
    if (!orbit) return;
    // Start facing 180°, scroll only yaws from there
    const yaw = Math.PI - aboutPage.scrollTop * 0.004;
    const phi = Number.isFinite(orbit.phi)
      ? `${orbit.phi}rad`
      : ABOUT_ORBIT_PHI;
    const radius =
      Number.isFinite(orbit.radius) && orbit.radius > 0
        ? `${orbit.radius}m`
        : ABOUT_ORBIT_RADIUS_MOBILE;
    modelViewer.cameraOrbit = `${yaw}rad ${phi} ${radius}`;
  } catch (err) {}
}

aboutPage.addEventListener("scroll", updateAboutScrollSpin, {
  passive: true,
});

const updateInfo = (boxId) => {
  const project = getProjectByBoxId(boxId);
  if (!project) return;
  if (navCenter) navCenter.innerText = project.name;
  if (footerText) footerText.innerHTML = project.caption;
  invalidateChromeInsetCache();
};

const resetInfo = () => {
  if (navCenter)
    navCenter.innerHTML =
      '<a href="mailto:ggg@gigergrafik.ch" target="_blank">@<span class="domain-text">gigergrafik.ch</span></a>';
  if (footerText) footerText.innerText = "";
  invalidateChromeInsetCache();
};

/** Wait helper for staged accordion motion. */
function waitMs(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/** Accordion geometry ease duration (keep in sync with CSS). */
const ACCORDION_MOVE_MS = 1000;
const ACCORDION_BAND_MS = 340;
const ACCORDION_INTRO_MS = 900;
const ACCORDION_BAND_EASE = "cubic-bezier(0.45, 0, 0.2, 1)";

/**
 * Apply target caption and ease footer (+ accordion band when it exists) together.
 * @param {number} galleryIndex
 * @param {number} openIndex currently-open column during band resize
 * @param {{ layoutBand?: boolean, bandMode?: "natural"|"equal", pinOpen?: boolean }} [options]
 */
function settleCaptionForGallery(
  galleryIndex,
  openIndex = galleryIndex,
  options = {},
) {
  const {
    layoutBand = true,
    bandMode = "natural",
    pinOpen = true,
  } = options;
  const hasBand =
    layoutBand && !!neighborRailStrip?.querySelector(".neighbor-cover");

  return new Promise((resolve) => {
    document.body.classList.add("zoomed-active");
    invalidateChromeInsetCache();
    if (!footerEl || !footerText) {
      updateInfo(galleryIndex + 1);
      resolve(0);
      return;
    }

    const frame = getChromeFrame();
    const startFooterH = footerEl.getBoundingClientRect().height;
    const startFooterTop = footerEl.getBoundingClientRect().top;
    const startBounds = {
      top: frame.top,
      bottom: startFooterTop,
      left: frame.left,
      right: frame.right,
    };

    // Measure end caption size
    updateInfo(galleryIndex + 1);
    void footerEl.offsetHeight;
    const endFooterH = footerEl.getBoundingClientRect().height;
    const endFooterTop = footerEl.getBoundingClientRect().top;
    const endBounds = {
      top: frame.top,
      bottom: endFooterTop,
      left: frame.left,
      right: frame.right,
    };

    const applyBand = (bounds) => {
      applyAccordionLayout(openIndex, bandMode, pinOpen, bounds);
      // Equal-grid settle: keep every column closed until expand morph
      if (bandMode === "equal") {
        neighborRailStrip?.querySelectorAll(".neighbor-cover").forEach((cover) => {
          cover.classList.remove("is-open-slot", "is-before-open");
        });
      }
    };

    const heightDelta = Math.abs(endFooterH - startFooterH);
    if (heightDelta < 1) {
      if (hasBand) applyBand(endBounds);
      resolve(endFooterH);
      return;
    }

    // Lock footer at start height (new copy already in), keep strip attached
    footerEl.style.overflow = "hidden";
    footerEl.style.transition = "none";
    footerEl.style.height = `${startFooterH}px`;
    void footerEl.offsetHeight;

    if (hasBand) {
      neighborRailStrip?.classList.add("no-transition");
      state.zoomedElement?.classList.add("no-transition");
      applyBand(startBounds);
      void neighborRailStrip?.offsetWidth;
      neighborRailStrip?.classList.remove("no-transition");
      state.zoomedElement?.classList.remove("no-transition");
    }

    footerEl.style.transition = `height ${ACCORDION_BAND_MS}ms ${ACCORDION_BAND_EASE}`;

    requestAnimationFrame(() => {
      footerEl.style.height = `${endFooterH}px`;
      // Same ease/duration as footer — strip height squeezes while caption rises
      if (hasBand) applyBand(endBounds);

      setTimeout(() => {
        footerEl.style.transition = "";
        footerEl.style.height = "";
        footerEl.style.overflow = "";
        invalidateChromeInsetCache();
        // Let auto-height settle before anything measures the band again
        requestAnimationFrame(() => {
          requestAnimationFrame(() => {
            if (hasBand) applyBand();
            resolve(endFooterH);
          });
        });
      }, ACCORDION_BAND_MS + 30);
    });
  });
}

let swipeTimer = null;

function startSwipeHintTimer() {
  if (!state.isMobile || !state.isZoomed) return;
  if (state.currentSlideIndex !== 0) return;
  const cover = GALLERIES[state.currentGalleryIndex]?.[0];
  // No swipe hint on video covers
  if (isVideoPath(cover)) return;
  clearTimeout(swipeTimer);
  swipeTimer = setTimeout(() => {
    if (state.isZoomed && state.currentSlideIndex === 0) {
      const stillCover = GALLERIES[state.currentGalleryIndex]?.[0];
      if (isVideoPath(stillCover)) return;
      swipeHintEl.classList.add("visible");
    }
  }, 3000);
}

function hideSwipeHint() {
  clearTimeout(swipeTimer);
  swipeHintEl.classList.remove("visible");
}

const resetTrail = ({ respawn = true } = {}) => {
  clearShuffleGhosts();
  const allImages = document.querySelectorAll(".trail-image");
  allImages.forEach((img) => img.remove());
  state.count = 0;
  state.hasMoved = false;
  state.lastX = 0;
  state.lastY = 0;

  if (
    respawn &&
    state.isMobile &&
    state.viewMode === "trail" &&
    state.hasEntered &&
    !state.isZoomed &&
    !state.aboutActive
  ) {
    spawnMobileProjects();
  } else {
    updateHelperText();
  }
};

/**
 * Content-facing edges of the chrome frame, measured from live layout.
 * top    = outer bottom of nav (its real border-bottom outline)
 * bottom = outer top of #edge-ticker-bottom (its real border-top outline)
 */
function getChromeFrame() {
  const topTicker = document.getElementById("edge-ticker-top");
  const bottomTicker = document.getElementById("edge-ticker-bottom");
  const nav = document.querySelector("nav");

  let top = 0;
  if (nav) top = nav.getBoundingClientRect().bottom;
  else if (topTicker) top = topTicker.getBoundingClientRect().bottom;

  let bottom = window.innerHeight;
  if (bottomTicker) bottom = bottomTicker.getBoundingClientRect().top;

  return {
    top,
    bottom,
    left: 0,
    right: window.innerWidth,
  };
}

/** Safe content rect inside the chrome frame (+ caption when open). */
function getChromeInsets() {
  if (chromeInsetCache) return chromeInsetCache;

  const frame = getChromeFrame();
  let { top, bottom, left, right } = frame;

  // Caption sits on the bottom slider outline and grows upward
  if (footerEl) {
    const fr = footerEl.getBoundingClientRect();
    if (fr.height > 1 && fr.top < bottom) bottom = fr.top;
  }

  chromeInsetCache = { top, bottom, left, right };
  return chromeInsetCache;
}

/** Clamp a trail-box center so the full scaled box stays inside the chrome frame. */
function clampTrailCenter(x, y, boxW, boxH, scale = 1) {
  const halfW = (boxW * scale) / 2;
  const halfH = (boxH * scale) / 2;
  const inset = getChromeInsets();
  const minX = inset.left + halfW;
  const maxX = Math.max(minX, inset.right - halfW);
  const minY = inset.top + halfH;
  const maxY = Math.max(minY, inset.bottom - halfH);
  return {
    x: clamp(x, minX, maxX),
    y: clamp(y, minY, maxY),
  };
}

/** Zoom/scale fit box — between nav rule and caption/footer (exact chrome edges). */
function getZoomFitBounds() {
  const inset = getChromeInsets();
  return {
    top: inset.top,
    bottom: inset.bottom,
    left: inset.left,
    right: inset.right,
  };
}

function getMobileLayoutBounds() {
  const boxW = CONFIG.mobileBoxWidth;
  const boxH = CONFIG.mobileBoxHeight;
  const scale = CONFIG.mobileScale || 1;
  const inset = getChromeInsets();
  const halfW = (boxW * scale) / 2;
  const halfH = (boxH * scale) / 2;
  return {
    boxW,
    boxH,
    minX: inset.left + halfW,
    maxX: Math.max(inset.left + halfW, inset.right - halfW),
    minY: inset.top + halfH,
    maxY: Math.max(inset.top + halfH, inset.bottom - halfH),
  };
}

function generateMobilePositions(count) {
  const { boxW, boxH, minX, maxX, minY, maxY } = getMobileLayoutBounds();
  const placed = [];
  const minGap = Math.min(boxW, boxH) * 0.85;

  for (let i = 0; i < count; i++) {
    let x = minX + Math.random() * (maxX - minX);
    let y = minY + Math.random() * (maxY - minY);
    let tries = 0;

    while (tries < 50) {
      const overlaps = placed.some(
        (p) => Math.hypot(p.x - x, p.y - y) < minGap,
      );
      if (!overlaps) break;
      x = minX + Math.random() * (maxX - minX);
      y = minY + Math.random() * (maxY - minY);
      tries++;
    }

    placed.push({ x, y });
  }

  return placed;
}

function restoreProjectThumbnail(element) {
  if (!element) return;
  const galleryIndex = parseInt(element.dataset.galleryIndex, 10);
  const gallery = GALLERIES[galleryIndex];
  if (!gallery?.length) return;

  // Cancel any in-flight slide loads from the previous open
  state.slideRequestId = (state.slideRequestId || 0) + 1;
  element.dataset.slideIndex = "0";
  unloadBoxMedia(element);
  element.querySelectorAll(".slide-image, .embed-shell").forEach((node) => {
    node.remove();
  });
  element.classList.remove("embed-project", "loading-active");

  const project = getProjectByGalleryIndex(galleryIndex);
  const coverSrc =
    state.isMobile && project
      ? getMobileCoverPath(project)
      : gallery[0];
  if (coverSrc) {
    loadMedia(
      coverSrc,
      element,
      () => {
        if (!state.isMobile && isVideoTrailProject(project)) {
          ensureHoverTrailVideo(element, project);
        }
      },
      () => {
        // If -sm missing, fall back to full cover
        if (state.isMobile && project && coverSrc !== gallery[0]) {
          loadMedia(gallery[0], element, () => {}, () => {}, "slide-image", {
            allowVideo: isVideoPath(gallery[0]),
            objectFit: project?.id === "glbviewer" ? "fill" : undefined,
          });
        }
      },
      "slide-image",
      {
        allowVideo: !state.isMobile && isVideoPath(coverSrc),
        objectFit: project?.id === "glbviewer" ? "fill" : undefined,
      },
    );
  }
}

function clearShuffleGhosts() {
  document.querySelectorAll(".shuffle-ghost").forEach((el) => el.remove());
}

function shuffleMobileProjects() {
  if (!state.isMobile || state.viewMode !== "trail") return;
  if (!state.hasEntered || state.isZoomed || state.aboutActive) return;

  clearShuffleGhosts();

  const boxes = Array.from(document.querySelectorAll(".trail-image"));
  if (boxes.length === 0) {
    spawnMobileProjects();
    return;
  }

  const positions = generateMobilePositions(boxes.length);
  for (let i = positions.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [positions[i], positions[j]] = [positions[j], positions[i]];
  }

  boxes.forEach((box) => box.classList.add("shuffling"));

  requestAnimationFrame(() => {
    boxes.forEach((box, i) => {
      const pos = positions[i];
      box.style.left = `${pos.x}px`;
      box.style.top = `${pos.y}px`;
      box.dataset.originX = String(pos.x);
      box.dataset.originY = String(pos.y);
    });
  });

  setTimeout(() => {
    boxes.forEach((box) => box.classList.remove("shuffling"));
  }, 950);

  state.hasMoved = true;
  if (helperText) helperText.style.opacity = "0";
}

function spawnMobileProjects() {
  if (!state.isMobile || state.viewMode !== "trail") return;
  if (!state.hasEntered || state.isZoomed || state.aboutActive) return;

  document.querySelectorAll(".trail-image").forEach((img) => {
    unloadBoxMedia(img);
    img.remove();
  });
  state.count = 0;
  thumbLoadQueue = [];
  thumbLoadActive = 0;

  const total = Math.min(PROJECTS.length, CONFIG.maxImages);
  const positions = generateMobilePositions(total);

  for (let i = 0; i < total; i++) {
    const { x, y } = positions[i];
    state.count++;
    const galleryIndex = i % PROJECTS.length;
    const container = createProjectBox(galleryIndex, x, y, i + 1, {
      deferMedia: true,
    });
    container.dataset.originX = String(x);
    container.dataset.originY = String(y);
    canvas.appendChild(container);
    enqueueThumbLoad(container, galleryIndex);
  }

  state.hasMoved = true;
  if (helperText) helperText.style.opacity = "0";
}

let thumbLoadQueue = [];
let thumbLoadActive = 0;

function enqueueThumbLoad(container, galleryIndex) {
  thumbLoadQueue.push({ container, galleryIndex });
  pumpThumbQueue();
}

function pumpThumbQueue() {
  const limit = CONFIG.mobileThumbConcurrency || 2;
  while (thumbLoadActive < limit && thumbLoadQueue.length > 0) {
    const job = thumbLoadQueue.shift();
    if (!job?.container?.isConnected) continue;
    thumbLoadActive++;
    loadBoxThumbnail(job.container, job.galleryIndex, () => {
      thumbLoadActive--;
      pumpThumbQueue();
    });
  }
}

function loadBoxThumbnail(container, galleryIndex, done) {
  const project = getProjectByGalleryIndex(galleryIndex);
  const fullSrc = GALLERIES[galleryIndex]?.[0];
  const src =
    state.isMobile && project ? getMobileCoverPath(project) : fullSrc;
  if (!src) {
    done?.();
    return;
  }
  loadMedia(
    src,
    container,
    () => done?.(),
    () => {
      if (state.isMobile && fullSrc && src !== fullSrc) {
        loadMedia(
          fullSrc,
          container,
          () => done?.(),
          () => {
            container.style.backgroundColor = "#e5e7eb";
            done?.();
          },
          "slide-image",
          { allowVideo: false },
        );
        return;
      }
      container.style.backgroundColor = "#e5e7eb";
      done?.();
    },
    "slide-image",
    { allowVideo: false },
  );
}

function unloadBoxMedia(container) {
  if (!container) return;
  container._hoverTrailVid = null;
  container.querySelectorAll("video").forEach((video) => {
    try {
      video.pause();
      video.removeAttribute("src");
      video.load();
    } catch (err) {}
    video.remove();
  });
  container.querySelectorAll("img.slide-image").forEach((img) => {
    img.removeAttribute("src");
    img.remove();
  });
  container.classList.remove("has-framed-video");
}

function unloadFadedTrailMedia() {
  document.querySelectorAll(".trail-image.faded").forEach((el) => {
    unloadBoxMedia(el);
  });
}

function reloadVisibleThumbnails() {
  if (!state.isMobile) return;
  document.querySelectorAll(".trail-image").forEach((el) => {
    if (el.classList.contains("zoomed")) return;
    if (el.querySelector(".slide-image")) return;
    const galleryIndex = parseInt(el.dataset.galleryIndex, 10);
    if (Number.isNaN(galleryIndex)) return;
    enqueueThumbLoad(el, galleryIndex);
  });
}

const preloadNeighbors = (galleryIdx, currentSlideIdx) => {
  if (state.isMobile) return;
  const gallery = GALLERIES[galleryIdx];
  const nextIdx = (currentSlideIdx + 1) % gallery.length;
  const prevIdx = (currentSlideIdx - 1 + gallery.length) % gallery.length;
  new Image().src = gallery[nextIdx];
  new Image().src = gallery[prevIdx];
};

function loadMedia(
  src,
  container,
  onSuccess,
  onError,
  className = "slide-image",
  options = {},
) {
  const { allowVideo = true, objectFit, deferPlay = false } = options;
  const projectId = container?.dataset?.projectId;
  const fit =
    objectFit ||
    (projectId === "glbviewer" ? "fill" : null);

  const mountVideo = (videoSrc, onVidError) => {
    const primarySrc =
      state.isMobile && !/-mobile\./i.test(videoSrc)
        ? getMobileVideoPath(videoSrc)
        : videoSrc;
    const fallbackSrc =
      primarySrc !== videoSrc ? videoSrc : null;

    const createAndPlay = (src, onFail) => {
      const vid = document.createElement("video");
      vid.className = className;
      vid.muted = true;
      vid.loop = true;
      vid.autoplay = !deferPlay;
      vid.playsInline = true;
      vid.preload = state.isMobile ? "metadata" : "auto";
      if (fit === "fill") {
        vid.style.objectFit = "fill";
        vid.style.height = "100%";
        vid.style.top = "0";
        vid.style.backgroundColor = "transparent";
      } else if (projectId === "experimente") {
        // ARCHIVE: never crop; if aspect doesn't match, white letterbox + 5px inset
        vid.style.objectFit = "contain";
        vid.style.height = "100%";
        vid.style.top = "0";
        vid.style.backgroundColor = "#ffffff";
      } else if (
        fit === "cover" ||
        className.includes("fill") ||
        /fill(-mobile)?\.mp4$/i.test(src)
      ) {
        vid.style.objectFit = "cover";
        vid.style.height = "100%";
        vid.style.top = "0";
      }

      const frameArchiveVideoIfNeeded = () => {
        if (projectId !== "experimente") return;
        // Accordion sideways slot already sizes the frame — framing inset
        // after open looked like a late size jump
        if (container.classList.contains("neighbor-sideways")) return;
        const vw = vid.videoWidth || 0;
        const vh = vid.videoHeight || 0;
        if (!vw || !vh) return;
        const boxW = container.clientWidth || 1;
        const boxH = container.clientHeight || 1;
        const videoAspect = vw / vh;
        const boxAspect = boxW / boxH;
        const mismatch =
          Math.abs(videoAspect - boxAspect) / boxAspect > 0.04;
        if (mismatch) {
          vid.classList.add("slide-video-framed");
          container.classList.add("has-framed-video");
        } else {
          vid.classList.remove("slide-video-framed");
          if (!container.querySelector(".slide-video-framed")) {
            container.classList.remove("has-framed-video");
          }
        }
      };

      vid.onloadeddata = () => {
        frameArchiveVideoIfNeeded();
        container.appendChild(vid);
        vid.muted = true;
        if (deferPlay) {
          // Accordion open: hold on first frame until the morph lands
          try {
            vid.pause();
            if (vid.currentTime > 0.05) vid.currentTime = 0;
          } catch (_) {}
          vid.dataset.deferPlay = "1";
        } else {
          vid
            .play()
            .then(() => {
              applyVideoSound(vid);
            })
            .catch(() => {});
        }
        if (onSuccess) onSuccess(vid);
      };

      vid.onerror = () => {
        if (onFail) onFail();
        else if (onVidError) onVidError();
        else if (onError) onError();
      };

      vid.src = src;
    };

    createAndPlay(primarySrc, () => {
      if (fallbackSrc) {
        createAndPlay(fallbackSrc, () => {
          if (onVidError) onVidError();
          else if (onError) onError();
        });
      } else if (onVidError) {
        onVidError();
      } else if (onError) {
        onError();
      }
    });
  };

  if (isVideoPath(src)) {
    if (!allowVideo) {
      if (onError) onError();
      return;
    }
    mountVideo(src);
    return;
  }

  const img = new Image();
  img.className = className;
  img.decoding = "async";

  img.onload = () => {
    container.appendChild(img);
    if (onSuccess) onSuccess(img);
  };

  img.onerror = () => {
    if (!allowVideo) {
      if (onError) onError();
      return;
    }

    const basePath = src.substring(0, src.lastIndexOf("."));
    mountVideo(basePath + "fill.mp4", () => {
      mountVideo(basePath + ".mp4", () => {
        const vidRot = document.createElement("video");
        vidRot.className = className + " rotate-90";
        vidRot.muted = true;
        vidRot.loop = true;
        vidRot.autoplay = true;
        vidRot.playsInline = true;
        vidRot.preload = state.isMobile ? "metadata" : "auto";

        vidRot.onloadeddata = () => {
          container.appendChild(vidRot);
          vidRot.muted = true;
          if (deferPlay) {
            try {
              vidRot.pause();
              if (vidRot.currentTime > 0.05) vidRot.currentTime = 0;
            } catch (_) {}
            vidRot.dataset.deferPlay = "1";
          } else {
            vidRot
              .play()
              .then(() => {
                applyVideoSound(vidRot);
              })
              .catch(() => {});
          }
          if (onSuccess) onSuccess(vidRot);
        };

        vidRot.onerror = () => {
          if (onError) onError();
        };

        vidRot.src = basePath + "-90.mp4";
      });
    });
  };

  img.src = src;
}

/** Same caption-chrome concept as project pages (specs prefix + body). */
const ABOUT_CAPTION = `<span class='caption-specs'>Noel Giger<span class='spec-sep'>|</span>2005<span class='spec-sep'>|</span></span>I'm a designer based in Lucern Switzerland. My practice is shaped by curiosity and my love to experiment with new technologies. I see design not only as a craft, but as a tool for dialogue and reflection. I'm fascinated by how visual language can amplify underrepresented voices, provoke thought, or make people aware of the structures that surround them. I'm always hungry for a new Project and looking forwad to new experiences.`;

navAbout.addEventListener("click", () => {
  clearTrailBurstParticles();
  clearScaleHint();
  clearNeighborRails();
  state.accordionMode = false;
  if (state.isZoomed) {
    state.isZoomed = false;
    state.zoomedElement = null;
    document.body.classList.remove("zoomed-active");
    navScale.style.display = "none";
  }
  canvas.classList.add("hidden-canvas");
  if (gridView) gridView.classList.remove("active");
  state.aboutActive = true;
  document.body.classList.add("about-active");
  // Desktop: about copy lives in the project caption field
  if (footerText) footerText.innerHTML = ABOUT_CAPTION;
  if (navCenter)
    navCenter.innerHTML =
      '<a href="mailto:ggg@gigergrafik.ch" target="_blank">@<span class="domain-text">gigergrafik.ch</span></a>';
  navAbout.style.visibility = "hidden";
  navHome.classList.add("g-mode");
  setTimeout(() => {
    aboutPage.classList.add("active");
    aboutPage.scrollTop = 0;
    if (!aboutModelLoaded) showAboutLoader();
    configureAboutModel();
    setTimeout(() => (aboutPage.style.opacity = "1"), 10);
  }, 400);
});

navHome.addEventListener("click", (e) => {
  playToggleSound(e);
  navHome.classList.remove("g-mode");
  if (state.aboutActive) {
    state.aboutActive = false;
    aboutPage.style.opacity = "0";
    resetInfo();
    setTimeout(() => {
      aboutPage.classList.remove("active");
      canvas.classList.remove("hidden-canvas");
      navAbout.style.visibility = "visible";
      document.body.classList.remove("about-active");
      if (state.viewMode === "grid" && gridView) {
        gridView.classList.add("active");
      } else if (state.isMobile) {
        if (!document.querySelector(".trail-image")) {
          spawnMobileProjects();
        }
      } else {
        resetTrail();
      }
      state.isZoomed = false;
      document.body.classList.remove("zoomed-active");
      navScale.style.display = "none";
      window.scrollTo(0, 0);
    }, 400);
  } else if (state.gridOverview || state.accordionMode) {
    exitGridToTrail();
    window.scrollTo(0, 0);
  } else if (state.isZoomed) {
    zoomOut();
    setTimeout(() => {
      if (state.viewMode === "trail" && !state.isMobile) resetTrail();
      window.scrollTo(0, 0);
    }, 550);
  } else if (state.viewMode === "trail") {
    if (!state.isMobile) resetTrail();
    window.scrollTo(0, 0);
  } else {
    window.scrollTo(0, 0);
  }
});

navScale.addEventListener("click", () => {
  if (!state.zoomedElement || state.isMobile) return;
  scaleHintDismissed = true;
  clearScaleHint();
  stopScaleHoverSprinkle();
  if (canEmitScaleEmojis()) {
    fireScaleEmojiPop(SCALE_HAPPY_EMOJIS, 6 + Math.floor(Math.random() * 4));
  }
  applyScaleStep(state.zoomedElement);
});

function canScaleFurther(el) {
  if (!el) return false;
  const rect = el.getBoundingClientRect();
  const bounds = getZoomFitBounds();
  const fillsH =
    Math.abs(rect.top - bounds.top) < 2 &&
    Math.abs(rect.bottom - bounds.bottom) < 2;
  const fillsW =
    Math.abs(rect.left - bounds.left) < 2 &&
    Math.abs(rect.right - bounds.right) < 2;
  if (fillsH || fillsW) return false;
  const room = Math.max(
    rect.top - bounds.top,
    bounds.bottom - rect.bottom,
    rect.left - bounds.left,
    bounds.right - rect.right,
  );
  return room > 6;
}

function clearScaleHint() {
  if (scaleHintTimeout) {
    clearTimeout(scaleHintTimeout);
    scaleHintTimeout = null;
  }
  if (scaleEmojiTimeout) {
    clearTimeout(scaleEmojiTimeout);
    scaleEmojiTimeout = null;
  }
  stopScaleHoverSprinkle();
  if (scaleHintGlow) scaleHintGlow.classList.remove("visible");
  scaleHintFromRight = false;
}

function resetScaleHintSession() {
  clearScaleHint();
  scaleHintDismissed = false;
}

function positionScaleHintGlow() {
  if (!scaleHintGlow || !navScale) return;
  const rect = navScale.getBoundingClientRect();
  scaleHintGlow.style.left = `${rect.left + rect.width / 2}px`;
  scaleHintGlow.style.top = `${rect.top + rect.height / 2}px`;
}

function isNearScaleButton(cx, cy) {
  if (!scaleBtnHit) return false;
  const pad = SCALE_CURSOR_NEAR_PX;
  return (
    cx >= scaleBtnHit.l - pad &&
    cx <= scaleBtnHit.r + pad &&
    cy >= scaleBtnHit.t - pad &&
    cy <= scaleBtnHit.b + pad
  );
}

/**
 * @param {string[]} [emojis]
 * @param {{ x?: number, y?: number, dx?: number, dy?: number, rot?: number }} [opts]
 */
/**
 * True when the open project sits under the scale button.
 * The image is clipped to the chrome line just *below* the nav, so it almost
 * never overlaps the scale’s own rect — probe downward from the button into
 * the content band under it.
 */
function isScaleButtonCoveredByImage() {
  if (!navScale || navScale.style.display === "none") return true;
  if (!state.isZoomed || !state.zoomedElement) return false;

  const sr = navScale.getBoundingClientRect();
  const r = state.zoomedElement.getBoundingClientRect();
  if (sr.width < 1 || sr.height < 1 || r.width < 2 || r.height < 2) {
    return false;
  }

  const chromeTop = getZoomFitBounds().top;
  // Content immediately under the scale control (nav → chrome line + a bit)
  const probeBottom = Math.max(sr.bottom + 28, chromeTop + 16);
  const horiz = sr.left < r.right && sr.right > r.left;
  const vert = sr.top < r.bottom && probeBottom > r.top;
  return horiz && vert;
}

function canEmitScaleEmojis() {
  return (
    !state.isMobile &&
    state.isZoomed &&
    !!state.zoomedElement &&
    !!navScale &&
    navScale.style.display !== "none" &&
    !isScaleButtonCoveredByImage()
  );
}

/**
 * Floor for emoji bounce: caption top border when a project/about is open,
 * otherwise the bottom ticker’s top outline (outer edge of border-top).
 */
function getBottomChromeFloorY() {
  if (
    footerEl &&
    (document.body.classList.contains("zoomed-active") ||
      document.body.classList.contains("about-active"))
  ) {
    const fr = footerEl.getBoundingClientRect();
    if (fr.height > 1) return fr.top;
  }
  const bottomTicker = document.getElementById("edge-ticker-bottom");
  if (bottomTicker) return bottomTicker.getBoundingClientRect().top;
  return window.innerHeight;
}

/** Outer bottom of the nav’s border-bottom outline. */
function getTopChromeCeilingY() {
  return getChromeFrame().top;
}

/**
 * Color-emoji glyphs sit above the bottom of their layout box — nudge the
 * contact plane down so they visually rest on the 1px chrome rule.
 */
const EMOJI_GLYPH_FLOOR_NUDGE = 3;

function getEmojiFloorContactY() {
  return getBottomChromeFloorY() + EMOJI_GLYPH_FLOOR_NUDGE;
}

/**
 * Scale-emoji physics:
 * - Bounce off the open project + exact chrome borders + walls
 * - Floor/ceiling use measured glyph radius against measured rule edges
 * - Crush only when two opposing forces meet (image vs that border)
 */
function updateScaleParticlePhysics(p, bounce, w) {
  if (p.crushed) return false;

  // Exact visual radius for chrome; slightly smaller only vs the project AABB
  const rChrome = p.r;
  const rBox = Math.max(2, p.r * 0.72);
  let hit = false;
  let forceFromAbove = false; // ceiling pushing down
  let forceFromBelow = false; // floor pushing up
  const floorY = getEmojiFloorContactY();
  const ceilingY = getTopChromeCeilingY();

  const resolveBox = (box) => {
    const r = rBox;
    const nearestX = Math.max(box.left, Math.min(p.x, box.right));
    const nearestY = Math.max(box.top, Math.min(p.y, box.bottom));
    let dx = p.x - nearestX;
    let dy = p.y - nearestY;
    const distSq = dx * dx + dy * dy;
    if (distSq >= r * r) return;

    // Axis-aligned resolve (avoids corner multi-force wobble)
    let side;
    if (distSq < 0.0001) {
      const dl = p.x - box.left;
      const dr = box.right - p.x;
      const dt = p.y - box.top;
      const db = box.bottom - p.y;
      const m = Math.min(dl, dr, dt, db);
      side = m === dl ? "left" : m === dr ? "right" : m === dt ? "top" : "bottom";
    } else if (Math.abs(dx) > 0.01 && Math.abs(dy) > 0.01) {
      side = Math.abs(dx) >= Math.abs(dy) ? (dx > 0 ? "right" : "left") : dy > 0 ? "bottom" : "top";
    } else if (Math.abs(dx) >= Math.abs(dy)) {
      side = dx > 0 ? "right" : "left";
    } else {
      side = dy > 0 ? "bottom" : "top";
    }

    if (side === "left") {
      p.x = box.left - r;
      if (p.vx > 0) p.vx = -Math.abs(p.vx) * bounce;
    } else if (side === "right") {
      p.x = box.right + r;
      if (p.vx < 0) p.vx = Math.abs(p.vx) * bounce;
    } else if (side === "top") {
      p.y = box.top - r;
      if (p.vy > 0) p.vy = -Math.abs(p.vy) * bounce;
      forceFromBelow = true; // standing on top of the project
    } else {
      p.y = box.bottom + r;
      if (p.vy < 0) p.vy = Math.abs(p.vy) * bounce;
      forceFromAbove = true; // pressed under the project
    }
    hit = true;
  };

  // Only the visible open project — never faded trail tiles
  const zoomed = state.zoomedElement;
  if (zoomed) {
    const zr = zoomed.getBoundingClientRect();
    if (zr.width > 2 && zr.height > 2) resolveBox(zr);
  }

  // Floor = caption text border when open, else bottom yellow slider outline
  if (p.y + rChrome >= floorY) {
    p.y = floorY - rChrome;
    if (p.vy > 0) p.vy = -Math.abs(p.vy) * bounce;
    if (Math.abs(p.vy) < 0.8) p.vy = 0;
    p.vx *= 0.92;
    forceFromBelow = true;
    hit = true;
  }

  // Ceiling = outer bottom of the nav border-bottom outline
  if (p.y - rChrome <= ceilingY) {
    p.y = ceilingY + rChrome;
    if (p.vy < 0) p.vy = Math.abs(p.vy) * bounce;
    forceFromAbove = true;
    hit = true;
  }

  // Two opposing vertical forces → disappear (don't keep squishing)
  if (forceFromAbove && forceFromBelow) {
    p.crushed = true;
    p.el.style.opacity = "0";
    p.maxLife = 0;
    return true;
  }

  return hit;
}

function spawnScaleEmoji(emojis = SCALE_SAD_EMOJIS, opts = {}) {
  if (!canEmitScaleEmojis()) return;

  let ox = opts.x;
  let oy = opts.y;
  if (ox == null || oy == null) {
    if (!navScale || navScale.style.display === "none") return;
    const rect = navScale.getBoundingClientRect();
    ox = rect.left + rect.width / 2;
    oy = rect.top + rect.height / 2;
  }

  const el = document.createElement("span");
  el.className = "trail-emoji-burst scale-emoji-pop";
  el.textContent = emojis[Math.floor(Math.random() * emojis.length)];
  el.style.left = `${ox}px`;
  el.style.top = `${oy}px`;
  document.body.appendChild(el);

  // Radius = half the laid-out emoji box (1.35rem), not a guessed shrink
  const bounds = el.getBoundingClientRect();
  const r = Math.max(bounds.width, bounds.height) / 2;

  // Fling out from the scale button, then gravity takes over
  let vx;
  let vy;
  if (opts.dx != null || opts.dy != null) {
    vx = (opts.dx ?? (Math.random() - 0.5) * 160) / 20;
    vy = (opts.dy ?? -(80 + Math.random() * 100)) / 20;
  } else {
    vx = (Math.random() - 0.5) * 7;
    vy = -(3.2 + Math.random() * 5.5);
  }
  if (opts.vx != null) vx = opts.vx;
  if (opts.vy != null) vy = opts.vy;

  const maxLife =
    Math.random() < 0.5
      ? 3500 + Math.random() * 2500
      : 6500 + Math.random() * 3500;

  trailBurstParticles.push({
    el,
    x: ox,
    y: oy,
    vx,
    vy,
    r,
    born: performance.now(),
    maxLife,
    lastBounceSoundAt: 0,
    fromScale: true,
    crushed: false,
  });
  startTrailBurstLoop();
}

/** One-shot pop from the scale button (happy on scale click). */
function fireScaleEmojiPop(emojis, count) {
  if (!canEmitScaleEmojis()) return;
  let delay = 0;
  for (let i = 0; i < count; i++) {
    delay += 20 + Math.random() * 35;
    setTimeout(() => {
      if (!canEmitScaleEmojis()) return;
      spawnScaleEmoji(emojis);
    }, delay);
  }
}

const TRAIL_BURST_EMOJIS = [...SCALE_SAD_EMOJIS];
/** @type {{ el: HTMLElement, x: number, y: number, vx: number, vy: number, rot: number, vr: number, r: number, born: number, maxLife: number }[]} */
const trailBurstParticles = [];
let trailBurstRaf = null;
let trailBurstLastTs = 0;
let trailBurstGen = 0;

function getTrailObstacleRects() {
  // Skip faded/hidden tiles — they still have layout and caused ghost bounces
  return Array.from(
    document.querySelectorAll(".trail-image:not(.zoomed):not(.faded)"),
  )
    .map((el) => {
      if (getComputedStyle(el).visibility === "hidden") return null;
      if (parseFloat(getComputedStyle(el).opacity) < 0.05) return null;
      const r = el.getBoundingClientRect();
      if (r.right <= r.left + 2 || r.bottom <= r.top + 2) return null;
      return {
        left: r.left,
        top: r.top,
        right: r.right,
        bottom: r.bottom,
      };
    })
    .filter(Boolean);
}

/** Circle vs trail-box AABB — push out + bounce. Returns true if bounced. */
function collideParticleWithTrailBoxes(p, boxes, bounce) {
  let hit = false;
  // Slightly smaller than visual radius so we don't ghost-bounce in empty
  // letterbox / next to the box edge
  const r = Math.max(2, p.r * 0.72);
  for (let b = 0; b < boxes.length; b++) {
    const box = boxes[b];
    const nearestX = Math.max(box.left, Math.min(p.x, box.right));
    const nearestY = Math.max(box.top, Math.min(p.y, box.bottom));
    let dx = p.x - nearestX;
    let dy = p.y - nearestY;
    const distSq = dx * dx + dy * dy;
    if (distSq >= r * r) continue;

    if (distSq < 0.0001) {
      const dl = p.x - box.left;
      const dr = box.right - p.x;
      const dt = p.y - box.top;
      const db = box.bottom - p.y;
      const m = Math.min(dl, dr, dt, db);
      // Prefer axis-aligned push (avoids corner “two edges” death wobble)
      if (m === dl) {
        p.x = box.left - r;
        p.vx = -Math.abs(p.vx) * bounce;
      } else if (m === dr) {
        p.x = box.right + r;
        p.vx = Math.abs(p.vx) * bounce;
      } else if (m === dt) {
        p.y = box.top - r;
        p.vy = -Math.abs(p.vy) * bounce;
      } else {
        p.y = box.bottom + r;
        p.vy = Math.abs(p.vy) * bounce;
      }
      hit = true;
      continue;
    }

    const dist = Math.sqrt(distSq);
    // Near corners: push out on the dominant axis only (no diagonal trap)
    if (Math.abs(dx) > 0.01 && Math.abs(dy) > 0.01) {
      if (Math.abs(dx) >= Math.abs(dy)) {
        p.x = dx > 0 ? box.right + r : box.left - r;
        if (p.vx * dx < 0) p.vx = -p.vx * bounce;
      } else {
        p.y = dy > 0 ? box.bottom + r : box.top - r;
        if (p.vy * dy < 0) p.vy = -p.vy * bounce;
      }
      hit = true;
      continue;
    }

    const nx = dx / dist;
    const ny = dy / dist;
    const overlap = r - dist;
    p.x += nx * overlap;
    p.y += ny * overlap;
    const vn = p.vx * nx + p.vy * ny;
    if (vn < 0) {
      p.vx -= (1 + bounce) * vn * nx;
      p.vy -= (1 + bounce) * vn * ny;
      hit = true;
    }
  }
  return hit;
}

/** Real notification sample — pooled + rate-limited (high-velocity bounces only). */
let bounceSoundsThisFrame = 0;
let lastGlobalBounceSoundAt = 0;
const BOUNCE_SOUNDS_PER_FRAME = 2;

function playSoftBounceBling(impact = 1) {
  if (state.isMobile || state.isMuted) return;
  if (bounceSoundsThisFrame >= BOUNCE_SOUNDS_PER_FRAME) return;
  const now = performance.now();
  if (now - lastGlobalBounceSoundAt < 40) return;
  lastGlobalBounceSoundAt = now;
  bounceSoundsThisFrame += 1;

  const sound = notifyPool[notifyPoolIndex];
  notifyPoolIndex = (notifyPoolIndex + 1) % NOTIFY_POOL_SIZE;
  sound.pause();
  sound.currentTime = 0;
  sound.volume = Math.min(0.28, 0.12 + impact * 0.015);
  sound.play().catch(() => {});
}

function maybePlayBounceSound(p, now) {
  if (now - (p.lastBounceSoundAt || 0) < 90) return;
  const speed = Math.hypot(p.vx, p.vy);
  // Only somewhat firm hits — crawl/settle still quiet
  if (speed < 1.1) return;
  p.lastBounceSoundAt = now;
  playSoftBounceBling(speed);
}

function spawnTrailBurstParticle(cx, cy, emojis, gen) {
  if (gen !== trailBurstGen) return;
  const el = document.createElement("span");
  el.className = "trail-emoji-burst";
  el.textContent = emojis[Math.floor(Math.random() * emojis.length)];
  el.style.left = `${cx}px`;
  el.style.top = `${cy}px`;
  document.body.appendChild(el);

  // Radius = half the laid-out emoji box (exact CSS size)
  const bounds = el.getBoundingClientRect();
  const r = Math.max(bounds.width, bounds.height) / 2;

  const angle = Math.random() * Math.PI * 2;
  const speed = 4.2 + Math.random() * 8.5;
  // ~half die early (4–7s); rest linger longer (~8–12s)
  const maxLife =
    Math.random() < 0.5
      ? 4000 + Math.random() * 3000
      : 8000 + Math.random() * 4000;
  trailBurstParticles.push({
    el,
    x: cx,
    y: cy,
    vx: Math.cos(angle) * speed,
    vy: Math.sin(angle) * speed,
    r,
    born: performance.now(),
    maxLife,
    lastBounceSoundAt: 0,
  });
  startTrailBurstLoop();
}

/** Empty-trail click: radial burst with edge + trail-box bounce. */
function fireTrailEmojiBurst(cx, cy) {
  if (!state.isMobile && !state.isMuted) {
    blingSound.pause();
    blingSound.currentTime = 0;
    blingSound.play().catch(() => {});
  }
  const gen = trailBurstGen;
  const count = 12 + Math.floor(Math.random() * 6);
  for (let i = 0; i < count; i++) {
    setTimeout(
      () => spawnTrailBurstParticle(cx, cy, TRAIL_BURST_EMOJIS, gen),
      i * 12,
    );
  }
}

function clearTrailBurstParticles() {
  trailBurstGen += 1;
  for (const p of trailBurstParticles) {
    p.el.remove();
  }
  trailBurstParticles.length = 0;
  if (trailBurstRaf) {
    cancelAnimationFrame(trailBurstRaf);
    trailBurstRaf = null;
  }
}

function startTrailBurstLoop() {
  if (trailBurstRaf) return;
  trailBurstLastTs = performance.now();

  const tick = (now) => {
    const dt = Math.min(32, now - trailBurstLastTs) / 16.67;
    trailBurstLastTs = now;
    bounceSoundsThisFrame = 0;
    const w = window.innerWidth;
    const h = window.innerHeight;
    const bounce = 0.78;
    const friction = Math.pow(0.985, dt);
    const boxes = getTrailObstacleRects();
    const floorY = getEmojiFloorContactY();
    const ceilingY = getTopChromeCeilingY();

    for (let i = trailBurstParticles.length - 1; i >= 0; i--) {
      const p = trailBurstParticles[i];
      const age = now - p.born;
      p.vy += 0.15 * dt;
      p.vx *= friction;
      p.vy *= friction;
      p.x += p.vx * dt;
      p.y += p.vy * dt;

      let bounced = false;

      if (p.fromScale) {
        bounced = updateScaleParticlePhysics(p, bounce, w);

        if (!p.crushed) {
          if (p.x < p.r) {
            p.x = p.r;
            p.vx = Math.abs(p.vx) * bounce;
            bounced = true;
          } else if (p.x > w - p.r) {
            p.x = w - p.r;
            p.vx = -Math.abs(p.vx) * bounce;
            bounced = true;
          }
        }
      } else {
        bounced = collideParticleWithTrailBoxes(p, boxes, bounce);

        if (p.x < p.r) {
          p.x = p.r;
          p.vx = Math.abs(p.vx) * bounce;
          bounced = true;
        } else if (p.x > w - p.r) {
          p.x = w - p.r;
          p.vx = -Math.abs(p.vx) * bounce;
          bounced = true;
        }
        // Bounce on chrome borders (same lines as the yellow sliders)
        if (p.y - p.r < ceilingY) {
          p.y = ceilingY + p.r;
          p.vy = Math.abs(p.vy) * bounce;
          bounced = true;
        } else if (p.y + p.r > floorY) {
          p.y = floorY - p.r;
          p.vy = -Math.abs(p.vy) * bounce;
          bounced = true;
        }
      }

      if (bounced && !p.crushed) maybePlayBounceSound(p, now);

      if (p.crushed || age >= p.maxLife) {
        p.el.remove();
        trailBurstParticles.splice(i, 1);
        continue;
      }

      const snapOff = age > p.maxLife - 50;
      p.el.style.left = `${p.x}px`;
      p.el.style.top = `${p.y}px`;
      p.el.style.opacity = snapOff ? "0" : "1";
      p.el.style.transform = "translate(-50%, -50%)";
    }

    if (trailBurstParticles.length) {
      trailBurstRaf = requestAnimationFrame(tick);
    } else {
      trailBurstRaf = null;
    }
  };

  trailBurstRaf = requestAnimationFrame(tick);
}

let scaleHoverSprinkleTimer = null;

function stopScaleHoverSprinkle() {
  if (scaleHoverSprinkleTimer) {
    clearTimeout(scaleHoverSprinkleTimer);
    scaleHoverSprinkleTimer = null;
  }
}

function startScaleHoverSprinkle() {
  if (!canEmitScaleEmojis()) return;
  stopScaleHoverSprinkle();
  const tick = () => {
    if (!canEmitScaleEmojis()) {
      stopScaleHoverSprinkle();
      return;
    }
    spawnScaleEmoji(SCALE_SAD_EMOJIS);
    scaleHoverSprinkleTimer = setTimeout(tick, 160 + Math.random() * 200);
  };
  tick();
}

function fireScaleEmojiBurst() {
  if (
    scaleHintDismissed ||
    !canEmitScaleEmojis() ||
    !canScaleFurther(state.zoomedElement)
  ) {
    clearScaleHint();
    return false;
  }
  // Light sad sprinkle: 1–3, staggered
  const count = 1 + Math.floor(Math.random() * 3);
  let delay = 0;
  for (let i = 0; i < count; i++) {
    delay += 90 + Math.random() * 220;
    setTimeout(() => {
      if (scaleHintDismissed || !state.isZoomed) return;
      spawnScaleEmoji(SCALE_SAD_EMOJIS);
    }, delay);
  }
  return true;
}

function scheduleNextScaleBurst() {
  if (scaleHintDismissed || !state.isZoomed) return;
  // Still sprinkly / not constant, just a bit more often
  const gap =
    Math.random() < 0.22
      ? 500 + Math.random() * 900
      : 2200 + Math.random() * 3200;
  scaleEmojiTimeout = setTimeout(() => {
    scaleEmojiTimeout = null;
    if (!fireScaleEmojiBurst()) return;
    scheduleNextScaleBurst();
  }, gap);
}

function startScaleEmojiBurst() {
  if (scaleEmojiTimeout) return;
  if (!fireScaleEmojiBurst()) return;
  scheduleNextScaleBurst();
}

function triggerScaleHint(fromRight = false) {
  if (state.isMobile || !state.zoomedElement) return;
  if (scaleHintDismissed) return;
  if (!canScaleFurther(state.zoomedElement)) {
    clearScaleHint();
    return;
  }
  if (!fromRight) return;
  scaleHintFromRight = true;

  if (scaleEmojiTimeout) return;
  if (scaleHintTimeout) return;

  scaleHintTimeout = setTimeout(() => {
    scaleHintTimeout = null;
    if (scaleHintDismissed) return;
    if (!state.isZoomed || !state.zoomedElement || state.isMobile) return;
    if (!canScaleFurther(state.zoomedElement)) return;
    if (!scaleHintFromRight) return;
    startScaleEmojiBurst();
  }, SCALE_HINT_DELAY_MS);
}

function applyScaleStep(el) {
  const rect = el.getBoundingClientRect();
  const bounds = getZoomFitBounds();
  const limitTop = bounds.top;
  const limitBottom = bounds.bottom;
  const limitLeft = bounds.left;
  const limitRight = bounds.right;

  const isTop = Math.abs(rect.top - limitTop) < 2;
  const isBottom = Math.abs(rect.bottom - limitBottom) < 2;
  const isLeft = Math.abs(rect.left - limitLeft) < 2;
  const isRight = Math.abs(rect.right - limitRight) < 2;

  if ((isTop && isBottom) || (isLeft && isRight)) {
    if (isTop && isBottom && isLeft && isRight) return false;
    if (isTop && isBottom) return false;
    if (isLeft && isRight) return false;
  }

  let anchor = state.anchorEdge;
  if (isTop && isLeft) anchor = "top-left";
  else if (isTop && isRight) anchor = "top-right";
  else if (isBottom && isLeft) anchor = "bottom-left";
  else if (isBottom && isRight) anchor = "bottom-right";
  else if (isTop) anchor = "top";
  else if (isBottom) anchor = "bottom";
  else if (isLeft) anchor = "left";
  else if (isRight) anchor = "right";
  state.anchorEdge = anchor;

  let ratios = [];
  const currentW = rect.width;
  const currentH = rect.height;
  const spaceTop = rect.top - limitTop;
  const spaceBottom = limitBottom - rect.bottom;
  const spaceLeft = rect.left - limitLeft;
  const spaceRight = limitRight - rect.right;

  if (anchor === "top") {
    if (spaceBottom > 1)
      ratios.push({ r: (currentH + spaceBottom) / currentH, type: "h" });
    const sideSpace = Math.min(spaceLeft, spaceRight);
    if (sideSpace > 1)
      ratios.push({
        r: (currentW + 2 * sideSpace) / currentW,
        type: "w_sym",
      });
  } else if (anchor === "bottom") {
    if (spaceTop > 1)
      ratios.push({ r: (currentH + spaceTop) / currentH, type: "h" });
    const sideSpace = Math.min(spaceLeft, spaceRight);
    if (sideSpace > 1)
      ratios.push({
        r: (currentW + 2 * sideSpace) / currentW,
        type: "w_sym",
      });
  } else if (anchor === "left") {
    if (spaceRight > 1)
      ratios.push({ r: (currentW + spaceRight) / currentW, type: "w" });
    const vertSpace = Math.min(spaceTop, spaceBottom);
    if (vertSpace > 1)
      ratios.push({
        r: (currentH + 2 * vertSpace) / currentH,
        type: "h_sym",
      });
  } else if (anchor === "right") {
    if (spaceLeft > 1)
      ratios.push({ r: (currentW + spaceLeft) / currentW, type: "w" });
    const vertSpace = Math.min(spaceTop, spaceBottom);
    if (vertSpace > 1)
      ratios.push({
        r: (currentH + 2 * vertSpace) / currentH,
        type: "h_sym",
      });
  } else if (anchor === "top-left") {
    if (spaceBottom > 1)
      ratios.push({ r: (currentH + spaceBottom) / currentH, type: "h" });
    if (spaceRight > 1)
      ratios.push({ r: (currentW + spaceRight) / currentW, type: "w" });
  } else if (anchor === "top-right") {
    if (spaceBottom > 1)
      ratios.push({ r: (currentH + spaceBottom) / currentH, type: "h" });
    if (spaceLeft > 1)
      ratios.push({ r: (currentW + spaceLeft) / currentW, type: "w" });
  } else if (anchor === "bottom-left") {
    if (spaceTop > 1)
      ratios.push({ r: (currentH + spaceTop) / currentH, type: "h" });
    if (spaceRight > 1)
      ratios.push({ r: (currentW + spaceRight) / currentW, type: "w" });
  } else if (anchor === "bottom-right") {
    if (spaceTop > 1)
      ratios.push({ r: (currentH + spaceTop) / currentH, type: "h" });
    if (spaceLeft > 1)
      ratios.push({ r: (currentW + spaceLeft) / currentW, type: "w" });
  }

  ratios = ratios.filter((item) => item.r > 1.005);
  ratios.sort((a, b) => a.r - b.r);

  if (ratios.length === 0) {
    if (state.initialScale) {
      state.currentScale = state.initialScale;
      state.currentTx = 0;
      state.currentTy = 0;
      el.style.setProperty("--target-scale", state.initialScale);
      el.style.setProperty("--tx", "0px");
      el.style.setProperty("--ty", "0px");
    }
    return false;
  }

  const best = ratios[0];
  const growthFactor = best.r;
  const nextScale = state.currentScale * growthFactor;
  state.currentScale = nextScale;

  let dX = 0;
  let dY = 0;
  const rawGrowthW = currentW * (growthFactor - 1);
  const rawGrowthH = currentH * (growthFactor - 1);

  if (anchor === "top") dY = rawGrowthH / 2;
  else if (anchor === "bottom") dY = -rawGrowthH / 2;
  else if (anchor === "left") dX = rawGrowthW / 2;
  else if (anchor === "right") dX = -rawGrowthW / 2;
  else if (anchor === "top-left") {
    dX = rawGrowthW / 2;
    dY = rawGrowthH / 2;
  } else if (anchor === "top-right") {
    dX = -rawGrowthW / 2;
    dY = rawGrowthH / 2;
  } else if (anchor === "bottom-left") {
    dX = rawGrowthW / 2;
    dY = -rawGrowthH / 2;
  } else if (anchor === "bottom-right") {
    dX = -rawGrowthW / 2;
    dY = -rawGrowthH / 2;
  }

  state.currentTx += dX;
  state.currentTy += dY;
  el.style.setProperty("--target-scale", nextScale);
  el.style.setProperty("--tx", state.currentTx + "px");
  el.style.setProperty("--ty", state.currentTy + "px");
  refreshLoaderScale(el);
  if (!canScaleFurther(el)) clearScaleHint();
  if (state.accordionMode) scheduleNeighborRailsLayout(520);
  requestAnimationFrame(() => {
    requestAnimationFrame(() => refreshCursorHitCaches());
  });
  return true;
}

function expandToMaxFit(el, onComplete) {
  if (state.isMobile) {
    onComplete?.();
    return;
  }
  requestAnimationFrame(() => {
    requestAnimationFrame(() => {
      let safety = 0;
      while (applyScaleStep(el) && safety < 24) {
        safety++;
      }
      if (onComplete) {
        setTimeout(onComplete, 550);
      }
    });
  });
}

function mountEmbed(element, project) {
  if (!project?.embedUrl) return;
  element.classList.add("embed-project");
  element.querySelectorAll(".slide-image, .embed-shell").forEach((node) => {
    node.remove();
  });

  const shell = document.createElement("div");
  shell.className = "embed-shell";

  const iframe = document.createElement("iframe");
  iframe.className = "project-embed";
  iframe.src = project.embedUrl;
  iframe.setAttribute("allowfullscreen", "true");
  iframe.setAttribute("loading", "eager");
  iframe.setAttribute(
    "allow",
    "accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture; fullscreen",
  );
  iframe.title = project.name;

  shell.appendChild(iframe);
  element.appendChild(shell);
}

function unmountEmbed(element) {
  if (!element) return;
  element.querySelector(".embed-shell")?.remove();
  element.classList.remove("embed-project");
}

function isEmbedProject(galleryIndex) {
  return getProjectByGalleryIndex(galleryIndex)?.type === "embed";
}

function refreshLoaderScale(element) {
  const loader = element.querySelector(".slide-loader");
  if (loader) {
    let scaleVal = parseFloat(
      element.style.getPropertyValue("--target-scale"),
    );
    if (!scaleVal || isNaN(scaleVal)) scaleVal = 1;
    loader.style.transform = `translate(-50%, -50%) scale(${1 / scaleVal})`;
  }
}

// Capture: position only — glyph/trail work must not sit on this path
window.addEventListener(
  "pointermove",
  (e) => {
    if (state.isMobile) return;
    if (e.pointerType && e.pointerType !== "mouse") return;
    notifyTabMoodPointerActivity();
    updateCustomCursor(e.clientX, e.clientY);
  },
  { passive: true, capture: true },
);

document.addEventListener(
  "pointermove",
  (e) => {
    if (state.isMobile) return;
    if (e.pointerType && e.pointerType !== "mouse") return;

    pendingCursorX = e.clientX;
    pendingCursorY = e.clientY;
    pendingCursorTarget = e.target;

    if (cursorLogicRaf) return;
    cursorLogicRaf = requestAnimationFrame(() => {
      cursorLogicRaf = 0;
      const cx = pendingCursorX;
      const cy = pendingCursorY;
      const target = pendingCursorTarget;

      if (!state.hasEntered) {
        setCursorGlyph("plus");
        return;
      }
      if (state.isLoading) return;

      let glyph = "plus";
      let rotation = 0;
      const nearScale = isNearScaleButton(cx, cy);

      if (nearScale) {
        glyph = "plus";
      } else if (state.isZoomed && state.zoomedElement) {
        // Avoid layout thrash: refresh hit box at most ~10Hz while open
        const now = performance.now();
        if (!zoomedHitRect || now - lastZoomRectMs > 100) {
          lastZoomRectMs = now;
          const r = state.zoomedElement.getBoundingClientRect();
          zoomedHitRect = {
            l: r.left,
            r: r.right,
            t: r.top,
            b: r.bottom,
            w: r.width,
          };
        }
        const rect = zoomedHitRect;
        const embedOpen = isEmbedProject(state.currentGalleryIndex);
        const overImage =
          !embedOpen &&
          rect.w > 2 &&
          cx >= rect.l &&
          cx <= rect.r &&
          cy >= rect.t &&
          cy <= rect.b;
        const overNeighbor = !!target?.closest?.(".neighbor-cover");
        const overChrome = !!target?.closest?.(
          "nav, footer, .edge-ticker, a, button",
        );

        if (overImage && cx - rect.l < rect.w / 2) glyph = "left";
        else if (overImage) glyph = "right";
        else if (overNeighbor || overChrome) glyph = "plus";
        else {
          // Close / backdrop area → + tilted into ×
          glyph = "plus";
          rotation = 45;
        }
      } else if (target?.tagName?.toLowerCase?.() === "model-viewer") {
        glyph = "plus";
      }

      setCursorGlyph(glyph);
      setCursorRotation(rotation);

      if (
        state.viewMode === "trail" &&
        !state.isZoomed &&
        !state.accordionMode &&
        !tickerOpenLock
      ) {
        const dist = Math.hypot(cx - state.lastX, cy - state.lastY);
        if (dist > CONFIG.minDist) {
          pendingTrailPoint = { x: cx, y: cy };
          state.lastX = cx;
          state.lastY = cy;
          if (!state.hasMoved) {
            if (helperText) helperText.style.opacity = "0";
            state.hasMoved = true;
          }
        }
      }
    });
  },
  { passive: true },
);

// Trail boxes off the pointer path entirely
setInterval(() => {
  if (!pendingTrailPoint || state.isMobile) return;
  if (state.isZoomed || state.accordionMode || tickerOpenLock) {
    pendingTrailPoint = null;
    return;
  }
  const p = pendingTrailPoint;
  pendingTrailPoint = null;
  createBox(p.x, p.y);
}, 32);

document.addEventListener(
  "touchmove",
  (e) => {
    if (!state.hasEntered) return;
    if (!state.isMobile) return;
    if (state.aboutActive) return;

    if (state.viewMode === "grid" && e.target.closest("#grid-view")) {
      return;
    }

    if (!e.target.closest("model-viewer")) {
      e.preventDefault();
    }

    if (e.target.closest("model-viewer") || state.isZoomed) return;
    if (state.isLoading) return;

    // Mobile trail mode uses auto-spawn — no drag drawing
    if (state.viewMode === "trail") {
      const touch = e.touches[0];
      const dist = Math.hypot(
        touch.clientX - state.lastX,
        touch.clientY - state.lastY,
      );
      if (dist > 18) touchMoved = true;
      return;
    }
  },
  { passive: false },
);

document.addEventListener(
  "touchstart",
  (e) => {
    if (!state.hasEntered) return;
    if (state.aboutActive) return;
    if (e.target.closest("model-viewer") || state.isZoomed) return;
    if (!state.isMobile) return;
    touchMoved = false;
    touchStartTime = Date.now();
    const touch = e.touches[0];
    state.lastX = touch.clientX;
    state.lastY = touch.clientY;
  },
  { passive: true },
);

function handleTrailLogic(cx, cy) {
  if (!state.hasEntered) return;
  if (state.isMobile) return;
  if (state.viewMode !== "trail") return;
  if (
    state.isZoomed ||
    state.accordionMode ||
    tickerOpenLock ||
    canvas.classList.contains("hidden-canvas")
  ) {
    return;
  }
  if (!state.hasMoved) {
    helperText.style.opacity = "0";
    state.hasMoved = true;
  }
  const dist = Math.hypot(cx - state.lastX, cy - state.lastY);
  const limit = CONFIG.minDist;
  if (dist > limit) {
    // Near chrome edges: still drop, but snap center so the box stays inside
    const { x, y } = clampTrailCenter(
      cx,
      cy,
      CONFIG.boxWidth,
      CONFIG.boxHeight,
      1,
    );
    createBox(x, y);
    state.lastX = cx;
    state.lastY = cy;
  }
}

function tryTrailEmptyEmojiBurst(clientX, clientY, fromEl) {
  if (state.isZoomed || state.viewMode !== "trail") return false;
  if (fromEl?.closest?.(".trail-image, nav, a, button, #backdrop")) {
    return false;
  }
  if (!document.querySelector(".trail-image")) return false;
  fireTrailEmojiBurst(clientX, clientY);
  return true;
}

let mobileBurstArmed = false;

canvas.addEventListener(
  "touchend",
  (e) => {
    if (!state.hasEntered || !state.isMobile) return;
    if (state.isZoomed || state.aboutActive) return;
    if (touchMoved) return;
    if (state.viewMode !== "trail") return;
    const t = e.changedTouches[0];
    if (!t) return;
    const hit = document.elementFromPoint(t.clientX, t.clientY);
    if (hit?.closest(".trail-image, nav, a, button, #backdrop")) return;
    if (tryTrailEmptyEmojiBurst(t.clientX, t.clientY, hit)) {
      mobileBurstArmed = true;
      // Suppress the following click so we don't double-burst
      setTimeout(() => {
        mobileBurstArmed = false;
      }, 400);
    }
  },
  { passive: true },
);

canvas.addEventListener("click", (e) => {
  if (!state.hasEntered) return;
  // Drag / finger slip — don't open; clean tap still opens below
  if (state.isMobile && touchMoved) {
    touchMoved = false;
    return;
  }
  if (state.isMobile && mobileBurstArmed) {
    mobileBurstArmed = false;
    return;
  }

  const target = e.target.closest(".trail-image");
  if (target && !state.isZoomed) {
    zoomIn(target);
    e.stopPropagation();
    return;
  }
  // Trail laid out, tap/click empty space → radial emoji burst (desktop + mobile)
  if (tryTrailEmptyEmojiBurst(e.clientX, e.clientY, e.target)) {
    return;
  }
  if (
    state.isZoomed &&
    target &&
    (target.classList.contains("zoomed") ||
      target.classList.contains("neighbor-sideways")) &&
    !state.isMobile &&
    !isEmbedProject(state.currentGalleryIndex)
  ) {
    handleSlideshowClick(e, target);
    e.stopPropagation();
  }
});

backdrop.addEventListener("click", (e) => {
  e.stopPropagation();
  zoomOut();
});
backdrop.addEventListener(
  "touchstart",
  (e) => {
    if (state.isZoomed) {
      e.preventDefault();
      zoomOut();
    }
  },
  { passive: false },
);

/** @type {Map<number, { urls: string[], images: HTMLImageElement[], loading: boolean }>} */
const scrubCache = new Map();

function isVideoTrailProject(project) {
  return (
    project?.id === "experimente" ||
    project?.id === "tat" ||
    project?.id === "glbviewer"
  );
}

/** First loop video for ARCHIVE / TAT trail tiles */
function getFirstFillVideoPath(project) {
  if (!project?.folder) return null;
  return `bilder/${project.folder}/1fill.mp4`;
}

function preloadScrubFrames(galleryIndex) {
  const project = getProjectByGalleryIndex(galleryIndex);
  if (isVideoTrailProject(project)) return Promise.resolve([]);

  let entry = scrubCache.get(galleryIndex);
  if (entry?.images.length) return Promise.resolve(entry.images);
  if (entry?.loading) {
    return new Promise((resolve) => {
      const wait = () => {
        const e = scrubCache.get(galleryIndex);
        if (e && !e.loading) resolve(e.images);
        else requestAnimationFrame(wait);
      };
      wait();
    });
  }

  const urls = getScrubPaths(project);
  entry = { urls, images: [], loading: true };
  scrubCache.set(galleryIndex, entry);

  if (!urls.length) {
    entry.loading = false;
    return Promise.resolve([]);
  }

  return Promise.all(
    urls.map(
      (url) =>
        new Promise((resolve) => {
          const img = new Image();
          img.decoding = "async";
          img.onload = () => resolve(img);
          img.onerror = () => resolve(null);
          img.src = url;
        }),
    ),
  ).then((loaded) => {
    entry.images = loaded.filter(Boolean);
    entry.loading = false;
    return entry.images;
  });
}

function stopHoverScrub(container) {
  if (!container) return;
  if (container._scrubRaf) {
    cancelAnimationFrame(container._scrubRaf);
    container._scrubRaf = 0;
  }
  container._scrubActive = false;
  const overlay = container.querySelector(".scrub-overlay");
  if (overlay) overlay.remove();
}

function stopHoverTrailVideo(container) {
  if (!container) return;
  const warm = container._hoverTrailVid;
  if (warm) {
    try {
      warm.pause();
    } catch (err) {}
    warm.classList.remove("trail-hover-active");
    return;
  }
  container.querySelectorAll("video.trail-hover-video").forEach((video) => {
    try {
      video.pause();
      video.removeAttribute("src");
      video.load();
    } catch (err) {}
    video.remove();
  });
}

/** Warm a muted hover preview so ARCHIVE/TAT/SCANALUEGE play instantly on enter */
function ensureHoverTrailVideo(container, project) {
  if (!container || !project || state.isMobile) return null;
  if (container._hoverTrailVid?.isConnected) return container._hoverTrailVid;

  const mobileSrc = getMobileVideoPath(getFirstFillVideoPath(project));
  const fullSrc = getFirstFillVideoPath(project);
  const vid = document.createElement("video");
  vid.className = "slide-image trail-hover-video scrub-overlay";
  vid.muted = true;
  vid.defaultMuted = true;
  vid.volume = 0;
  vid.loop = true;
  vid.playsInline = true;
  vid.preload = "auto";
  vid.setAttribute("muted", "");
  if (project.id === "glbviewer") {
    vid.style.objectFit = "fill";
    vid.style.height = "100%";
    vid.style.top = "0";
    vid.style.backgroundColor = "transparent";
  } else {
    vid.style.objectFit = "cover";
    vid.style.height = "100%";
    vid.style.top = "0";
  }
  vid.onerror = () => {
    if (fullSrc && !vid.dataset.triedFull) {
      vid.dataset.triedFull = "1";
      vid.src = fullSrc;
      vid.load();
    }
  };
  vid.src = mobileSrc;
  container.appendChild(vid);
  container._hoverTrailVid = vid;
  try {
    vid.load();
  } catch (err) {}
  return vid;
}

/** ARCHIVE / TAT / SCANALUEGE: play first fill video on hover (always muted) */
function startHoverTrailVideo(container, project) {
  if (!container || !project || state.isMobile || state.isZoomed) return;
  if (trailDrawActive) return;

  const vid = ensureHoverTrailVideo(container, project);
  if (!vid) return;
  vid.classList.add("trail-hover-active");
  vid.muted = true;
  vid.volume = 0;
  const playNow = () => {
    vid.play().catch(() => {});
  };
  if (vid.readyState >= 2) playNow();
  else vid.addEventListener("loadeddata", playNow, { once: true });
  playNow();
}

function startHoverScrub(container) {
  if (!container || state.isMobile || state.isZoomed || state.aboutActive) {
    return;
  }
  if (trailDrawActive) return;
  const galleryIndex = parseInt(container.dataset.galleryIndex, 10);
  if (Number.isNaN(galleryIndex)) return;
  const project = getProjectByGalleryIndex(galleryIndex);
  if (isVideoTrailProject(project)) return;

  // Slower hover shuffle for dense galleries
  const scrubMs =
    project?.id === "paris" ||
    project?.id === "layout2" ||
    project?.id === "fotografik" ||
    project?.id === "bitwusst" ||
    project?.id === "scans"
      ? 200
      : project?.id === "prepress"
        ? 140
        : CONFIG.scrubIntervalMs;

  stopHoverScrub(container);
  container._scrubActive = true;
  // Warm cache as soon as hover starts
  preloadScrubFrames(galleryIndex).then((frames) => {
    if (!container._scrubActive || state.isZoomed || trailDrawActive) return;
    if (!frames || frames.length < 2) return;
    if (!container.isConnected || !container.matches(":hover")) {
      stopHoverScrub(container);
      return;
    }

    let overlay = container.querySelector(".scrub-overlay");
    if (!overlay) {
      overlay = document.createElement("img");
      overlay.className = "slide-image scrub-overlay";
      overlay.draggable = false;
      overlay.alt = "";
      container.appendChild(overlay);
    }

    let frameIdx = 0;
    let lastTs = 0;
    const step = (ts) => {
      if (!container._scrubActive || state.isZoomed || trailDrawActive) {
        if (trailDrawActive) stopHoverScrub(container);
        return;
      }
      if (!lastTs) lastTs = ts;
      if (ts - lastTs >= scrubMs) {
        lastTs = ts;
        overlay.src = frames[frameIdx % frames.length].src;
        frameIdx++;
      }
      container._scrubRaf = requestAnimationFrame(step);
    };
    // Show first frame immediately
    overlay.src = frames[0].src;
    frameIdx = 1;
    container._scrubRaf = requestAnimationFrame(step);
  });
}

function stopAllHoverScrubs() {
  document.querySelectorAll(".trail-image").forEach((el) => {
    stopHoverScrub(el);
    stopHoverTrailVideo(el);
  });
}

/** Mobile trail: drag boxes around to dig through the pile */
let mobileTrailZ = 4000;

function attachMobileTrailDrag(el) {
  let tracking = false;
  let dragging = false;
  let startX = 0;
  let startY = 0;
  let origLeft = 0;
  let origTop = 0;

  const clampPos = (nx, ny) =>
    clampTrailCenter(
      nx,
      ny,
      CONFIG.mobileBoxWidth,
      CONFIG.mobileBoxHeight,
      CONFIG.mobileScale || 1,
    );

  el.addEventListener(
    "touchstart",
    (e) => {
      if (!state.isMobile || state.isZoomed || state.aboutActive) return;
      if (state.viewMode !== "trail") return;
      if (e.touches.length !== 1) return;
      const t = e.touches[0];
      tracking = true;
      dragging = false;
      startX = t.clientX;
      startY = t.clientY;
      origLeft = parseFloat(el.style.left) || 0;
      origTop = parseFloat(el.style.top) || 0;
    },
    { passive: true },
  );

  el.addEventListener(
    "touchmove",
    (e) => {
      if (!tracking || !state.isMobile || state.isZoomed) return;
      if (e.touches.length !== 1) return;
      const t = e.touches[0];
      const dx = t.clientX - startX;
      const dy = t.clientY - startY;
      if (!dragging) {
        if (Math.hypot(dx, dy) < 12) return;
        dragging = true;
        touchMoved = true;
        mobileTrailZ = Math.min(mobileTrailZ + 1, 4990);
        el.style.zIndex = String(mobileTrailZ);
        el.classList.add("trail-dragging", "no-transition");
      }
      e.preventDefault();
      const { x, y } = clampPos(origLeft + dx, origTop + dy);
      el.style.left = `${x}px`;
      el.style.top = `${y}px`;
    },
    { passive: false },
  );

  const endDrag = () => {
    if (!tracking) return;
    if (dragging) {
      el.dataset.originX = String(parseFloat(el.style.left) || 0);
      el.dataset.originY = String(parseFloat(el.style.top) || 0);
      el.classList.remove("trail-dragging", "no-transition");
      touchMoved = true;
    }
    tracking = false;
    dragging = false;
  };

  el.addEventListener("touchend", endDrag);
  el.addEventListener("touchcancel", endDrag);
}

function createProjectBox(galleryIndex, x, y, boxId, options = {}) {
  const { deferMedia = false } = options;
  const container = document.createElement("div");
  container.className = "trail-image";
  container.addEventListener("mouseenter", () => {
    // No hover tick on an already-open / accordion project
    if (state.isZoomed) return;
    if (
      container.classList.contains("zoomed") ||
      container.classList.contains("neighbor-sideways")
    ) {
      return;
    }
    playHoverSound();
  });

  const width = state.isMobile ? CONFIG.mobileBoxWidth : CONFIG.boxWidth;
  const height = state.isMobile ? CONFIG.mobileBoxHeight : CONFIG.boxHeight;
  container.style.width = width + "px";
  container.style.height = height + "px";
  container.style.setProperty(
    "--idle-scale",
    state.isMobile ? CONFIG.mobileScale : 1,
  );
  if (state.isMobile) {
    attachMobileTrailDrag(container);
  }

  container.dataset.galleryIndex = galleryIndex;
  container.dataset.slideIndex = 0;
  container.dataset.boxId = boxId;

  const project = getProjectByGalleryIndex(galleryIndex);
  if (project?.id) container.dataset.projectId = project.id;

  // Light still on trail; ARCHIVE/TAT/SCANALUEGE warm hover video for instant play
  const mediaSrc = project
    ? getMobileCoverPath(project)
    : GALLERIES[galleryIndex]?.[0] || null;

  if (!deferMedia) {
    if (mediaSrc) {
      loadMedia(
        mediaSrc,
        container,
        () => {
          if (!state.isMobile && isVideoTrailProject(project)) {
            ensureHoverTrailVideo(container, project);
          }
        },
        () => {
          const fallback = GALLERIES[galleryIndex]?.[0];
          if (fallback && fallback !== mediaSrc && !isVideoPath(fallback)) {
            loadMedia(
              fallback,
              container,
              () => {
                if (!state.isMobile && isVideoTrailProject(project)) {
                  ensureHoverTrailVideo(container, project);
                }
              },
              () => {
                container.style.backgroundColor = "#e5e7eb";
                container.style.border = "1px solid #9ca3af";
              },
              "slide-image",
              { allowVideo: false },
            );
            return;
          }
          container.style.backgroundColor = "#e5e7eb";
          container.style.border = "1px solid #9ca3af";
        },
        "slide-image",
        {
          allowVideo: false,
          objectFit: project?.id === "glbviewer" ? "fill" : undefined,
        },
      );
    } else if (project?.blankCover) {
      const blank = document.createElement("div");
      blank.className = "slide-image embed-cover-blank";
      container.appendChild(blank);
    }
  } else if (project?.blankCover && !mediaSrc) {
    const blank = document.createElement("div");
    blank.className = "slide-image embed-cover-blank";
    container.appendChild(blank);
  }

  container.style.left = `${x}px`;
  container.style.top = `${y}px`;

  container.addEventListener("mouseenter", () => {
    if (!state.isZoomed && project) {
      navCenter.innerText = project.name;
    }
    if (state.isZoomed || state.isMobile || trailDrawActive) return;
    if (isVideoTrailProject(project)) {
      startHoverTrailVideo(container, project);
    } else {
      startHoverScrub(container);
    }
  });
  container.addEventListener("mouseleave", () => {
    stopHoverScrub(container);
    stopHoverTrailVideo(container);
    if (!state.isZoomed) resetInfo();
  });

  container.addEventListener("click", () => {
    if (!state.isMuted && !state.isMobile && !state.isZoomed) {
      zoomSound.currentTime = 0;
      zoomSound.play().catch(() => {});
    }
  });

  return container;
}

function createBox(x, y) {
  const trailMax = Math.min(CONFIG.maxImages, PROJECTS.length);
  if (state.count >= trailMax) return;
  state.count++;
  const galleryIndex = (state.count - 1) % GALLERIES.length;
  const pos = clampTrailCenter(x, y, CONFIG.boxWidth, CONFIG.boxHeight, 1);
  const container = createProjectBox(
    galleryIndex,
    pos.x,
    pos.y,
    state.count,
  );
  canvas.appendChild(container);
  markTrailDrawing();
  playPlaceSound();
}

const neighborRailsRoot = document.getElementById("neighbor-rails");
const neighborRailStrip = document.getElementById("neighbor-rail-strip");
let neighborSwitchLock = false;
let neighborLayoutTimer = null;
/** Blocks stacked ticker opens while close→open is in flight */
let tickerOpenLock = false;

function clearNeighborRails() {
  if (neighborLayoutTimer) {
    clearTimeout(neighborLayoutTimer);
    neighborLayoutTimer = null;
  }
  if (neighborRailStrip) neighborRailStrip.innerHTML = "";
  document.body.classList.remove("neighbor-rails-visible", "grid-overview");
  state.gridOverview = false;
  updateViewModeLabel();
  if (neighborRailsRoot) neighborRailsRoot.setAttribute("aria-hidden", "true");
  state.isAnimating = false;
  if (state.zoomedElement) {
    state.zoomedElement.classList.remove(
      "neighbor-sideways",
      "is-closing",
      "is-opening",
      "slide-swapping",
    );
  }
}

/** Always low-res still (-sm) for neighbor columns. */
function neighborCoverSrc(project) {
  return getMobileCoverPath(project);
}

/** True when the open project still fills the accordion axis. */
function isOpenTouchingVerticalChrome() {
  const el = state.zoomedElement;
  if (!el) return false;
  const bounds = getZoomFitBounds();
  const rect = el.getBoundingClientRect();
  const eps = 3;
  if (state.isMobile) {
    return (
      rect.left <= bounds.left + eps && rect.right >= bounds.right - eps
    );
  }
  return (
    rect.top <= bounds.top + eps && rect.bottom >= bounds.bottom - eps
  );
}

/** Desktop: open column width from full chrome height. */
function getNaturalOpenWidth(railHeight, totalW, othersCount) {
  const aspect = CONFIG.boxWidth / CONFIG.boxHeight;
  let openW = railHeight * aspect;
  const minSide = 10;
  const maxOpen = Math.max(minSide, totalW - minSide * Math.max(0, othersCount));
  return Math.min(openW, maxOpen);
}

/** Mobile: open row height from full chrome width (flipped). */
function getNaturalOpenHeight(railWidth, totalH, othersCount) {
  const aspect = CONFIG.boxHeight / CONFIG.boxWidth;
  let openH = railWidth * aspect;
  const minSide = 10;
  const maxOpen = Math.max(minSide, totalH - minSide * Math.max(0, othersCount));
  return Math.min(openH, maxOpen);
}

/**
 * Linked slots across the chrome band.
 * Desktop = horizontal columns; mobile = vertical rows (flipped).
 * mode "natural" → open keeps trail aspect; others share the rest.
 * mode "equal" → every slot the same (overview / close phase).
 */
function getAccordionSlots(openIndex, mode = "natural", boundsOverride = null) {
  const n = PROJECTS.length;
  const bounds = boundsOverride || getZoomFitBounds();
  const totalW = Math.max(0, bounds.right - bounds.left);
  const totalH = Math.max(1, bounds.bottom - bounds.top);
  const top = bounds.top;
  const left = bounds.left;
  const vertical = !!state.isMobile;

  if (n < 1 || totalW < 1 || totalH < 1) {
    return {
      slots: [],
      bounds,
      top,
      left,
      height: totalH,
      width: totalW,
      totalW,
      totalH,
      vertical,
    };
  }

  const others = Math.max(0, n - 1);
  const slots = [];

  if (vertical) {
    let openH;
    let sideH;
    if (others === 0) {
      openH = totalH;
      sideH = 0;
    } else if (mode === "equal") {
      openH = totalH / n;
      sideH = openH;
    } else {
      openH = getNaturalOpenHeight(totalW, totalH, others);
      sideH = (totalH - openH) / others;
    }
    let y = top;
    for (let i = 0; i < n; i++) {
      const height = i === openIndex ? openH : sideH;
      slots.push({ index: i, left, top: y, width: totalW, height });
      y += height;
    }
  } else {
    let openW;
    let sideW;
    if (others === 0) {
      openW = totalW;
      sideW = 0;
    } else if (mode === "equal") {
      openW = totalW / n;
      sideW = openW;
    } else {
      openW = getNaturalOpenWidth(totalH, totalW, others);
      sideW = (totalW - openW) / others;
    }
    let x = left;
    for (let i = 0; i < n; i++) {
      const width = i === openIndex ? openW : sideW;
      slots.push({ index: i, left: x, top, width, height: totalH });
      x += width;
    }
  }

  return {
    slots,
    bounds,
    top,
    left,
    height: totalH,
    width: totalW,
    totalW,
    totalH,
    vertical,
  };
}

function pinSidewaysStrip(el, left, width, top, height) {
  el.classList.add("neighbor-sideways", "zoomed");
  el.classList.remove("faded", "has-framed-video");
  el.style.position = "fixed";
  el.style.left = `${left}px`;
  el.style.top = `${top}px`;
  el.style.width = `${width}px`;
  el.style.height = `${height}px`;
  el.style.transform = "none";
  el.style.pointerEvents = "auto";
  el.style.removeProperty("--target-scale");
  el.style.removeProperty("--tx");
  el.style.removeProperty("--ty");
  el.style.removeProperty("--idle-scale");
  // Drop archive letterbox inset — sideways slot is the frame
  el.querySelectorAll(".slide-video-framed").forEach((node) => {
    node.classList.remove("slide-video-framed");
  });
}

/**
 * Pin a strip anchored on one edge so size grows/shrinks toward the center.
 * Desktop: growLeft. Mobile: growUp (vertical flip).
 */
function pinAnchoredStrip(el, size, crossStart, crossSize, anchor, growTowardStart) {
  if (state.isMobile) {
    const top = growTowardStart ? anchor - size : anchor;
    pinSidewaysStrip(el, crossStart, crossSize, top, size);
    return;
  }
  const left = growTowardStart ? anchor - size : anchor;
  pinSidewaysStrip(el, left, size, crossStart, crossSize);
}

/** Apply slot geometry to covers (+ optional open trail-image). */
function applyAccordionLayout(
  openIndex,
  mode = "natural",
  pinOpen = true,
  boundsOverride = null,
) {
  if (!neighborRailStrip) return null;
  const layout = getAccordionSlots(openIndex, mode, boundsOverride);
  const { slots } = layout;

  neighborRailStrip.style.top = `${layout.top}px`;
  neighborRailStrip.style.left = `${layout.left}px`;
  neighborRailStrip.style.width = `${layout.totalW}px`;
  neighborRailStrip.style.height = `${layout.totalH}px`;

  slots.forEach((slot) => {
    const cover = neighborRailStrip.querySelector(
      `.neighbor-cover[data-gallery-index="${slot.index}"]`,
    );
    if (cover) {
      cover.style.left = `${slot.left - layout.left}px`;
      cover.style.top = `${slot.top - layout.top}px`;
      cover.style.width = `${slot.width}px`;
      cover.style.height = `${slot.height}px`;
      cover.classList.toggle("is-open-slot", slot.index === openIndex);
      cover.classList.toggle("is-before-open", slot.index === openIndex - 1);
    }
  });

  if (pinOpen) {
    const openSlot = slots.find((s) => s.index === openIndex);
    const el = state.zoomedElement;
    if (openSlot && el) {
      pinSidewaysStrip(
        el,
        openSlot.left,
        openSlot.width,
        openSlot.top,
        openSlot.height,
      );
      if (!el.classList.contains("is-closing")) {
        el.style.opacity = "1";
        el.style.filter = "none";
      }
      el.style.zIndex = "5000";
    }
  }

  return layout;
}

function buildNeighborRails(openGalleryIndex, options = {}) {
  const {
    pinOpen = true,
    mode = "natural",
    clearOpenSlot = false,
  } = options;
  if (!neighborRailStrip) return;
  neighborRailStrip.innerHTML = "";

  PROJECTS.forEach((project, galleryIndex) => {
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "neighbor-cover";
    btn.dataset.galleryIndex = String(galleryIndex);
    btn.setAttribute("aria-label", `Open ${project.name}`);

    if (project.blankCover) {
      btn.classList.add("neighbor-cover-blank");
    } else {
      const img = document.createElement("img");
      img.src = neighborCoverSrc(project);
      img.alt = "";
      img.draggable = false;
      btn.appendChild(img);
    }

    btn.addEventListener("mouseenter", () => {
      if (btn.classList.contains("is-open-slot")) return;
      if (navCenter && project?.name) navCenter.innerText = project.name;
    });
    btn.addEventListener("mouseleave", () => {
      if (state.gridOverview) {
        resetInfo();
        return;
      }
      if (!state.isZoomed) return;
      const open = getProjectByGalleryIndex(state.currentGalleryIndex);
      if (navCenter && open?.name) navCenter.innerText = open.name;
    });
    btn.addEventListener("click", (e) => {
      e.preventDefault();
      e.stopPropagation();
      if (state.gridOverview) {
        openColumnFromOverview(galleryIndex);
        return;
      }
      openNeighborProject(galleryIndex);
    });
    neighborRailStrip.appendChild(btn);
  });

  document.body.classList.add("neighbor-rails-visible");
  if (neighborRailsRoot) neighborRailsRoot.setAttribute("aria-hidden", "false");
  applyAccordionLayout(openGalleryIndex, mode, pinOpen);
  if (clearOpenSlot) {
    neighborRailStrip.querySelectorAll(".neighbor-cover").forEach((cover) => {
      cover.classList.remove("is-open-slot", "is-before-open");
    });
  }
  preloadAccordionOpenMedia();
}

function layoutNeighborRails() {
  if (state.gridOverview) {
    applyAccordionLayout(0, "equal", false);
    neighborRailStrip?.querySelectorAll(".neighbor-cover").forEach((cover) => {
      cover.classList.remove("is-open-slot", "is-before-open");
    });
    return;
  }
  if (!state.isZoomed || !state.zoomedElement) return;
  if (!state.accordionMode) return;

  if (!isOpenTouchingVerticalChrome()) {
    // Leave accordion if the open project is no longer full-height
    if (document.body.classList.contains("neighbor-rails-visible")) {
      const el = state.zoomedElement;
      if (el?.classList.contains("neighbor-sideways")) {
        const rect = el.getBoundingClientRect();
        finalizeAccordionOpen(el, rect.left, rect.width, rect.top, rect.height);
      }
      clearNeighborRails();
      state.accordionMode = false;
      updateViewModeLabel();
    }
    return;
  }

  if (!document.body.classList.contains("neighbor-rails-visible")) {
    buildNeighborRails(state.currentGalleryIndex);
  } else {
    applyAccordionLayout(state.currentGalleryIndex, "natural");
  }
}

function scheduleNeighborRailsLayout(delayMs = 520) {
  if (!state.accordionMode) return;
  if (neighborLayoutTimer) clearTimeout(neighborLayoutTimer);
  neighborLayoutTimer = setTimeout(() => {
    neighborLayoutTimer = null;
    layoutNeighborRails();
  }, delayMs);
}

function showNeighborRailsForOpen() {
  if (state.isMobile || !state.isZoomed || !state.accordionMode) return;
  scheduleNeighborRailsLayout(520);
}

function finalizeAccordionOpen(el, openLeft, openWidth, railTop, railH) {
  const cx = openLeft + openWidth / 2;
  const cy = railTop + railH / 2;
  el.classList.remove("neighbor-sideways");
  el.style.position = "";
  el.style.transform = "";
  el.style.left = `${cx}px`;
  el.style.top = `${cy}px`;
  el.style.width = `${openWidth}px`;
  el.style.height = `${railH}px`;
  el.style.opacity = "";
  el.style.filter = "";
  el.style.zIndex = "";
  el.style.setProperty("--target-scale", "1");
  el.style.setProperty("--tx", "0px");
  el.style.setProperty("--ty", "0px");
  el.classList.add("zoomed");
  state.currentScale = 1;
  state.initialScale = 1;
  state.currentTx = 0;
  state.currentTy = 0;
  state.anchorEdge = "top";
  state.isZoomed = true;
  state.zoomedElement = el;
  document.body.classList.add("zoomed-active");
  navScale.style.display = "block";
  resetScaleHintSession();
  refreshCursorHitCaches();
}

/** Start any videos that were held until the accordion open landed. */
function playDeferredSidewaysVideos(el) {
  if (!el) return;
  el.querySelectorAll("video.slide-image[data-defer-play]").forEach((vid) => {
    delete vid.dataset.deferPlay;
    vid.muted = true;
    vid
      .play()
      .then(() => {
        applyVideoSound(vid);
      })
      .catch(() => {});
  });
}

function loadOpenProjectMedia(el, galleryIndex, onReady) {
  const project = getProjectByGalleryIndex(galleryIndex);
  if (!project) {
    onReady?.();
    return;
  }
  if (project.type === "embed") {
    mountEmbed(el, project);
    onReady?.();
    return;
  }
  const gallery = GALLERIES[galleryIndex];
  if (gallery?.[0]) {
    loadMedia(
      gallery[0],
      el,
      (newEl) => {
        // Wait until pixels are ready so switches don’t flash an empty/black box
        const done = () => onReady?.();
        if (newEl?.decode) {
          newEl.decode().then(done).catch(done);
        } else if (newEl?.tagName === "VIDEO") {
          if (newEl.readyState >= 2) done();
          else newEl.addEventListener("loadeddata", done, { once: true });
        } else {
          done();
        }
      },
      () => {
        onReady?.();
      },
      "slide-image",
      {
        allowVideo: isVideoPath(gallery[0]),
        objectFit: project?.id === "glbviewer" ? "fill" : undefined,
        // Hold video on first frame through the open morph
        deferPlay: isVideoPath(gallery[0]),
      },
    );
  } else {
    onReady?.();
  }
  preloadNeighbors(galleryIndex, 0);
}

/** Prefetch full open media for every project so switches don’t flash lo-res. */
function preloadAccordionOpenMedia() {
  PROJECTS.forEach((project, i) => {
    if (project.type === "embed" || project.blankCover) return;
    const src = GALLERIES[i]?.[0];
    if (!src) return;
    if (isVideoPath(src)) {
      const v = document.createElement("video");
      v.preload = "auto";
      v.muted = true;
      v.playsInline = true;
      v.src = src;
    } else {
      const img = new Image();
      img.src = src;
    }
  });
}

/**
 * Show a column cover at the normal unselected look with no fade-in.
 * Used under a closing strip so removing the strip doesn't pop 0 → 0.14.
 */
function revealNeighborCoverUnselected(galleryIndex) {
  const cover = neighborRailStrip?.querySelector(
    `.neighbor-cover[data-gallery-index="${galleryIndex}"]`,
  );
  if (!cover) return;
  cover.classList.remove("is-open-slot");
  const img = cover.querySelector("img");
  if (!img) return;
  img.style.transition = "none";
  img.style.opacity = "0.14";
  img.style.filter = "grayscale(1)";
  void img.offsetWidth;
  img.style.transition = "";
}

/**
 * Accordion switch: settle caption/band first, then ease slots
 * (desktop columns / mobile rows).
 */
function openNeighborProject(galleryIndex) {
  if (state.isMobile || neighborSwitchLock) return;
  if (!state.isZoomed || !state.zoomedElement) return;
  if (galleryIndex === state.currentGalleryIndex) return;
  if (galleryIndex < 0 || galleryIndex >= PROJECTS.length) return;
  if (!document.body.classList.contains("neighbor-rails-visible")) return;

  neighborSwitchLock = true;
  clearTrailBurstParticles();
  stopAllHoverScrubs();
  clearScaleHint();
  hideSwipeHint();

  const prev = state.zoomedElement;
  const fromIndex = state.currentGalleryIndex;
  const toIndex = galleryIndex;

  if (!state.isMuted) {
    zoomSound.currentTime = 0;
    zoomSound.play().catch(() => {});
  }

  // Grey cover is already the final unselected look under the strip —
  // fade the open strip out onto it (avoids 0→0.14 pop when strip is removed)
  unmountEmbed(prev);
  pauseBoxVideos(prev);
  prev.classList.remove("loading-active");
  revealNeighborCoverUnselected(fromIndex);
  prev.classList.add("is-closing");
  prev.style.zIndex = "4900";
  prev.style.filter = "grayscale(1)";
  // Force a paint at full opacity, then ease to 0 over the cover
  prev.classList.add("no-transition");
  prev.style.opacity = "1";
  void prev.offsetWidth;
  prev.classList.remove("no-transition");
  prev.style.opacity = "0";

  // Warm full media while caption settles
  const warmSrc = GALLERIES[toIndex]?.[0];
  if (warmSrc && !isVideoPath(warmSrc)) {
    const warm = new Image();
    warm.src = warmSrc;
  }

  settleCaptionForGallery(toIndex, fromIndex)
    .then(() => {
      if (!state.isZoomed || !prev.isConnected) {
        neighborSwitchLock = false;
        return;
      }

      const startLayout = getAccordionSlots(fromIndex, "natural");
      const endLayout = getAccordionSlots(toIndex, "natural");
      const startOpen = startLayout.slots.find((s) => s.index === fromIndex);
      const startClick = startLayout.slots.find((s) => s.index === toIndex);
      const endOpen = endLayout.slots.find((s) => s.index === toIndex);
      const endPrev = endLayout.slots.find((s) => s.index === fromIndex);
      if (!startOpen || !startClick || !endOpen || !endPrev) {
        neighborSwitchLock = false;
        return;
      }

      const vertical = !!startLayout.vertical;
      const clickGrowsTowardStart = toIndex > fromIndex;
      const prevShrinksTowardStart = fromIndex < toIndex;

      const nextBox = createProjectBox(
        toIndex,
        startClick.left + startClick.width / 2,
        startClick.top + startClick.height / 2,
        toIndex + 1,
        { deferMedia: true },
      );
      // Invisible until media is ready — keep the grey cover underneath (no white hole)
      nextBox.classList.add("media-pending");
      nextBox.style.backgroundColor = "transparent";
      nextBox.style.opacity = "0";
      canvas.appendChild(nextBox);

      state.currentGalleryIndex = toIndex;
      state.currentSlideIndex = 0;
      state.slideRequestId = (state.slideRequestId || 0) + 1;
      state.zoomedElement = nextBox;
      state.isZoomed = true;

      const clickFixedEdge = vertical
        ? clickGrowsTowardStart
          ? endOpen.top + endOpen.height
          : endOpen.top
        : clickGrowsTowardStart
          ? endOpen.left + endOpen.width
          : endOpen.left;
      const prevFixedEdge = vertical
        ? prevShrinksTowardStart
          ? endPrev.top
          : endPrev.top + endPrev.height
        : prevShrinksTowardStart
          ? endPrev.left
          : endPrev.left + endPrev.width;

      pinSidewaysStrip(
        prev,
        startOpen.left,
        startOpen.width,
        startOpen.top,
        startOpen.height,
      );
      if (vertical) {
        pinAnchoredStrip(
          nextBox,
          startClick.height,
          startClick.left,
          startClick.width,
          clickFixedEdge,
          clickGrowsTowardStart,
        );
      } else {
        pinAnchoredStrip(
          nextBox,
          startClick.width,
          startClick.top,
          startClick.height,
          clickFixedEdge,
          clickGrowsTowardStart,
        );
      }
      nextBox.style.zIndex = "5000";

      // Geometry for outgoing open; keep from-cover visible (don't re-hide as open slot)
      applyAccordionLayout(fromIndex, "natural", false);
      revealNeighborCoverUnselected(fromIndex);
      void neighborRailStrip?.offsetWidth;

      const runMorph = () => {
        nextBox.style.opacity = "1";
        nextBox.classList.remove("media-pending");
        nextBox.style.backgroundColor = "";
        nextBox.classList.add("is-opening");
        applyAccordionLayout(toIndex, "natural", false);
        // from-cover must stay at unselected look through the shrink
        revealNeighborCoverUnselected(fromIndex);
        if (vertical) {
          pinAnchoredStrip(
            prev,
            endPrev.height,
            endPrev.left,
            endPrev.width,
            prevFixedEdge,
            !prevShrinksTowardStart,
          );
          pinAnchoredStrip(
            nextBox,
            endOpen.height,
            endOpen.left,
            endOpen.width,
            clickFixedEdge,
            clickGrowsTowardStart,
          );
        } else {
          pinAnchoredStrip(
            prev,
            endPrev.width,
            endPrev.top,
            endPrev.height,
            prevFixedEdge,
            !prevShrinksTowardStart,
          );
          pinAnchoredStrip(
            nextBox,
            endOpen.width,
            endOpen.top,
            endOpen.height,
            clickFixedEdge,
            clickGrowsTowardStart,
          );
        }
        prev.style.opacity = "0";
        prev.style.filter = "grayscale(1)";
      };

      const finishMorph = () => {
        // Cover already matches unselected — removing strip must not change look
        revealNeighborCoverUnselected(fromIndex);
        prev.remove();
        applyAccordionLayout(toIndex, "natural", false);
        revealNeighborCoverUnselected(fromIndex);
        state.zoomedElement = nextBox;
        state.isZoomed = true;
        document.body.classList.add("zoomed-active");
        if (!state.isMobile) navScale.style.display = "block";
        resetScaleHintSession();
        state.currentScale = 1;
        state.initialScale = 1;
        state.currentTx = 0;
        state.currentTy = 0;
        nextBox.style.opacity = "";
        nextBox.classList.remove("is-opening", "media-pending");
        playDeferredSidewaysVideos(nextBox);
        neighborSwitchLock = false;
      };

      let started = false;
      const startOnce = () => {
        if (started) return;
        if (!nextBox.querySelector(".slide-image, .embed-shell")) return;
        started = true;
        requestAnimationFrame(runMorph);
        setTimeout(finishMorph, ACCORDION_MOVE_MS + 40);
      };

      loadOpenProjectMedia(nextBox, toIndex, startOnce);
      setTimeout(() => {
        if (started) return;
        started = true;
        requestAnimationFrame(runMorph);
        setTimeout(finishMorph, ACCORDION_MOVE_MS + 40);
      }, 1200);
    })
    .catch(() => {
      neighborSwitchLock = false;
    });
}


function zoomIn(element, options = {}) {
  const { expandToMax = false, accordion = false } = options;
  clearTrailBurstParticles();
  stopAllHoverScrubs();
  clearNeighborRails();
  state.isZoomed = true;
  state.accordionMode = !!accordion && !state.isMobile;
  state.zoomedElement = element;
  state.currentGalleryIndex = parseInt(element.dataset.galleryIndex, 10);
  // Always start from the cover — same order every open
  state.currentSlideIndex = 0;
  element.dataset.slideIndex = "0";
  state.slideRequestId = (state.slideRequestId || 0) + 1;
  const openReqId = state.slideRequestId;
  const project = getProjectByGalleryIndex(state.currentGalleryIndex);
  const isEmbed = project?.type === "embed";
  const boxId = parseInt(element.dataset.boxId, 10);
  updateInfo(boxId);

  if (!isEmbed) {
    const gallery = GALLERIES[state.currentGalleryIndex];
    // Reload cover so reopen never keeps a leftover mid-gallery frame
    if (gallery[0]) {
      const coverIsVideo = isVideoPath(gallery[0]);
      loadMedia(
        gallery[0],
        element,
        (newEl) => {
          if (openReqId !== state.slideRequestId) {
            if (newEl.tagName === "VIDEO") {
              try {
                newEl.pause();
                newEl.removeAttribute("src");
                newEl.load();
              } catch (err) {}
            }
            newEl.remove();
            return;
          }
          element.querySelectorAll(".slide-image").forEach((el) => {
            if (el === newEl) return;
            if (el.tagName === "VIDEO") {
              try {
                el.pause();
                el.removeAttribute("src");
                el.load();
              } catch (err) {}
            }
            el.remove();
          });
        },
        () => {},
        "slide-image",
        {
          allowVideo: coverIsVideo || !state.isMobile,
          objectFit: project?.id === "glbviewer" ? "fill" : undefined,
        },
      );
    }
    preloadNeighbors(state.currentGalleryIndex, state.currentSlideIndex);
  }
  document.body.classList.add("zoomed-active");

  if (gridView) gridView.classList.remove("active");

  clearShuffleGhosts();
  document.querySelectorAll(".trail-image").forEach((sib) => {
    if (sib === element) return;
    if (sib.classList.contains("neighbor-sideways")) {
      // Sideways morph in progress — don't interrupt
      return;
    }
    sib.classList.remove("zoomed", "neighbor-sideways");
    sib.classList.add("faded");
  });
  if (state.isMobile) unloadFadedTrailMedia();

  if (state.isMobile) {
    const originX = parseFloat(element.style.left);
    const originY = parseFloat(element.style.top);
    element.dataset.originX = String(originX);
    element.dataset.originY = String(originY);

    const vpW = window.innerWidth;
    const currentW =
      parseFloat(element.style.width) || CONFIG.mobileBoxWidth;
    const scale = (vpW / currentW) * 1.005;
    state.currentMobileScale = scale;

    const applyMobileOpen = () => {
      const newCenterX = vpW / 2;
      let newCenterY = originY;
      const scaledH =
        (parseFloat(element.style.height) || CONFIG.mobileBoxHeight) * scale;
      const halfH = scaledH / 2;
      const bounds = getZoomFitBounds();

      if (newCenterY + halfH > bounds.bottom) newCenterY = bounds.bottom - halfH;
      if (newCenterY - halfH < bounds.top) newCenterY = bounds.top + halfH;

      element.style.left = newCenterX + "px";
      element.style.top = newCenterY + "px";
      element.style.setProperty("--target-scale", scale);
      element.classList.add("zoomed");

      if (isEmbed) {
        setTimeout(() => mountEmbed(element, project), 550);
      } else {
        swipeHintEl.style.left = newCenterX + "px";
        swipeHintEl.style.top = newCenterY + "px";
        addSwipeListener(element);
        startSwipeHintTimer();
      }
    };

    // Let footer caption layout settle, then open flush to the text
    requestAnimationFrame(() => requestAnimationFrame(applyMobileOpen));
    return;
  }

  const bounds = getZoomFitBounds();
  const currentW = parseFloat(element.style.width);
  const currentH = parseFloat(element.style.height);
  const centerX = parseFloat(element.style.left);
  const centerY = parseFloat(element.style.top);

  const finalScale = Math.min(
    (centerY - bounds.top) / (currentH / 2),
    (bounds.bottom - centerY) / (currentH / 2),
    (centerX - bounds.left) / (currentW / 2),
    (bounds.right - centerX) / (currentW / 2),
  );

  state.currentScale = finalScale;
  state.initialScale = finalScale;
  state.currentTx = 0;
  state.currentTy = 0;

  const distTop = (centerY - bounds.top) / (currentH / 2);
  const distBottom = (bounds.bottom - centerY) / (currentH / 2);
  const distLeft = (centerX - bounds.left) / (currentW / 2);
  const distRight = (bounds.right - centerX) / (currentW / 2);

  let anchor = "";
  if (Math.abs(finalScale - distTop) < 0.01) anchor = "top";
  else if (Math.abs(finalScale - distBottom) < 0.01) anchor = "bottom";
  else if (Math.abs(finalScale - distLeft) < 0.01) anchor = "left";
  else if (Math.abs(finalScale - distRight) < 0.01) anchor = "right";
  state.anchorEdge = anchor;

  element.style.setProperty("--target-scale", finalScale);
  element.style.setProperty("--tx", "0px");
  element.style.setProperty("--ty", "0px");
  element.classList.add("zoomed");

  if (isEmbed) {
    expandToMaxFit(element, () => {
      mountEmbed(element, project);
      showNeighborRailsForOpen();
      refreshCursorHitCaches();
    });
    navScale.style.display = "block";
    resetScaleHintSession();
    refreshCursorHitCaches();
    return;
  }

  if (expandToMax) {
    expandToMaxFit(element, () => {
      showNeighborRailsForOpen();
      refreshCursorHitCaches();
    });
  } else if (state.accordionMode) {
    showNeighborRailsForOpen();
  }

  navScale.style.display = "block";
  resetScaleHintSession();
  refreshCursorHitCaches();
}

/** Nav grid: side-by-side strip with every column closed. */
function showEqualProjectStrip() {
  if (state.isMobile) return;
  if (gridView) gridView.classList.remove("active");
  clearNeighborRails();
  clearTrailForTickerOpen();
  clearScaleHint();
  hideSwipeHint();
  resetInfo();

  state.gridOverview = true;
  state.accordionMode = true;
  state.isZoomed = false;
  state.zoomedElement = null;
  state.currentGalleryIndex = -1;
  document.body.classList.add("grid-overview");
  document.body.classList.remove("zoomed-active");
  if (navScale) navScale.style.display = "none";

  if (!state.isMuted) {
    zoomSound.currentTime = 0;
    zoomSound.play().catch(() => {});
  }

  const layout = getAccordionSlots(0, "equal");
  neighborRailStrip?.classList.add("no-transition");
  buildNeighborRails(0, {
    pinOpen: false,
    mode: "equal",
    clearOpenSlot: true,
  });

  if (neighborRailStrip) {
    // Full frame from the start — covers are visually squeezed, then open upward
    neighborRailStrip.style.left = `${layout.left}px`;
    neighborRailStrip.style.width = `${layout.totalW}px`;
    neighborRailStrip.style.top = `${layout.top}px`;
    neighborRailStrip.style.height = `${layout.totalH}px`;

    const covers = [
      ...neighborRailStrip.querySelectorAll(".neighbor-cover"),
    ];
    covers.forEach((cover) => {
      cover.style.transformOrigin = "50% 100%";
      cover.style.transform = "scaleY(0.001)";
      cover.style.transition = "none";
    });
    void neighborRailStrip.offsetWidth;
    neighborRailStrip.classList.remove("no-transition");
    covers.forEach((cover) => {
      cover.style.transition = `transform ${ACCORDION_INTRO_MS}ms cubic-bezier(0.45, 0, 0.2, 1)`;
      cover.style.transform = "scaleY(1)";
    });
    window.setTimeout(() => {
      if (!neighborRailStrip || !state.gridOverview) return;
      covers.forEach((cover) => {
        cover.style.transition = "";
        cover.style.transform = "";
        cover.style.transformOrigin = "";
      });
      applyAccordionLayout(0, "equal", false);
      neighborRailStrip.querySelectorAll(".neighbor-cover").forEach((cover) => {
        cover.classList.remove("is-open-slot", "is-before-open");
      });
    }, ACCORDION_INTRO_MS + 40);
  }
  updateViewModeLabel();
}

/** Open one slot from the closed grid into the same accordion used by marquees. */
function openColumnFromOverview(galleryIndex) {
  if (state.isMobile || neighborSwitchLock) return;
  if (!state.gridOverview) return;
  if (galleryIndex < 0 || galleryIndex >= PROJECTS.length) return;

  neighborSwitchLock = true;
  state.gridOverview = false;
  document.body.classList.remove("grid-overview");
  state.accordionMode = true;
  updateViewModeLabel();
  state.isZoomed = true;
  state.currentGalleryIndex = galleryIndex;
  state.currentSlideIndex = 0;
  state.slideRequestId = (state.slideRequestId || 0) + 1;
  document.body.classList.add("zoomed-active");
  if (!state.isMobile) navScale.style.display = "block";
  resetScaleHintSession();

  if (!state.isMuted) {
    zoomSound.currentTime = 0;
    zoomSound.play().catch(() => {});
  }

  // Caption + equal strip height move together (text rises, columns squeeze up).
  // Horizontal expand of the clicked column runs after that settle.
  settleCaptionForGallery(galleryIndex, galleryIndex, {
    layoutBand: true,
    bandMode: "equal",
    pinOpen: false,
  }).then(() => {
    if (!state.accordionMode || state.currentGalleryIndex !== galleryIndex) {
      neighborSwitchLock = false;
      return;
    }
    // Stay in equal columns (no open-slot flash) until expand morph starts
    neighborRailStrip?.querySelectorAll(".neighbor-cover").forEach((cover) => {
      cover.classList.remove("is-open-slot", "is-before-open");
    });
    expandAccordionFromEqual(galleryIndex);
    neighborSwitchLock = false;
  });
}

/**
 * Accordion open from ticker:
 * 1) settle caption (footer only — no strip yet)
 * 2) slide all projects in as equal grey columns from the side
 * 3) expand the clicked column straight into its natural open slot
 */
function startAccordionOpen(galleryIndex) {
  if (state.isMobile) return;
  if (galleryIndex < 0 || galleryIndex >= PROJECTS.length) return;

  if (gridView) gridView.classList.remove("active");
  clearNeighborRails();
  clearTrailForTickerOpen();
  clearScaleHint();
  hideSwipeHint();

  if (!state.isMuted) {
    zoomSound.currentTime = 0;
    zoomSound.play().catch(() => {});
  }

  state.isZoomed = true;
  state.accordionMode = true;
  state.isAnimating = false;
  state.currentGalleryIndex = galleryIndex;
  state.currentSlideIndex = 0;
  state.slideRequestId = (state.slideRequestId || 0) + 1;
  state.currentScale = 1;
  state.initialScale = 1;
  state.currentTx = 0;
  state.currentTy = 0;
  state.anchorEdge = null;
  state.zoomedElement = null;
  document.body.classList.add("zoomed-active");
  if (!state.isMobile) navScale.style.display = "block";
  resetScaleHintSession();
  updateViewModeLabel();

  // Caption only — avoid laying out an empty strip (that caused mid-open jumps)
  settleCaptionForGallery(galleryIndex, galleryIndex, { layoutBand: false }).then(
    () => {
      if (!state.accordionMode || state.currentGalleryIndex !== galleryIndex) {
        return;
      }

      const equalLayout = getAccordionSlots(galleryIndex, "equal");

      // Build already in equal/grey mode — never flash natural widths first
      neighborRailStrip?.classList.add("no-transition");
      buildNeighborRails(galleryIndex, {
        pinOpen: false,
        mode: "equal",
        clearOpenSlot: true,
      });

      if (neighborRailStrip) {
        if (equalLayout.vertical) {
          neighborRailStrip.style.top = `${equalLayout.top}px`;
          neighborRailStrip.style.left = `${equalLayout.left}px`;
          void neighborRailStrip.offsetWidth;
          neighborRailStrip.classList.remove("no-transition");
        } else {
          neighborRailStrip.style.left = `${
            equalLayout.bounds.left - equalLayout.totalW - 24
          }px`;
          void neighborRailStrip.offsetWidth;
          neighborRailStrip.classList.remove("no-transition");
          neighborRailStrip.style.left = `${equalLayout.bounds.left}px`;
        }
      }

      setTimeout(() => {
        if (
          !state.accordionMode ||
          state.currentGalleryIndex !== galleryIndex
        ) {
          return;
        }
        expandAccordionFromEqual(galleryIndex);
      }, ACCORDION_INTRO_MS + 40);
    },
  );
}

/**
 * After grey equal columns are in: open the clicked column into its natural slot.
 * Start pose = exact equal column (no anchor offset); end pose = natural slot.
 */
function expandAccordionFromEqual(galleryIndex) {
  // Re-measure after intro so caption/band are final
  const equalLayout = getAccordionSlots(galleryIndex, "equal");
  const naturalLayout = getAccordionSlots(galleryIndex, "natural");
  const equalSlot = equalLayout.slots.find((s) => s.index === galleryIndex);
  const naturalSlot = naturalLayout.slots.find((s) => s.index === galleryIndex);
  if (!equalSlot || !naturalSlot || !neighborRailStrip) return;

  const box = createProjectBox(
    galleryIndex,
    equalSlot.left + equalSlot.width / 2,
    equalSlot.top + equalSlot.height / 2,
    galleryIndex + 1,
    { deferMedia: true },
  );
  box.classList.add("from-ticker");
  canvas.appendChild(box);
  state.zoomedElement = box;
  state.isZoomed = true;

  // Sit on the equal slot; stay invisible until media is ready (cover shows through)
  box.classList.add("no-transition", "media-pending");
  box.style.backgroundColor = "transparent";
  box.style.opacity = "0";
  pinSidewaysStrip(
    box,
    equalSlot.left,
    equalSlot.width,
    equalSlot.top,
    equalSlot.height,
  );
  void box.offsetWidth;
  box.classList.remove("no-transition");

  const runExpand = () => {
    if (state.zoomedElement !== box || !state.accordionMode) return;

    // Reveal only once media is in — cover stays until this moment (no white hole).
    // Cancel any in-flight opacity tween; a stuck 0→1 left the strip invisible.
    try {
      box.getAnimations?.({ subtree: true }).forEach((a) => a.cancel());
    } catch (_) {}
    box.classList.add("no-transition");
    box.style.setProperty("opacity", "1");
    box.classList.remove("media-pending");
    box.style.backgroundColor = "";
    void box.offsetWidth;
    box.classList.remove("no-transition");
    box.classList.add("is-opening");

    applyAccordionLayout(galleryIndex, "natural", false);

    pinSidewaysStrip(
      box,
      naturalSlot.left,
      naturalSlot.width,
      naturalSlot.top,
      naturalSlot.height,
    );

    setTimeout(() => {
      if (state.zoomedElement !== box) return;
      try {
        box.getAnimations?.({ subtree: true }).forEach((a) => a.cancel());
      } catch (_) {}
      box.style.setProperty("opacity", "1");
      box.classList.remove("from-ticker", "is-opening", "media-pending");
      playDeferredSidewaysVideos(box);
      refreshCursorHitCaches();
    }, ACCORDION_MOVE_MS + 40);
  };

  let started = false;
  const startOnce = () => {
    if (started) return;
    // Need at least one slide painted before expanding
    if (!box.querySelector(".slide-image, .embed-shell")) return;
    started = true;
    requestAnimationFrame(() => requestAnimationFrame(runExpand));
  };

  loadOpenProjectMedia(box, galleryIndex, startOnce);
  // Fallback if media never reports ready
  setTimeout(() => {
    if (started) return;
    started = true;
    requestAnimationFrame(() => requestAnimationFrame(runExpand));
  }, 1200);
}

/** Remove every trail tile so slider opens never sit on a drawn trail. */
function clearTrailForTickerOpen() {
  stopAllHoverScrubs();
  clearTrailBurstParticles();
  clearShuffleGhosts();
  document.querySelectorAll(".trail-image").forEach((el) => el.remove());
  state.count = 0;
  state.hasMoved = false;
  state.lastX = 0;
  state.lastY = 0;
  if (helperText) helperText.style.opacity = "0";
}

/** Leave about, then continue navigation (marquee / grid). */
function closeAboutThen(onDone) {
  if (!state.aboutActive) {
    onDone?.();
    return;
  }
  state.aboutActive = false;
  aboutPage.style.opacity = "0";
  navHome.classList.remove("g-mode");
  resetInfo();
  setTimeout(() => {
    aboutPage.classList.remove("active");
    canvas.classList.remove("hidden-canvas");
    navAbout.style.visibility = "visible";
    document.body.classList.remove("about-active");
    state.isZoomed = false;
    state.zoomedElement = null;
    document.body.classList.remove("zoomed-active");
    if (navScale) navScale.style.display = "none";
    onDone?.();
  }, 400);
}

/**
 * Accordion mode entry: from the top/bottom project marquees.
 * Close about / any open project / clear a drawn trail first, then run the intro.
 */
function openFromEdgeTicker(galleryIndex) {
  if (!state.hasEntered || state.isLoading || state.isMobile) return;
  if (neighborSwitchLock || tickerOpenLock) return;
  if (galleryIndex < 0 || galleryIndex >= PROJECTS.length) return;

  if (state.aboutActive) {
    tickerOpenLock = true;
    closeAboutThen(() => {
      tickerOpenLock = false;
      openFromEdgeTicker(galleryIndex);
    });
    return;
  }

  if (state.gridOverview) {
    openColumnFromOverview(galleryIndex);
    return;
  }

  if (
    state.isZoomed &&
    state.accordionMode &&
    galleryIndex === state.currentGalleryIndex
  ) {
    return;
  }

  // Lock immediately so mouse-move can’t redraw the trail during close→open
  tickerOpenLock = true;

  const begin = () => {
    clearTrailForTickerOpen();
    tickerOpenLock = false;
    startAccordionOpen(galleryIndex);
  };

  // Fully close an open project first
  if (state.isZoomed) {
    // Hide any faded trail tiles right away (zoomOut would leave them briefly)
    document
      .querySelectorAll(".trail-image:not(.zoomed):not(.neighbor-sideways)")
      .forEach((el) => el.remove());
    zoomOut({ onComplete: begin });
    return;
  }

  // Trail already drawn → clear it before the slider intro
  clearTrailForTickerOpen();
  if (gridView?.classList.contains("active")) {
    gridView.classList.remove("active");
  }
  // Small beat so the clear reads, then intro
  setTimeout(begin, 120);
}

function addSwipeListener(element) {
  // Prevent stacking listeners when opening the same project again
  if (element.dataset.swipeBound === "1") return;
  element.dataset.swipeBound = "1";

  let touchStartX = 0;
  let touchStartY = 0;

  const handleTouchMove = (e) => {
    if (!state.zoomedElement) return;
    const deltaX = e.touches[0].clientX - touchStartX;
    const deltaY = e.touches[0].clientY - touchStartY;
    if (Math.abs(deltaX) > Math.abs(deltaY) && Math.abs(deltaX) > 10) {
      e.preventDefault();
    }
  };

  const handleTouchEnd = (e) => {
    element.removeEventListener("touchmove", handleTouchMove);
    element.removeEventListener("touchend", handleTouchEnd);
    if (!state.isZoomed || state.zoomedElement !== element) return;
    const deltaX = e.changedTouches[0].clientX - touchStartX;
    if (deltaX < -50) changeSlide(1);
    else if (deltaX > 50) changeSlide(-1);
    startSwipeHintTimer();
  };

  const handleTouchStart = (e) => {
    if (e.touches.length > 1) return;
    if (!state.isZoomed || state.zoomedElement !== element) return;
    hideSwipeHint();
    touchStartX = e.touches[0].clientX;
    touchStartY = e.touches[0].clientY;
    element.addEventListener("touchmove", handleTouchMove, {
      passive: false,
    });
    element.addEventListener("touchend", handleTouchEnd, {
      passive: true,
    });
  };

  element.addEventListener("touchstart", handleTouchStart, {
    passive: true,
  });
}

function handleSlideshowClick(e, element) {
  const rect = element.getBoundingClientRect();
  const clickX = e.clientX - rect.left;
  if (clickX > rect.width / 2) changeSlide(1);
  else changeSlide(-1);
}

/** Pause + mute current slide videos so they don't keep sounding while the next loads. */
function pauseBoxVideos(container) {
  if (!container) return;
  container.querySelectorAll("video").forEach((vid) => {
    try {
      vid.pause();
      vid.muted = true;
    } catch (_) {
      /* ignore */
    }
  });
}

function changeSlide(direction, isAutoSkip = false) {
  if (!state.zoomedElement) return;
  if (isEmbedProject(state.currentGalleryIndex)) return;
  const elementRef = state.zoomedElement;
  const gallery = GALLERIES[state.currentGalleryIndex];
  let nextIdx = state.currentSlideIndex + direction;
  if (nextIdx >= gallery.length) nextIdx = 0;
  if (nextIdx < 0) nextIdx = gallery.length - 1;

  state.currentSlideIndex = nextIdx;
  elementRef.dataset.slideIndex = String(nextIdx);
  state.slideRequestId = (state.slideRequestId || 0) + 1;
  const reqId = state.slideRequestId;

  // Stop the previous video immediately (blur/loading still shows the old frame)
  pauseBoxVideos(elementRef);

  if (!state.isMuted && !state.isMobile && !isAutoSkip) {
    skipSound.currentTime = 0;
    skipSound.play().catch(() => {});
  }

  if (!isAutoSkip && !state.isMobile) {
    triggerScaleHint(direction === 1);
  }

  if (!isAutoSkip) {
    if (state.loaderTimeout) clearTimeout(state.loaderTimeout);
    const existingLoader = state.zoomedElement.querySelector(".slide-loader");
    if (existingLoader) existingLoader.remove();
    // Blur the current frame in place while the next slide loads
    state.zoomedElement.classList.add("loading-active");
    state.loaderTimeout = setTimeout(() => {
      if (reqId !== state.slideRequestId) return;
      if (!state.zoomedElement?.classList.contains("loading-active")) return;
      if (state.zoomedElement.querySelector(".slide-loader")) return;
      const loader = document.createElement("div");
      loader.className = "slide-loader";
      loader.innerHTML = `
        <div class="loading-rect"></div>
        <div class="loading-rect"></div>
        <div class="loading-rect"></div>
        <div class="loading-rect"></div>
      `;
      state.zoomedElement.appendChild(loader);
      refreshLoaderScale(state.zoomedElement);
    }, 300);
  }

  loadMedia(
    gallery[nextIdx],
    state.zoomedElement,
    (newEl) => {
      if (reqId !== state.slideRequestId || state.zoomedElement !== elementRef) {
        if (newEl.tagName === "VIDEO") {
          try {
            newEl.pause();
            newEl.removeAttribute("src");
            newEl.load();
          } catch (err) {}
        }
        newEl.remove();
        return;
      }
      if (state.loaderTimeout) clearTimeout(state.loaderTimeout);
      const loader = state.zoomedElement.querySelector(".slide-loader");
      if (loader) loader.remove();
      state.zoomedElement.classList.remove("loading-active");
      state.zoomedElement.querySelectorAll(".slide-image").forEach((el) => {
        if (el === newEl) return;
        if (el.tagName === "VIDEO") {
          try {
            el.pause();
            el.removeAttribute("src");
            el.load();
          } catch (err) {}
        }
        el.remove();
      });
      preloadNeighbors(state.currentGalleryIndex, nextIdx);
    },
    () => {
      // Only auto-skip missing slides while still on this open project
      if (
        reqId === state.slideRequestId &&
        state.zoomedElement === elementRef
      ) {
        changeSlide(direction, true);
      }
    },
  );
}

function zoomOut(options = {}) {
  const { onComplete } = options;

  if (!state.isMobile && !state.isMuted) {
    const s = new Audio("sounds/swoosh.mp3");
    s.volume = 1.0;
    s.playbackRate = 1.8;
    s.play().catch(() => {});
  }

  hideSwipeHint();
  clearTrailBurstParticles();
  clearNeighborRails();
  const wasMobileTrail =
    state.isMobile && state.viewMode === "trail" && !state.aboutActive;
  state.isZoomed = false;
  state.isAnimating = false;
  state.accordionMode = false;
  state.zoomedElement = null;
  state.currentSlideIndex = 0;
  state.slideRequestId = (state.slideRequestId || 0) + 1;
  neighborSwitchLock = false;
  resetInfo();
  navScale.style.display = "none";
  resetScaleHintSession();
  document.body.classList.remove("zoomed-active");
  updateViewModeLabel();
  refreshCursorHitCaches();

  const zoomedEl =
    document.querySelector(".trail-image.zoomed") ||
    document.querySelector(".trail-image.neighbor-sideways");

  if (wasMobileTrail && zoomedEl) {
    unmountEmbed(zoomedEl);
    restoreProjectThumbnail(zoomedEl);

    const originX = parseFloat(zoomedEl.dataset.originX);
    const originY = parseFloat(zoomedEl.dataset.originY);

    zoomedEl.classList.remove(
      "loading-active",
      "zoomed",
      "neighbor-sideways",
      "is-closing",
      "is-opening",
      "slide-swapping",
    );
    zoomedEl.style.removeProperty("--tx");
    zoomedEl.style.removeProperty("--ty");
    zoomedEl.style.removeProperty("--target-scale");

    if (!Number.isNaN(originX) && !Number.isNaN(originY)) {
      zoomedEl.style.left = `${originX}px`;
      zoomedEl.style.top = `${originY}px`;
    }

    // Keep siblings hidden until the open project has returned, then reveal
    setTimeout(() => {
      document.querySelectorAll(".trail-image.faded").forEach((el) => {
        el.classList.remove("faded");
      });
      reloadVisibleThumbnails();
      onComplete?.();
    }, 550);
    return;
  }

  if (zoomedEl) {
    unmountEmbed(zoomedEl);
    zoomedEl.classList.remove(
      "loading-active",
      "zoomed",
      "neighbor-sideways",
      "is-closing",
      "is-opening",
      "slide-swapping",
    );
    zoomedEl.style.removeProperty("--tx");
    zoomedEl.style.removeProperty("--ty");
    setTimeout(() => {
      if (zoomedEl) zoomedEl.style.removeProperty("--target-scale");
    }, 500);
  }

  document
    .querySelectorAll(".trail-image.faded")
    .forEach((el) => el.remove());

  setTimeout(() => {
    if (zoomedEl) zoomedEl.remove();
    document.querySelectorAll(".trail-image").forEach((img) => img.remove());

    if (onComplete) {
      // Ticker reopen owns the next view — don't flash grid/trail underneath
      state.count = 0;
      state.hasMoved = false;
      state.lastX = 0;
      state.lastY = 0;
      onComplete();
      return;
    }

    if (state.viewMode === "grid") {
      if (gridView) gridView.classList.add("active");
      if (helperText) helperText.style.opacity = "0";
    } else if (state.isMobile) {
      spawnMobileProjects();
    } else {
      state.count = 0;
      state.hasMoved = false;
      state.lastX = 0;
      state.lastY = 0;
      updateHelperText();
    }
  }, 550);
}

document.body.classList.add(
  state.viewMode === "grid" ? "view-grid" : "view-trail",
);
updateViewModeLabel();

/** Decorative glyphs between project names on the edge marquees. */
const EDGE_TICKER_DECOS = ["₊", "˚", "⊹", "⋆", "𓂃", "｡"];

/** Always a multi-glyph combo from the deco set (never a single icon). */
function randomEdgeDeco() {
  const count = 2 + Math.floor(Math.random() * 3); // 2–4 icons
  let out = "";
  for (let i = 0; i < count; i++) {
    out += EDGE_TICKER_DECOS[Math.floor(Math.random() * EDGE_TICKER_DECOS.length)];
  }
  return out;
}

/** Edge marquees: cycle every project name, duplicated for a seamless loop. */
function initEdgeTickers() {
  const sequence = PROJECTS.map((p, index) => ({
    name: p.name,
    index,
    deco: randomEdgeDeco(),
  })).filter((entry) => entry.name);
  if (!sequence.length) return;

  const appendProjectItem = (group, { name, index, deco }) => {
    const item = document.createElement("button");
    item.type = "button";
    item.className = "edge-ticker-item";
    item.dataset.galleryIndex = String(index);
    item.setAttribute("aria-label", `Open ${name}`);
    const nameEl = document.createElement("span");
    nameEl.className = "edge-ticker-name";
    nameEl.textContent = name;
    item.appendChild(nameEl);
    const decoEl = document.createElement("span");
    decoEl.className = "edge-ticker-deco";
    decoEl.setAttribute("aria-hidden", "true");
    decoEl.textContent = deco;
    item.appendChild(decoEl);
    item.addEventListener("click", (e) => {
      e.preventDefault();
      e.stopPropagation();
      openFromEdgeTicker(index);
    });
    group.appendChild(item);
  };

  /** Deco icons filling the gap between projects and the collab promo */
  const appendDecoRun = (parent, count = 7) => {
    const run = document.createElement("span");
    run.className = "edge-ticker-deco-run";
    run.setAttribute("aria-hidden", "true");
    for (let i = 0; i < count; i++) {
      const deco = document.createElement("span");
      deco.className = "edge-ticker-deco";
      deco.textContent = randomEdgeDeco();
      run.appendChild(deco);
    }
    parent.appendChild(run);
  };

  /** Promo between project runs, with icon runs on both sides */
  const appendPauseWithPromo = (group) => {
    const pause = document.createElement("div");
    pause.className = "edge-ticker-pause";
    pause.setAttribute("aria-hidden", "false");

    appendDecoRun(pause, 7);

    const promo = document.createElement("span");
    promo.className = "edge-ticker-promo";

    const label = document.createElement("span");
    label.className = "edge-ticker-promo-label";
    label.textContent = "always open for collaborations —";

    const link = document.createElement("a");
    link.className = "edge-ticker-insta";
    link.href = "https://www.instagram.com/anologii/";
    link.target = "_blank";
    link.rel = "noopener noreferrer";
    link.textContent = "insta";
    link.setAttribute("aria-label", "Open Instagram @anologii");

    promo.append(label, document.createTextNode(" "), link);
    pause.appendChild(promo);
    appendDecoRun(pause, 7);
    group.appendChild(pause);
  };

  const fillTrack = (track) => {
    if (!track) return;
    track.innerHTML = "";
    // Two identical groups so -50% translate loops seamlessly
    for (let g = 0; g < 2; g++) {
      const group = document.createElement("div");
      group.className = "edge-ticker-group";
      for (const entry of sequence) {
        appendProjectItem(group, entry);
      }
      appendPauseWithPromo(group);
      track.appendChild(group);
    }
  };

  fillTrack(document.querySelector("#edge-ticker-top .edge-ticker-track"));
  fillTrack(document.querySelector("#edge-ticker-bottom .edge-ticker-track"));
}

initEdgeTickers();
window.__refreshNeonNodes?.();
