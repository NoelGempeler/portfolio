/**
 * About-page alternative to the GLB scan:
 * 7-cube snake that follows the pointer in X/Y/Z.
 * Top of screen = far on Z, bottom = near.
 * Cursor is the invisible lead; all 7 cubes trail behind it (head = nearest).
 *
 * Head: front face photo + left/right ear photos on the sides.
 * Optional FACE_ATLAS_ENABLED: each cube gets 1/7 of a body atlas later.
 */

import * as THREE from "https://unpkg.com/three@0.170.0/build/three.module.js";

export const ABOUT_FACE_URL = "bilder/snake-face.jpg?v=2";
export const ABOUT_EAR_RIGHT_URL = "bilder/snake-ear-right.png";
export const ABOUT_EAR_LEFT_URL = "bilder/snake-ear-left.png";
export const ABOUT_TOP_URL = "bilder/snake-top.png";
export const ABOUT_BODY_URL = "bilder/snake-body.png";
export const ABOUT_BODY_RIGHT_URL = "bilder/snake-body-right.png";
export const ABOUT_BODY_LEFT_URL = "bilder/snake-body-left.png";
export const ABOUT_BODY_BACK_URL = "bilder/snake-body-back.png";
/** Set true when a full face/body atlas should drive every cube */
export const FACE_ATLAS_ENABLED = false;
/** BoxGeometry: +X right, -X left, +Y top, -Y bottom, +Z front, -Z back */
const HEAD_RIGHT_FACE = 0;
const HEAD_LEFT_FACE = 1;
const HEAD_TOP_FACE = 2;
const HEAD_FRONT_FACE = 4;
const HEAD_BACK_FACE = 5;

const SEGMENT_COUNT = 1;
const CUBE_SIZE = 0.85;
const SPACING = CUBE_SIZE;
const HEAD_FOLLOW = 0.38;
const BODY_FOLLOW = 0.32;
const _away = new THREE.Vector3();
const _cursor = new THREE.Vector3();
const _lead = new THREE.Vector3();
const _orbit = new THREE.Vector3();
/** Visible + size in CSS px — same on every viewport, no depth scaling */
const CURSOR_TARGET_CSS_PX = 25;
/** Painted + fills about this fraction of the sprite quad */
const CURSOR_GLYPH_FILL = 0.375;
const CURSOR_TEX_SIZE = 1024;

/** World Z: top = further away, bottom = nearer (steeper depth ramp) */
const Z_FAR = -6.2;
const Z_NEAR = 5.1;
const X_SPAN = 4.2;
const Y_SPAN = 2.35;
/** Half-cube clearance from chrome rules (nav / caption / side inset) */
const BORDER_PAD_PX = 22;
/** Matches nav / about caption horizontal padding */
const SIDE_INSET_PX = 5;

let renderer = null;
let scene = null;
let camera = null;
let cubes = [];
/** @type {THREE.Vector3[]} */
let targets = [];
let raf = 0;
let running = false;
let hostEl = null;
let pointerX = 0.5;
let pointerY = 0.5;
let faceTexture = null;
let earRightTexture = null;
let earLeftTexture = null;
let topTexture = null;
let bodyTexture = null;
let bodyRightTexture = null;
let bodyLeftTexture = null;
let bodyBackTexture = null;
/** @type {THREE.MeshStandardMaterial[]} */
let materials = [];
/** @type {THREE.MeshStandardMaterial[] | null} */
let headMats = null;
/** @type {THREE.MeshStandardMaterial[] | null} */
let bodyMats = null;
/** @type {THREE.MeshStandardMaterial | null} */
let headFaceMat = null;
/** @type {THREE.MeshStandardMaterial | null} */
let headRightMat = null;
/** @type {THREE.MeshStandardMaterial | null} */
let headLeftMat = null;
/** @type {THREE.MeshStandardMaterial | null} */
let headTopMat = null;
/** @type {THREE.MeshStandardMaterial | null} */
let headBackMat = null;
/** @type {THREE.MeshStandardMaterial | null} */
let bodyFrontMat = null;
/** @type {THREE.MeshStandardMaterial | null} */
let bodyRightMat = null;
/** @type {THREE.MeshStandardMaterial | null} */
let bodyLeftMat = null;
/** @type {THREE.MeshStandardMaterial | null} */
let bodyBackMat = null;
/** @type {THREE.Sprite | null} */
let cursorSprite = null;
let cursorTexture = null;
let cursorGlyphColor = "#39ff14";

let lastTickMs = 0;
let prevPointerX = 0.5;
let prevPointerY = 0.55;

function preferSnakeMode() {
  const q = new URLSearchParams(window.location.search);
  if (q.get("about") === "scan") return false;
  if (q.get("about") === "snake" || q.get("snake") === "1") return true;
  if (window.__ABOUT_3D_MODE === "scan") return false;
  if (window.__ABOUT_3D_MODE === "snake") return true;
  // Default About visual is the GLB scan; cube stays available via ?about=snake
  return false;
}

export function isAboutSnakeMode() {
  return preferSnakeMode();
}

/**
 * Playfield in host-normalized 0..1 coords.
 * Top  = nav bottom border (text bar) — not the top marquee
 * Bottom = footer/caption top border (bio text line) — not the bottom marquee
 * Left/right = same 5px inset as nav / caption
 */
function getPlayfield() {
  if (!hostEl) {
    return { left: 0.02, right: 0.98, top: 0.1, bottom: 0.85 };
  }
  const host = hostEl.getBoundingClientRect();
  const w = Math.max(1, host.width);
  const h = Math.max(1, host.height);
  const nav = document.querySelector("nav");
  const footer = document.querySelector("footer");

  const topPx =
    (nav?.getBoundingClientRect().bottom ?? host.top) - host.top + BORDER_PAD_PX;
  const botPx =
    (footer?.getBoundingClientRect().top ?? host.bottom) -
    host.top -
    BORDER_PAD_PX;
  const leftPx = SIDE_INSET_PX + BORDER_PAD_PX * 0.35;
  const rightPx = w - SIDE_INSET_PX - BORDER_PAD_PX * 0.35;

  const top = THREE.MathUtils.clamp(topPx / h, 0, 0.4);
  const bottom = THREE.MathUtils.clamp(
    Math.max(top + 0.12, botPx / h),
    top + 0.12,
    1,
  );
  const left = THREE.MathUtils.clamp(leftPx / w, 0, 0.2);
  const right = THREE.MathUtils.clamp(Math.max(left + 0.2, rightPx / w), left + 0.2, 1);
  return { left, right, top, bottom };
}

const _ndc = new THREE.Vector3();
const _dir = new THREE.Vector3();

function screenNormToWorldOnZ(nx, ny, z) {
  if (!camera) {
    return new THREE.Vector3(
      (nx - 0.5) * 2 * X_SPAN,
      (0.5 - ny) * 2 * Y_SPAN,
      z,
    );
  }
  _ndc.set(nx * 2 - 1, -(ny * 2 - 1), 0.5).unproject(camera);
  _dir.copy(_ndc).sub(camera.position);
  if (Math.abs(_dir.z) < 1e-5) {
    return new THREE.Vector3(0, 0, z);
  }
  const dist = (z - camera.position.z) / _dir.z;
  return camera.position.clone().addScaledVector(_dir, dist);
}

/** Free pointer → world (full viewport, for the + cursor) */
function mouseToWorldFree(nx, ny) {
  const nxC = THREE.MathUtils.clamp(nx, 0, 1);
  const nyC = THREE.MathUtils.clamp(ny, 0, 1);
  const z = THREE.MathUtils.lerp(Z_FAR, Z_NEAR, nyC);
  return screenNormToWorldOnZ(nxC, nyC, z);
}

/** Clamped to chrome playfield → world (snake stays in-bounds) */
function mouseToWorld(nx, ny) {
  const field = getPlayfield();
  const nxC = THREE.MathUtils.clamp(nx, field.left, field.right);
  const nyC = THREE.MathUtils.clamp(ny, field.top, field.bottom);
  const t =
    (nyC - field.top) / Math.max(1e-4, field.bottom - field.top);
  const z = THREE.MathUtils.lerp(Z_FAR, Z_NEAR, t);
  return screenNormToWorldOnZ(nxC, nyC, z);
}

function clampTargetToPlayfield(v) {
  const field = getPlayfield();
  const z = v.z;
  const corners = [
    screenNormToWorldOnZ(field.left, field.top, z),
    screenNormToWorldOnZ(field.right, field.top, z),
    screenNormToWorldOnZ(field.left, field.bottom, z),
    screenNormToWorldOnZ(field.right, field.bottom, z),
  ];
  let minX = Infinity;
  let maxX = -Infinity;
  let minY = Infinity;
  let maxY = -Infinity;
  for (const c of corners) {
    minX = Math.min(minX, c.x);
    maxX = Math.max(maxX, c.x);
    minY = Math.min(minY, c.y);
    maxY = Math.max(maxY, c.y);
  }
  v.x = THREE.MathUtils.clamp(v.x, minX, maxX);
  v.y = THREE.MathUtils.clamp(v.y, minY, maxY);
  return v;
}

function makePlaceholderMaterial(_index) {
  // Unlit white — no shading gray on empty faces
  return new THREE.MeshBasicMaterial({
    color: 0xffffff,
  });
}

function paintCursorTexture(hex = cursorGlyphColor) {
  cursorGlyphColor = hex || "#39ff14";
  const size = CURSOR_TEX_SIZE;
  const canvas = document.createElement("canvas");
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext("2d");
  ctx.clearRect(0, 0, size, size);
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = "high";
  ctx.fillStyle = cursorGlyphColor;
  ctx.font = `700 ${Math.round(size * 0.72)}px "Programme", sans-serif`;
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.fillText("+", size / 2, size / 2 + size * 0.02);
  if (!cursorTexture) {
    cursorTexture = new THREE.CanvasTexture(canvas);
    cursorTexture.colorSpace = THREE.SRGBColorSpace;
    cursorTexture.generateMipmaps = true;
    cursorTexture.minFilter = THREE.LinearMipmapLinearFilter;
    cursorTexture.magFilter = THREE.LinearFilter;
    cursorTexture.anisotropy = renderer
      ? renderer.capabilities.getMaxAnisotropy()
      : 8;
  } else {
    cursorTexture.image = canvas;
    cursorTexture.needsUpdate = true;
  }
  return cursorTexture;
}

function syncCursorGlyphColor() {
  const hex = window.__aboutSnakeCursorColor;
  if (typeof hex === "string" && hex && hex !== cursorGlyphColor) {
    paintCursorTexture(hex);
    if (cursorSprite?.material) {
      cursorSprite.material.map = cursorTexture;
      cursorSprite.material.needsUpdate = true;
    }
  }
}

function ensureCursorSprite() {
  if (cursorSprite || !scene) return;
  const map = paintCursorTexture(cursorGlyphColor);
  const mat = new THREE.SpriteMaterial({
    map,
    transparent: true,
    depthTest: true,
    depthWrite: false,
    sizeAttenuation: false,
  });
  cursorSprite = new THREE.Sprite(mat);
  syncCursorSpriteScale();
  cursorSprite.renderOrder = 1;
  scene.add(cursorSprite);
}

function syncCursorSpriteScale() {
  if (!cursorSprite || !camera) return;
  const h = Math.max(1, hostEl?.clientHeight || window.innerHeight);
  const projY = camera.projectionMatrix.elements[5] || 1;
  const scale =
    (CURSOR_TARGET_CSS_PX * 2) / (projY * h * CURSOR_GLYPH_FILL);
  cursorSprite.scale.set(scale, scale, 1);
}

function updateCursorSprite() {
  if (!cursorSprite || !camera) return;
  syncCursorGlyphColor();
  if (cursorSprite.material) {
    cursorSprite.material.depthTest = true;
    cursorSprite.renderOrder = 1;
  }

  // Keep + on the view ray under the mouse, with a clear front/behind vs head
  _ndc.set(pointerX * 2 - 1, -(pointerY * 2 - 1), 0.5).unproject(camera);
  _dir.copy(_ndc).sub(camera.position);
  if (_dir.lengthSq() < 1e-10) {
    cursorSprite.position.copy(_cursor);
    cursorSprite.visible = true;
    return;
  }
  _dir.normalize();

  let dist = Math.max(0.5, camera.position.distanceTo(_cursor));
  const head = cubes[0];
  if (head) {
    const headDist = camera.position.distanceTo(head.position);
    const clear = CUBE_SIZE * 0.65;
    // Natural depth nearer than head → sit clearly in front; else clearly behind
    if (dist <= headDist) dist = Math.min(dist, headDist - clear);
    else dist = Math.max(dist, headDist + clear);
    dist = Math.max(0.5, dist);
  }

  cursorSprite.position.copy(camera.position).addScaledVector(_dir, dist);
  cursorSprite.visible = true;
}

function prepareFaceTexture(tex) {
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = THREE.ClampToEdgeWrapping;
  tex.wrapT = THREE.ClampToEdgeWrapping;
  tex.needsUpdate = true;
  return tex;
}

/** Blur a cube-face photo so every mapped side is soft. */
function blurFaceTexture(tex) {
  const img = tex?.image;
  const w = img?.naturalWidth || img?.width || 0;
  const h = img?.naturalHeight || img?.height || 0;
  if (!w || !h) return prepareFaceTexture(tex);

  const radius = Math.max(14, Math.round(Math.min(w, h) * 0.055));
  const canvas = document.createElement("canvas");
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext("2d");
  const pad = radius * 2;
  ctx.filter = `blur(${radius}px)`;
  ctx.drawImage(img, -pad, -pad, w + pad * 2, h + pad * 2);

  const blurred = new THREE.CanvasTexture(canvas);
  prepareFaceTexture(blurred);
  tex.dispose();
  return blurred;
}

function applyHeadMappedMat(mat, map) {
  if (!mat || !map) return;
  mat.map = map;
  mat.color.set(0xffffff);
  mat.needsUpdate = true;
}

function applyHeadPhotos() {
  applyHeadMappedMat(headFaceMat, faceTexture);
  applyHeadMappedMat(headRightMat, earRightTexture);
  applyHeadMappedMat(headLeftMat, earLeftTexture);
  applyHeadMappedMat(headTopMat, topTexture);
  applyHeadMappedMat(headBackMat, topTexture);
  applyHeadMappedMat(bodyFrontMat, bodyTexture);
  applyHeadMappedMat(bodyRightMat, bodyRightTexture);
  applyHeadMappedMat(bodyLeftMat, bodyLeftTexture);
  applyHeadMappedMat(bodyBackMat, bodyBackTexture);
}

function applyFaceAtlasToMaterials() {
  if (!faceTexture || !cubes.length) return;
  prepareFaceTexture(faceTexture);

  for (let i = 0; i < cubes.length; i++) {
    const mesh = cubes[i];
    const mats = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
    const map = faceTexture.clone();
    prepareFaceTexture(map);
    map.repeat.set(1, 1 / SEGMENT_COUNT);
    map.offset.set(0, 1 - (i + 1) / SEGMENT_COUNT);
    map.needsUpdate = true;
    for (const mat of mats) {
      mat.map = map;
      mat.color.set(0xffffff);
      mat.needsUpdate = true;
    }
  }
}

function loadHeadTexture(url, onLoad) {
  const loader = new THREE.TextureLoader();
  loader.load(
    url,
    (tex) => onLoad(blurFaceTexture(tex)),
    undefined,
    () => {
      /* keep placeholder if missing */
    },
  );
}

function loadFaceTexture() {
  loadHeadTexture(ABOUT_FACE_URL, (tex) => {
    faceTexture = tex;
    if (FACE_ATLAS_ENABLED) applyFaceAtlasToMaterials();
    else applyHeadPhotos();
  });
  loadHeadTexture(ABOUT_EAR_RIGHT_URL, (tex) => {
    earRightTexture = tex;
    applyHeadPhotos();
  });
  loadHeadTexture(ABOUT_EAR_LEFT_URL, (tex) => {
    earLeftTexture = tex;
    applyHeadPhotos();
  });
  loadHeadTexture(ABOUT_TOP_URL, (tex) => {
    topTexture = tex;
    applyHeadPhotos();
  });
  loadHeadTexture(ABOUT_BODY_URL, (tex) => {
    bodyTexture = tex;
    applyHeadPhotos();
  });
  loadHeadTexture(ABOUT_BODY_RIGHT_URL, (tex) => {
    bodyRightTexture = tex;
    applyHeadPhotos();
  });
  loadHeadTexture(ABOUT_BODY_LEFT_URL, (tex) => {
    bodyLeftTexture = tex;
    applyHeadPhotos();
  });
  loadHeadTexture(ABOUT_BODY_BACK_URL, (tex) => {
    bodyBackTexture = tex;
    applyHeadPhotos();
  });
}

/** Public hook — swap head face / optional full atlas */
export function setAboutFaceTexture(url = ABOUT_FACE_URL, atlas = FACE_ATLAS_ENABLED) {
  if (!url) {
    if (headFaceMat?.map) {
      headFaceMat.map = null;
      headFaceMat.needsUpdate = true;
    }
    return;
  }
  loadHeadTexture(url, (tex) => {
    faceTexture = tex;
    if (atlas) applyFaceAtlasToMaterials();
    else applyHeadPhotos();
  });
}

function ensureScene(host) {
  if (renderer) return;

  hostEl = host;
  const w = host.clientWidth || window.innerWidth;
  const h = host.clientHeight || window.innerHeight;

  renderer = new THREE.WebGLRenderer({
    antialias: true,
    alpha: true,
    powerPreference: "high-performance",
  });
  renderer.setPixelRatio(Math.min(2, window.devicePixelRatio || 1));
  renderer.setSize(w, h, false);
  renderer.setClearColor(0xffffff, 0);
  renderer.domElement.style.display = "block";
  renderer.domElement.style.width = "100%";
  renderer.domElement.style.height = "100%";
  renderer.domElement.style.cursor = "none";
  host.appendChild(renderer.domElement);

  scene = new THREE.Scene();
  camera = new THREE.PerspectiveCamera(36, w / Math.max(1, h), 0.1, 80);
  camera.position.set(0, 0.2, 9.5);
  camera.lookAt(0, 0, 0);

  const ambient = new THREE.AmbientLight(0xffffff, 0.85);
  scene.add(ambient);
  const key = new THREE.DirectionalLight(0xffffff, 0.65);
  key.position.set(2.5, 4, 6);
  scene.add(key);
  const fill = new THREE.DirectionalLight(0xe8eef8, 0.35);
  fill.position.set(-3, -1, 2);
  scene.add(fill);

  const geo = new THREE.BoxGeometry(CUBE_SIZE, CUBE_SIZE, CUBE_SIZE);
  cubes = [];
  targets = [];
  materials = [];
  headMats = null;
  headFaceMat = null;
  headRightMat = null;
  headLeftMat = null;
  headTopMat = null;
  headBackMat = null;
  bodyMats = null;
  bodyFrontMat = null;
  bodyRightMat = null;
  bodyLeftMat = null;
  bodyBackMat = null;
  const start = mouseToWorld(0.5, 0.55);
  for (let i = 0; i < SEGMENT_COUNT; i++) {
    let mesh;
    if (i === 0) {
      // Head — face on +Z, ears on ±X, hair on +Y and back; unused faces white
      headMats = [];
      for (let f = 0; f < 6; f++) {
        const mat = makePlaceholderMaterial(0);
        headMats.push(mat);
        materials.push(mat);
      }
      headFaceMat = headMats[HEAD_FRONT_FACE];
      headRightMat = headMats[HEAD_RIGHT_FACE];
      headLeftMat = headMats[HEAD_LEFT_FACE];
      headTopMat = headMats[HEAD_TOP_FACE];
      headBackMat = headMats[HEAD_BACK_FACE];
      mesh = new THREE.Mesh(geo, headMats);
    } else if (i === 1) {
      // Body — front / right / left / back photos; top+bottom white
      bodyMats = [];
      for (let f = 0; f < 6; f++) {
        const mat = makePlaceholderMaterial(1);
        bodyMats.push(mat);
        materials.push(mat);
      }
      bodyFrontMat = bodyMats[HEAD_FRONT_FACE];
      bodyRightMat = bodyMats[HEAD_RIGHT_FACE];
      bodyLeftMat = bodyMats[HEAD_LEFT_FACE];
      bodyBackMat = bodyMats[HEAD_BACK_FACE];
      mesh = new THREE.Mesh(geo, bodyMats);
    } else {
      const mat = makePlaceholderMaterial(i);
      materials.push(mat);
      mesh = new THREE.Mesh(geo, mat);
    }
    // Body trails behind the head (snake)
    mesh.position.copy(start).add(new THREE.Vector3(0, 0, -i * SPACING));
    mesh.userData.segmentIndex = i;
    mesh.userData.isHead = i === 0;
    scene.add(mesh);
    cubes.push(mesh);
    targets.push(mesh.position.clone());
  }

  ensureCursorSprite();
  loadFaceTexture();
}

function resize() {
  if (!renderer || !camera || !hostEl) return;
  const w = hostEl.clientWidth || window.innerWidth;
  const h = hostEl.clientHeight || window.innerHeight;
  camera.aspect = w / Math.max(1, h);
  camera.updateProjectionMatrix();
  renderer.setPixelRatio(Math.min(2, window.devicePixelRatio || 1));
  renderer.setSize(w, h, false);
  syncCursorSpriteScale();
}

function onPointer(e) {
  if (!hostEl) return;
  const point = e.touches?.[0] || e.changedTouches?.[0] || e;
  if (!point || !Number.isFinite(point.clientX)) return;
  const rect = hostEl.getBoundingClientRect();
  const w = Math.max(1, rect.width);
  const h = Math.max(1, rect.height);
  // Full viewport — cursor stays free; snake lead is clamped separately
  pointerX = THREE.MathUtils.clamp((point.clientX - rect.left) / w, 0, 1);
  pointerY = THREE.MathUtils.clamp((point.clientY - rect.top) / h, 0, 1);
}

function followBehind(follower, leader, follow, gap) {
  _away.subVectors(follower, leader);
  if (_away.lengthSq() < 1e-8) _away.set(0, 0, -1);
  _away.setLength(gap);
  _orbit.copy(leader).add(_away);
  clampTargetToPlayfield(_orbit);
  // Lerp toward the trail slot — low follow = struggles to catch up
  follower.lerp(_orbit, follow);
}

function tick() {
  if (!running || !renderer) return;
  raf = requestAnimationFrame(tick);

  lastTickMs = performance.now();
  prevPointerX = pointerX;
  prevPointerY = pointerY;

  // + free everywhere; snake lead stays in the playfield
  _cursor.copy(mouseToWorldFree(pointerX, pointerY));
  _lead.copy(mouseToWorld(pointerX, pointerY));
  clampTargetToPlayfield(_lead);

  // Classic snail trail — fixed follow + fixed gap
  followBehind(targets[0], _lead, HEAD_FOLLOW, SPACING);
  for (let i = 1; i < SEGMENT_COUNT; i++) {
    followBehind(targets[i], targets[i - 1], BODY_FOLLOW, SPACING);
  }

  for (let i = 0; i < SEGMENT_COUNT; i++) {
    const mesh = cubes[i];
    mesh.position.copy(targets[i]);
    const aim = i === 0 ? _lead : targets[i - 1];
    if (aim.distanceToSquared(mesh.position) > 1e-6) mesh.lookAt(aim);
  }

  updateCursorSprite();
  renderer.render(scene, camera);
}

export function startAboutSnake(host) {
  if (!host) return;
  ensureScene(host);
  // Above about UI; DOM cursor is hidden — in-scene + uses real depth vs cubes
  host.classList.add("about-snake-overlay");
  document.body.classList.add("about-snake-cursor-3d");
  if (host.parentElement !== document.body) {
    document.body.appendChild(host);
  }
  host.hidden = false;
  host.setAttribute("aria-hidden", "false");
  resize();
  pointerX = 0.5;
  pointerY = 0.55;
  prevPointerX = pointerX;
  prevPointerY = pointerY;
  lastTickMs = 0;
  const home = mouseToWorld(pointerX, pointerY);
  _cursor.copy(home);
  // Head + body trailing behind like a snake
  for (let i = 0; i < SEGMENT_COUNT; i++) {
    targets[i].copy(home).add(new THREE.Vector3(0, 0, -(i + 1) * SPACING));
    cubes[i].position.copy(targets[i]);
  }
  updateCursorSprite();
  if (running) return;
  running = true;
  window.addEventListener("pointermove", onPointer, { passive: true });
  window.addEventListener("touchmove", onPointer, { passive: true });
  window.addEventListener("resize", resize);
  tick();
}

export function stopAboutSnake() {
  running = false;
  if (raf) cancelAnimationFrame(raf);
  raf = 0;
  lastTickMs = 0;
  window.removeEventListener("pointermove", onPointer);
  window.removeEventListener("touchmove", onPointer);
  window.removeEventListener("resize", resize);
  document.body.classList.remove("about-snake-cursor-3d");
  if (hostEl) {
    hostEl.hidden = true;
    hostEl.setAttribute("aria-hidden", "true");
    hostEl.classList.remove("about-snake-overlay");
    hostEl.style.zIndex = "";
    const blend = document.querySelector("#about-page .about-blend");
    if (blend && hostEl.parentElement !== blend) blend.appendChild(hostEl);
  }
}

export function disposeAboutSnake() {
  stopAboutSnake();
  if (!renderer) return;
  materials.forEach((m) => {
    if (m.map && m.map !== faceTexture) m.map.dispose();
    m.dispose();
  });
  cubes[0]?.geometry?.dispose();
  if (faceTexture) faceTexture.dispose();
  if (earRightTexture) earRightTexture.dispose();
  if (earLeftTexture) earLeftTexture.dispose();
  if (topTexture) topTexture.dispose();
  if (bodyTexture) bodyTexture.dispose();
  if (bodyRightTexture) bodyRightTexture.dispose();
  if (bodyLeftTexture) bodyLeftTexture.dispose();
  if (bodyBackTexture) bodyBackTexture.dispose();
  if (cursorTexture) cursorTexture.dispose();
  if (cursorSprite) {
    cursorSprite.material?.dispose?.();
    cursorSprite = null;
  }
  cursorTexture = null;
  faceTexture = null;
  earRightTexture = null;
  earLeftTexture = null;
  topTexture = null;
  bodyTexture = null;
  bodyRightTexture = null;
  bodyLeftTexture = null;
  bodyBackTexture = null;
  headMats = null;
  bodyMats = null;
  headFaceMat = null;
  headRightMat = null;
  headLeftMat = null;
  headTopMat = null;
  headBackMat = null;
  bodyFrontMat = null;
  bodyRightMat = null;
  bodyLeftMat = null;
  bodyBackMat = null;
  renderer.dispose();
  renderer.domElement.remove();
  renderer = null;
  scene = null;
  camera = null;
  cubes = [];
  targets = [];
  materials = [];
  hostEl = null;
}

window.__aboutSnake = {
  start: startAboutSnake,
  stop: stopAboutSnake,
  setFace: setAboutFaceTexture,
  isSnakeMode: isAboutSnakeMode,
};
