/**
 * preferans-shuffle.js — Zero-build ES Module Three.js 32-card Preferans shuffle & deal animation
 *
 * iPREF rules compliant:
 *   - 32-card deck (rendered in 1 WebGL draw call via THREE.InstancedMesh)
 *   - Counter-clockwise dealing ("nadesno"): south -> east -> west -> south
 *   - Authentic Preferans talon placement (never first 2 or last 2 cards):
 *       * classic:    5, 5, 5 -> 2 to Talon -> 5, 5, 5
 *       * splitTalon: 5, 5, 5 -> 1 to Talon -> 5 -> 1 to Talon -> 5, 5
 *
 * Features:
 *   - Procedural CanvasTexture card back (navy or crimson crosshatch + rounded ivory border)
 *   - 3 randomized shuffle animations: riffle, overhand, washCut
 *   - Procedural Web Audio engine (shared or standalone AudioContext, zero audio files)
 *   - Dynamic DOM seat targeting via getBoundingClientRect() for phone / tablet / desktop layouts
 *   - Click/key skip (AbortSignal or skipOnInteract) + prefers-reduced-motion fallback
 *   - Full GPU disposal by default (or optional reuseRenderer mode for zero-stutter long matches)
 */
import * as THREE from 'three';

export const SHUFFLE_STYLES = ['riffle', 'overhand', 'washCut'];
export const DEAL_STYLES = ['classic', 'splitTalon'];

const DECK_SIZE = 32;
const CARD_W = 1.0;
const CARD_H = 1.48;
const CARD_T = 0.016;
const CCW_SEATS = ['south', 'east', 'west']; // 0=Ti(Jug) -> 1=Milan(Desno) -> 2=Jovan(Levo)

// ---------------------------------------------------------------------------
// 1. Procedural Card-Back Texture & Shared 2D Data URL (zero external assets)
// ---------------------------------------------------------------------------
const cardBackDataUrlCache = {};

function createCardBackCanvas(theme = 'navy') {
  const w = 512;
  const h = 768;
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d');

  const palette = theme === 'crimson'
    ? {
        bgTop: '#6b1424',
        bgBot: '#3d0914',
        hatch: 'rgba(245, 208, 138, 0.24)',
        hatch2: 'rgba(255, 240, 210, 0.12)',
        gold: '#e0b85c',
        goldSoft: 'rgba(224, 184, 92, 0.55)',
        medallion: '#4d0d1a'
      }
    : {
        bgTop: '#173866',
        bgBot: '#0d2140',
        hatch: 'rgba(186, 216, 255, 0.22)',
        hatch2: 'rgba(224, 184, 92, 0.16)',
        gold: '#d8b45a',
        goldSoft: 'rgba(216, 180, 90, 0.55)',
        medallion: '#112a4d'
      };

  // Warm ivory card stock background (also sampled by thin card side edges)
  ctx.fillStyle = '#f6f3ea';
  ctx.fillRect(0, 0, w, h);

  // Subtle card contour border so individual cards are crisp in a 32-card stack
  ctx.strokeStyle = 'rgba(24, 34, 48, 0.26)';
  ctx.lineWidth = 6;
  ctx.strokeRect(3, 3, w - 6, h - 6);

  // Inner rounded panel
  const pad = 28;
  const rx = 22;
  const px = pad;
  const py = pad;
  const pw = w - pad * 2;
  const ph = h - pad * 2;

  const roundRectPath = (x, y, rw, rh, r) => {
    ctx.beginPath();
    ctx.moveTo(x + r, y);
    ctx.lineTo(x + rw - r, y);
    ctx.quadraticCurveTo(x + rw, y, x + rw, y + r);
    ctx.lineTo(x + rw, y + rh - r);
    ctx.quadraticCurveTo(x + rw, y + rh, x + rw - r, y + rh);
    ctx.lineTo(x + r, y + rh);
    ctx.quadraticCurveTo(x, y + rh, x, y + rh - r);
    ctx.lineTo(x, y + r);
    ctx.quadraticCurveTo(x, y, x + r, y);
    ctx.closePath();
  };

  ctx.save();
  roundRectPath(px, py, pw, ph, rx);
  const grad = ctx.createLinearGradient(0, py, 0, py + ph);
  grad.addColorStop(0, palette.bgTop);
  grad.addColorStop(1, palette.bgBot);
  ctx.fillStyle = grad;
  ctx.fill();
  ctx.clip();

  // Classic diagonal crosshatch lattice
  const step = 22;
  ctx.strokeStyle = palette.hatch;
  ctx.lineWidth = 1.6;
  ctx.beginPath();
  for (let d = -ph; d < pw + ph; d += step) {
    ctx.moveTo(px + d, py);
    ctx.lineTo(px + d - ph, py + ph);
    ctx.moveTo(px + d, py);
    ctx.lineTo(px + d + ph, py + ph);
  }
  ctx.stroke();

  // Secondary finer offset hatch for tactile linen depth
  ctx.strokeStyle = palette.hatch2;
  ctx.lineWidth = 1;
  ctx.beginPath();
  for (let d = -ph + step / 2; d < pw + ph; d += step) {
    ctx.moveTo(px + d, py);
    ctx.lineTo(px + d - ph, py + ph);
    ctx.moveTo(px + d, py);
    ctx.lineTo(px + d + ph, py + ph);
  }
  ctx.stroke();

  // Double ornate gold inner frame
  ctx.strokeStyle = palette.gold;
  ctx.lineWidth = 4;
  roundRectPath(px + 12, py + 12, pw - 24, ph - 24, 14);
  ctx.stroke();

  ctx.strokeStyle = palette.goldSoft;
  ctx.lineWidth = 2;
  roundRectPath(px + 22, py + 22, pw - 44, ph - 44, 10);
  ctx.stroke();

  // Corner diamond flourishes
  const corners = [
    [px + 44, py + 44],
    [px + pw - 44, py + 44],
    [px + 44, py + ph - 44],
    [px + pw - 44, py + ph - 44]
  ];
  ctx.fillStyle = palette.gold;
  for (const [cx, cy] of corners) {
    ctx.beginPath();
    ctx.moveTo(cx, cy - 11);
    ctx.lineTo(cx + 8, cy);
    ctx.lineTo(cx, cy + 11);
    ctx.lineTo(cx - 8, cy);
    ctx.closePath();
    ctx.fill();
  }

  // Center Preferans rosette medallion
  const cx = w / 2;
  const cy = h / 2;
  ctx.beginPath();
  ctx.ellipse(cx, cy, 86, 126, 0, 0, Math.PI * 2);
  ctx.fillStyle = palette.medallion;
  ctx.fill();
  ctx.strokeStyle = palette.gold;
  ctx.lineWidth = 4;
  ctx.stroke();

  ctx.beginPath();
  ctx.ellipse(cx, cy, 72, 110, 0, 0, Math.PI * 2);
  ctx.strokeStyle = palette.goldSoft;
  ctx.lineWidth = 2;
  ctx.stroke();

  // Inner geometric diamond star
  ctx.strokeStyle = palette.gold;
  ctx.lineWidth = 2.5;
  ctx.beginPath();
  ctx.moveTo(cx, cy - 82);
  ctx.lineTo(cx + 46, cy);
  ctx.lineTo(cx, cy + 82);
  ctx.lineTo(cx - 46, cy);
  ctx.closePath();
  ctx.stroke();

  ctx.fillStyle = palette.gold;
  ctx.beginPath();
  ctx.arc(cx, cy, 11, 0, Math.PI * 2);
  ctx.fill();

  ctx.restore();
  return canvas;
}

export function getCardBackDataUrl(theme = 'navy') {
  const key = theme === 'crimson' ? 'crimson' : 'navy';
  if (!cardBackDataUrlCache[key]) {
    cardBackDataUrlCache[key] = createCardBackCanvas(key).toDataURL('image/png');
  }
  return cardBackDataUrlCache[key];
}

function createCardBackTexture(theme = 'navy') {
  const texture = new THREE.CanvasTexture(createCardBackCanvas(theme));
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.needsUpdate = true;
  return texture;
}

// Create a single-group BoxGeometry so InstancedMesh renders in strictly 1 draw call,
// while remapping the 4 thin side faces onto the warm ivory border of the texture.
function createSingleDrawCardGeometry() {
  const geo = new THREE.BoxGeometry(CARD_W, CARD_T, CARD_H);
  const uv = geo.attributes.uv;
  // BoxGeometry face order: +X (0..3), -X (4..7), +Y (8..11), -Y (12..15), +Z (16..19), -Z (20..23)
  const sideVerts = [
    0, 1, 2, 3,
    4, 5, 6, 7,
    16, 17, 18, 19,
    20, 21, 22, 23
  ];
  for (const idx of sideVerts) {
    uv.setXY(idx, 0.025, 0.5); // samples solid warm ivory edge
  }
  uv.needsUpdate = true;
  geo.clearGroups();
  return geo;
}

// ---------------------------------------------------------------------------
// 2. Procedural Web Audio Engine (zero external audio files)
// ---------------------------------------------------------------------------
let sharedInternalAudioCtx = null;
const noiseBufferCache = new WeakMap();

class ShuffleAudioEngine {
  constructor(enabled, externalCtx) {
    this.enabled = enabled !== false;
    this.ctx = null;
    if (!this.enabled) return;

    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC && !externalCtx) {
      this.enabled = false;
      return;
    }
    try {
      if (externalCtx) {
        this.ctx = externalCtx;
      } else {
        if (!sharedInternalAudioCtx) sharedInternalAudioCtx = new AC();
        this.ctx = sharedInternalAudioCtx;
      }
      if (this.ctx.state === 'suspended') {
        this.ctx.resume().catch(() => {});
      }
    } catch (_) {
      this.enabled = false;
      this.ctx = null;
    }
  }

  getNoiseBuffer() {
    if (!this.ctx) return null;
    let buf = noiseBufferCache.get(this.ctx);
    if (!buf) {
      const len = Math.floor(this.ctx.sampleRate * 0.4);
      buf = this.ctx.createBuffer(1, len, this.ctx.sampleRate);
      const data = buf.getChannelData(0);
      for (let i = 0; i < len; i++) data[i] = Math.random() * 2 - 1;
      noiseBufferCache.set(this.ctx, buf);
    }
    return buf;
  }

  // Crisp paper flick for riffle interleaving & overhand drops
  playRiffleClick(intensity = 1.0) {
    if (!this.enabled || !this.ctx || this.ctx.state === 'closed') return;
    try {
      const now = this.ctx.currentTime;
      const src = this.ctx.createBufferSource();
      src.buffer = this.getNoiseBuffer();

      const filter = this.ctx.createBiquadFilter();
      filter.type = 'bandpass';
      filter.frequency.setValueAtTime(2200 + Math.random() * 1400, now);
      filter.Q.setValueAtTime(2.6, now);

      const gain = this.ctx.createGain();
      const peak = 0.095 * Math.min(1.4, Math.max(0.35, intensity));
      gain.gain.setValueAtTime(0.0001, now);
      gain.gain.linearRampToValueAtTime(peak, now + 0.0025);
      gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.022);

      src.connect(filter);
      filter.connect(gain);
      gain.connect(this.ctx.destination);
      src.start(now, Math.random() * 0.25, 0.028);
    } catch (_) {}
  }

  // Soft papery swoosh for packet slides & wash spread
  playWhoosh(durationSec = 0.085, intensity = 1.0) {
    if (!this.enabled || !this.ctx || this.ctx.state === 'closed') return;
    try {
      const now = this.ctx.currentTime;
      const src = this.ctx.createBufferSource();
      src.buffer = this.getNoiseBuffer();

      const filter = this.ctx.createBiquadFilter();
      filter.type = 'bandpass';
      filter.frequency.setValueAtTime(750 + Math.random() * 250, now);
      filter.frequency.exponentialRampToValueAtTime(1750 + Math.random() * 400, now + durationSec * 0.45);
      filter.frequency.exponentialRampToValueAtTime(850, now + durationSec);
      filter.Q.setValueAtTime(1.4, now);

      const gain = this.ctx.createGain();
      const peak = 0.075 * Math.min(1.3, Math.max(0.35, intensity));
      gain.gain.setValueAtTime(0.0001, now);
      gain.gain.linearRampToValueAtTime(peak, now + durationSec * 0.22);
      gain.gain.exponentialRampToValueAtTime(0.0001, now + durationSec);

      src.connect(filter);
      filter.connect(gain);
      gain.connect(this.ctx.destination);
      src.start(now, Math.random() * 0.12, durationSec + 0.02);
    } catch (_) {}
  }

  // Soft felt thud when squaring the deck or completing a cut / bridge snap
  playDeckThud(intensity = 1.0) {
    if (!this.enabled || !this.ctx || this.ctx.state === 'closed') return;
    try {
      const now = this.ctx.currentTime;
      const osc = this.ctx.createOscillator();
      const oscGain = this.ctx.createGain();
      osc.type = 'triangle';
      osc.frequency.setValueAtTime(115, now);
      osc.frequency.exponentialRampToValueAtTime(46, now + 0.065);
      oscGain.gain.setValueAtTime(0.11 * intensity, now);
      oscGain.gain.exponentialRampToValueAtTime(0.0001, now + 0.075);
      osc.connect(oscGain);
      oscGain.connect(this.ctx.destination);
      osc.start(now);
      osc.stop(now + 0.08);

      const src = this.ctx.createBufferSource();
      src.buffer = this.getNoiseBuffer();
      const lp = this.ctx.createBiquadFilter();
      lp.type = 'lowpass';
      lp.frequency.setValueAtTime(680, now);
      const nGain = this.ctx.createGain();
      nGain.gain.setValueAtTime(0.08 * intensity, now);
      nGain.gain.exponentialRampToValueAtTime(0.0001, now + 0.055);
      src.connect(lp);
      lp.connect(nGain);
      nGain.connect(this.ctx.destination);
      src.start(now, Math.random() * 0.2, 0.065);
    } catch (_) {}
  }
}

// ---------------------------------------------------------------------------
// 3. Math, Easing & Counter-Clockwise Preferans Deal Sequences
// ---------------------------------------------------------------------------
const clamp01 = (x) => (x < 0 ? 0 : x > 1 ? 1 : x);
const lerp = (a, b, t) => a + (b - a) * t;
const easeOutCubic = (t) => 1 - Math.pow(1 - t, 3);
const easeInOutCubic = (t) => (t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2);
const easeOutQuint = (t) => 1 - Math.pow(1 - t, 5);

function getCounterClockwiseOrder(dealerSeat) {
  const idx = CCW_SEATS.indexOf(dealerSeat);
  const d = idx >= 0 ? idx : 0;
  // First to receive is right of dealer (counter-clockwise), dealer receives last
  return [CCW_SEATS[(d + 1) % 3], CCW_SEATS[(d + 2) % 3], CCW_SEATS[d]];
}

// Authentic iPREF packet deal plans (never first 2 or last 2 cards to talon!)
function buildDealPlan(dealStyle, dealerSeat) {
  const [p1, p2, p3] = getCounterClockwiseOrder(dealerSeat);
  if (dealStyle === 'splitTalon') {
    // 5 each -> 1 to talon -> 5 to p1 -> 1 to talon -> 5 to p2 -> 5 to p3 (32 cards total)
    return [
      { target: p1, count: 5, wave: 1 },
      { target: p2, count: 5, wave: 1 },
      { target: p3, count: 5, wave: 1 },
      { target: 'talon', count: 1, talonSlot: 0 },
      { target: p1, count: 5, wave: 2 },
      { target: 'talon', count: 1, talonSlot: 1 },
      { target: p2, count: 5, wave: 2 },
      { target: p3, count: 5, wave: 2 }
    ];
  }
  // classic: 5 each -> 2 to center talon -> 5 each (32 cards total)
  return [
    { target: p1, count: 5, wave: 1 },
    { target: p2, count: 5, wave: 1 },
    { target: p3, count: 5, wave: 1 },
    { target: 'talon', count: 2, talonSlot: 0 },
    { target: p1, count: 5, wave: 2 },
    { target: p2, count: 5, wave: 2 },
    { target: p3, count: 5, wave: 2 }
  ];
}

// Project a normalized screen point (nx, ny in [-1, 1]) onto the table plane y = 0
function screenToTableXZ(camera, nx, ny) {
  const vec = new THREE.Vector3(nx, ny, 0.5).unproject(camera);
  const dir = vec.sub(camera.position).normalize();
  if (Math.abs(dir.y) < 1e-5) return { x: 0, z: 0 };
  const t = -camera.position.y / dir.y;
  return {
    x: camera.position.x + dir.x * t,
    z: camera.position.z + dir.z * t
  };
}

function resolveSeatTargets(targetElement, camera, seatElements) {
  const rect = targetElement.getBoundingClientRect();
  const w = Math.max(1, rect.width);
  const h = Math.max(1, rect.height);

  const projectDom = (elOrSel, fallbackNx, fallbackNy) => {
    let el = null;
    if (typeof elOrSel === 'string') {
      el = targetElement.querySelector(elOrSel) || document.querySelector(elOrSel);
    } else if (elOrSel && typeof elOrSel.getBoundingClientRect === 'function') {
      el = elOrSel;
    }
    if (el) {
      const r = el.getBoundingClientRect();
      if (r.width > 0 && r.height > 0) {
        const cx = r.left + r.width * 0.5 - rect.left;
        const cy = r.top + r.height * 0.5 - rect.top;
        const nx = Math.max(-0.84, Math.min(0.84, (cx / w) * 2 - 1));
        const ny = Math.max(-0.82, Math.min(0.82, -((cy / h) * 2 - 1)));
        return screenToTableXZ(camera, nx, ny);
      }
    }
    return screenToTableXZ(camera, fallbackNx, fallbackNy);
  };

  const se = seatElements || {};
  const isCompact = w < 640;
  return {
    south: projectDom(se.south, 0.0, isCompact ? -0.68 : -0.72),
    east: projectDom(se.east, isCompact ? 0.62 : 0.68, isCompact ? 0.50 : 0.44),
    west: projectDom(se.west, isCompact ? -0.62 : -0.68, isCompact ? 0.50 : 0.44),
    talon: projectDom(se.talon, 0.0, 0.04)
  };
}

// ---------------------------------------------------------------------------
// 4. Optional Reusable WebGL Rig (for zero-stutter long matches)
// ---------------------------------------------------------------------------
let cachedRig = null;
let activeRunAbort = null;

function buildRig(cardBackTheme) {
  const renderer = new THREE.WebGLRenderer({
    alpha: true,
    antialias: true,
    powerPreference: 'high-performance',
    depth: true
  });
  renderer.shadowMap.enabled = false;
  renderer.setClearColor(0x000000, 0);
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));

  const canvas = renderer.domElement;
  canvas.style.position = 'absolute';
  canvas.style.inset = '0';
  canvas.style.width = '100%';
  canvas.style.height = '100%';
  canvas.style.pointerEvents = 'none';
  canvas.style.zIndex = '45';
  canvas.style.display = 'block';
  canvas.style.transition = 'opacity 140ms ease-out';

  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(36, 1, 0.1, 80);
  camera.position.set(0, 11.4, 5.2);
  camera.lookAt(0, 0, 0.15);

  // Lightweight 3-point lighting (no shadow maps)
  const hemi = new THREE.HemisphereLight(0xfff9ee, 0x103524, 1.15);
  scene.add(hemi);

  const keyLight = new THREE.DirectionalLight(0xffffff, 1.35);
  keyLight.position.set(-4.5, 13, 6);
  scene.add(keyLight);

  const rimLight = new THREE.DirectionalLight(0xffe7b8, 0.45);
  rimLight.position.set(6, 7, -5);
  scene.add(rimLight);

  const texture = createCardBackTexture(cardBackTheme);
  texture.anisotropy = Math.min(4, renderer.capabilities.getMaxAnisotropy());
  const geometry = createSingleDrawCardGeometry();
  const material = new THREE.MeshStandardMaterial({
    map: texture,
    roughness: 0.48,
    metalness: 0.05
  });

  // All 32 cards in 1 single InstancedMesh -> 1 draw call
  const mesh = new THREE.InstancedMesh(geometry, material, DECK_SIZE);
  mesh.frustumCulled = false;
  mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
  scene.add(mesh);

  return { renderer, canvas, scene, camera, texture, geometry, material, mesh, theme: cardBackTheme };
}

function disposeRig(rig) {
  if (!rig) return;
  try {
    rig.scene.remove(rig.mesh);
    rig.mesh.dispose();
    rig.geometry.dispose();
    rig.material.dispose();
    rig.texture.dispose();
    rig.renderer.dispose();
    if (typeof rig.renderer.forceContextLoss === 'function') {
      rig.renderer.forceContextLoss();
    }
    if (rig.canvas && rig.canvas.parentNode) {
      rig.canvas.parentNode.removeChild(rig.canvas);
    }
  } catch (_) {}
}

export function disposePreferansShuffle() {
  if (activeRunAbort) {
    activeRunAbort();
    activeRunAbort = null;
  }
  if (cachedRig) {
    disposeRig(cachedRig);
    cachedRig = null;
  }
}

// ---------------------------------------------------------------------------
// 5. Main Exported Animation Entry Point
// ---------------------------------------------------------------------------
export async function playPreferansShuffle(targetElement, options = {}) {
  const shuffleStyle = SHUFFLE_STYLES.includes(options.shuffleStyle)
    ? options.shuffleStyle
    : SHUFFLE_STYLES[Math.floor(Math.random() * SHUFFLE_STYLES.length)];

  const dealStyle = DEAL_STYLES.includes(options.dealStyle)
    ? options.dealStyle
    : DEAL_STYLES[Math.floor(Math.random() * DEAL_STYLES.length)];

  const dealerSeat = CCW_SEATS.includes(options.dealerSeat) ? options.dealerSeat : 'south';
  const dealOrder = getCounterClockwiseOrder(dealerSeat);
  const speed = Math.max(0.5, Math.min(3.0, Number(options.speed) || 1.0));
  const cardBackTheme = options.cardBackTheme === 'crimson' ? 'crimson' : 'navy';
  const reuseRenderer = Boolean(options.reuseRenderer);
  const skipOnInteract = options.skipOnInteract !== false;
  const respectReducedMotion = options.respectReducedMotion !== false;

  // Respect prefers-reduced-motion gracefully
  if (
    respectReducedMotion &&
    typeof window !== 'undefined' &&
    window.matchMedia &&
    window.matchMedia('(prefers-reduced-motion: reduce)').matches
  ) {
    if (typeof options.onSouthWave === 'function') {
      options.onSouthWave(1);
      options.onSouthWave(2);
    }
    if (typeof options.onStage === 'function') options.onStage('done');
    return {
      shuffleStyle,
      dealStyle,
      dealerSeat,
      dealOrder,
      skipped: false,
      fallback: true,
      durationMs: 0,
      frameCount: 0,
      avgFrameTimeMs: 0,
      drawCalls: 0
    };
  }

  if (!targetElement) {
    throw new Error('playPreferansShuffle: targetElement is required');
  }

  // Cancel any in-flight shuffle animation cleanly
  if (activeRunAbort) {
    activeRunAbort();
    activeRunAbort = null;
  }

  // Ensure targetElement is a positioning context for the transparent overlay canvas
  const computedPos = window.getComputedStyle(targetElement).position;
  let restoredPosition = false;
  if (computedPos === 'static') {
    targetElement.style.position = 'relative';
    restoredPosition = true;
  }

  let rig = null;
  try {
    if (reuseRenderer) {
      if (cachedRig && cachedRig.theme !== cardBackTheme) {
        disposeRig(cachedRig);
        cachedRig = null;
      }
      if (!cachedRig) cachedRig = buildRig(cardBackTheme);
      rig = cachedRig;
    } else {
      rig = buildRig(cardBackTheme);
    }
  } catch (err) {
    // Graceful WebGL fallback so game flow is never blocked
    if (restoredPosition) targetElement.style.position = '';
    if (typeof options.onSouthWave === 'function') {
      options.onSouthWave(1);
      options.onSouthWave(2);
    }
    if (typeof options.onStage === 'function') options.onStage('done');
    return {
      shuffleStyle,
      dealStyle,
      dealerSeat,
      dealOrder,
      skipped: false,
      fallback: true,
      error: err && err.message ? err.message : 'WebGL unavailable',
      durationMs: 0,
      frameCount: 0,
      avgFrameTimeMs: 0,
      drawCalls: 0
    };
  }

  const { renderer, canvas, scene, camera, mesh } = rig;
  canvas.style.opacity = '1';
  if (canvas.parentNode !== targetElement) {
    targetElement.appendChild(canvas);
  }

  const resize = () => {
    const rect = targetElement.getBoundingClientRect();
    const w = Math.max(1, Math.floor(rect.width));
    const h = Math.max(1, Math.floor(rect.height));
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    renderer.setSize(w, h, false);
    camera.aspect = w / h;
    // Slight camera pullback on narrow portrait screens so all 3 seats fit comfortably
    if (w / h < 0.85) {
      camera.position.set(0, 13.4, 6.2);
    } else {
      camera.position.set(0, 11.4, 5.2);
    }
    camera.lookAt(0, 0, 0.15);
    camera.updateProjectionMatrix();
  };
  resize();

  const targets = resolveSeatTargets(targetElement, camera, options.seatElements);
  // Subtle deck hub shifted slightly toward the active dealer so you feel who is dealing
  const dealerOrigin = targets[dealerSeat] || targets.talon;
  const hubX = lerp(targets.talon.x, dealerOrigin.x, 0.24);
  const hubZ = lerp(targets.talon.z, dealerOrigin.z, 0.24);
  const hubYaw = dealerSeat === 'east' ? -0.32 : dealerSeat === 'west' ? 0.32 : 0;

  const audio = new ShuffleAudioEngine(options.soundEnabled, options.audioContext);

  // Per-card subtle organic variation
  const cardSeeds = Array.from({ length: DECK_SIZE }, (_, i) => ({
    jitterX: (Math.random() - 0.5) * 0.045,
    jitterZ: (Math.random() - 0.5) * 0.045,
    jitterYaw: (Math.random() - 0.5) * 0.08,
    washAngle: (i / DECK_SIZE) * Math.PI * 2 + (Math.random() - 0.5) * 0.35,
    washRadiusX: 1.15 + Math.random() * 1.45,
    washRadiusZ: 0.75 + Math.random() * 1.05,
    washSpin: (Math.random() - 0.5) * 1.6
  }));

  // Build overhand chunks (6–10 cards each, summing to 32)
  const overhandChunks = [];
  {
    let rem = DECK_SIZE;
    let cursor = DECK_SIZE;
    while (rem > 0) {
      const sz = rem <= 10 ? rem : Math.min(rem - 6, 6 + Math.floor(Math.random() * 5));
      cursor -= sz;
      overhandChunks.push({ startIdx: cursor, count: sz });
      rem -= sz;
    }
    // Build final stack order for overhand (first chunk dropped sits at bottom)
    let destCursor = 0;
    for (const ch of overhandChunks) {
      ch.destStart = destCursor;
      destCursor += ch.count;
    }
  }

  // Cut split point for washCut (14–18 cards)
  const cutSplit = 14 + Math.floor(Math.random() * 5);

  // Timing budget (scales cleanly with options.speed)
  const shuffleDurBase = shuffleStyle === 'riffle' ? 920 : shuffleStyle === 'overhand' ? 880 : 960;
  const dealDurBase = 720;
  const holdDurBase = 150;
  const fadeDurBase = 160;

  const shuffleDur = shuffleDurBase / speed;
  const dealDur = dealDurBase / speed;
  const holdDur = holdDurBase / speed;
  const fadeDur = fadeDurBase / speed;
  const totalDur = shuffleDur + dealDur + holdDur + fadeDur;

  // Precompute deal packet schedule (peeling from top of deck: index 31 down to 0)
  const rawPlan = buildDealPlan(dealStyle, dealerSeat);
  const packetStepDur = dealDur / (rawPlan.length + 0.55);
  const packetFlightDur = packetStepDur * 1.55;
  const packets = [];
  let deckCursor = DECK_SIZE;
  const seatCardCounts = { south: 0, east: 0, west: 0, talon: 0 };

  for (let pIdx = 0; pIdx < rawPlan.length; pIdx++) {
    const step = rawPlan[pIdx];
    const startCard = deckCursor - step.count;
    const endCard = deckCursor - 1;
    deckCursor -= step.count;

    const existingAtTarget = seatCardCounts[step.target];
    seatCardCounts[step.target] += step.count;

    packets.push({
      ...step,
      pIdx,
      startCard,
      endCard,
      existingAtTarget,
      startMs: shuffleDur + pIdx * packetStepDur,
      endMs: shuffleDur + pIdx * packetStepDur + packetFlightDur,
      soundFired: false,
      waveFired: false
    });
  }

  // Reusable scratch objects (zero per-frame allocations!)
  const dummy = new THREE.Object3D();
  const cardState = Array.from({ length: DECK_SIZE }, () => ({
    x: hubX, y: 0, z: hubZ, rx: 0, ry: hubYaw, rz: 0
  }));

  // One-shot sound milestones during shuffle
  const soundFlags = {
    split: false,
    riffleCount: 0,
    bridgeSnap: false,
    overhandChunks: new Set(),
    washSwirl: false,
    washGather: false,
    cutLift: false,
    cutDrop: false,
    squareThud: false
  };

  let stageNotified = '';
  const notifyStage = (stage) => {
    if (stageNotified !== stage) {
      stageNotified = stage;
      if (typeof options.onStage === 'function') options.onStage(stage);
    }
  };

  // Compute card pose during the shuffle phase (t in [0, 1])
  const evaluateShuffle = (t) => {
    if (shuffleStyle === 'riffle') {
      // Phase A: Split into left (0..15) and right (16..31) halves
      if (t < 0.24) {
        if (!soundFlags.split && t > 0.02) {
          soundFlags.split = true;
          audio.playWhoosh(0.09, 0.75);
        }
        const u = easeInOutCubic(t / 0.24);
        for (let i = 0; i < DECK_SIZE; i++) {
          const isRight = i >= 16;
          const localIdx = isRight ? i - 16 : i;
          const side = isRight ? 1 : -1;
          const sx = side * 0.88 * u;
          const lift = Math.sin(u * Math.PI) * 0.18;
          const y = localIdx * CARD_T + (isRight ? (1 - u) * 16 * CARD_T : 0) + lift;
          cardState[i].x = hubX + sx;
          cardState[i].y = y + CARD_T * 0.5;
          cardState[i].z = hubZ;
          cardState[i].rx = 0;
          cardState[i].ry = hubYaw - side * 0.10 * u;
          cardState[i].rz = side * 0.14 * u;
        }
      } else if (t < 0.66) {
        // Phase B: Rapid 3D arched interleave
        const u = (t - 0.24) / 0.42;
        const targetClicks = Math.floor(u * 14);
        if (targetClicks > soundFlags.riffleCount) {
          soundFlags.riffleCount = targetClicks;
          audio.playRiffleClick(0.95);
        }
        for (let i = 0; i < DECK_SIZE; i++) {
          const isRight = i >= 16;
          const localIdx = isRight ? i - 16 : i;
          const side = isRight ? 1 : -1;
          const interleavedIdx = localIdx * 2 + (isRight ? 1 : 0);

          const cardStart = (localIdx / 16) * 0.72 + (isRight ? 0.025 : 0);
          const cardT = clamp01((u - cardStart) / 0.24);
          const e = easeOutCubic(cardT);

          const startX = side * 0.88;
          const endX = side * 0.14; // slightly overlapped ready for bridge
          const startY = localIdx * CARD_T;
          const endY = interleavedIdx * CARD_T;
          const archY = Math.sin(cardT * Math.PI) * 0.44;

          cardState[i].x = hubX + lerp(startX, endX, e);
          cardState[i].y = lerp(startY, endY, e) + archY + CARD_T * 0.5;
          cardState[i].z = hubZ + cardSeeds[i].jitterZ * 0.35 * (1 - e);
          cardState[i].rx = Math.sin(cardT * Math.PI) * 0.10;
          cardState[i].ry = hubYaw + lerp(-side * 0.10, side * 0.02, e);
          cardState[i].rz = lerp(side * 0.14, -side * 0.24 * Math.sin(cardT * Math.PI), cardT);
        }
      } else {
        // Phase C: Crisp 3D Bridge Snap & Square
        const u = (t - 0.66) / 0.34;
        if (!soundFlags.bridgeSnap && u > 0.36) {
          soundFlags.bridgeSnap = true;
          audio.playRiffleClick(1.25);
        }
        if (!soundFlags.squareThud && u > 0.78) {
          soundFlags.squareThud = true;
          audio.playDeckThud(1.0);
        }
        for (let i = 0; i < DECK_SIZE; i++) {
          const isRight = i >= 16;
          const localIdx = isRight ? i - 16 : i;
          const side = isRight ? 1 : -1;
          const interleavedIdx = localIdx * 2 + (isRight ? 1 : 0);

          // First half lifts into a bridge arch, second half cascades down cleanly
          const archPhase = u < 0.42 ? easeOutCubic(u / 0.42) : 1 - easeInOutCubic((u - 0.42) / 0.58);
          const cascadeDelay = (interleavedIdx / DECK_SIZE) * 0.26;
          const snapT = clamp01((u - 0.34 - cascadeDelay) / 0.42);
          const snapE = easeOutQuint(snapT);

          const x = lerp(side * 0.14, 0, snapE);
          const bridgeY = archPhase * (0.42 + (interleavedIdx / DECK_SIZE) * 0.22);
          const y = interleavedIdx * CARD_T + bridgeY * (1 - snapE * 0.85);

          cardState[i].x = hubX + x;
          cardState[i].y = y + CARD_T * 0.5;
          cardState[i].z = hubZ;
          cardState[i].rx = 0;
          cardState[i].ry = hubYaw + lerp(side * 0.02, 0, snapE);
          cardState[i].rz = side * 0.34 * archPhase * (1 - snapE);
        }
      }
    } else if (shuffleStyle === 'overhand') {
      // Lift deck, peel 4 chunks of 6-10 cards forward with jitter, then square neatly
      if (t < 0.14) {
        if (!soundFlags.split && t > 0.02) {
          soundFlags.split = true;
          audio.playWhoosh(0.08, 0.7);
        }
        const u = easeInOutCubic(t / 0.14);
        for (let i = 0; i < DECK_SIZE; i++) {
          cardState[i].x = hubX + 0.55 * u;
          cardState[i].y = i * CARD_T + 0.75 * u + CARD_T * 0.5;
          cardState[i].z = hubZ - 0.32 * u;
          cardState[i].rx = 0.08 * u;
          cardState[i].ry = hubYaw + 0.14 * u;
          cardState[i].rz = -0.18 * u;
        }
      } else if (t < 0.82) {
        const u = (t - 0.14) / 0.68;
        const nChunks = overhandChunks.length;
        const slot = 1 / nChunks;

        for (let cIdx = 0; cIdx < nChunks; cIdx++) {
          const ch = overhandChunks[cIdx];
          const chStart = cIdx * slot;
          const chT = clamp01((u - chStart) / (slot * 0.92));

          if (chT > 0.35 && !soundFlags.overhandChunks.has(cIdx)) {
            soundFlags.overhandChunks.add(cIdx);
            audio.playRiffleClick(1.1);
            audio.playWhoosh(0.06, 0.65);
          }

          const e = easeInOutCubic(chT);
          const arcY = Math.sin(chT * Math.PI) * 0.55;
          const dropJitterX = ((cIdx % 2 === 0 ? 1 : -1) * 0.06);
          const dropJitterZ = ((cIdx % 2 === 0 ? -1 : 1) * 0.05);
          const dropJitterYaw = ((cIdx % 2 === 0 ? 1 : -1) * 0.075);

          for (let k = 0; k < ch.count; k++) {
            const idx = ch.startIdx + k;
            const destIdx = ch.destStart + k;
            const startY = idx * CARD_T + 0.75;
            const endY = destIdx * CARD_T;

            cardState[idx].x = hubX + lerp(0.55, dropJitterX + cardSeeds[idx].jitterX, e);
            cardState[idx].y = lerp(startY, endY, e) + arcY + CARD_T * 0.5;
            cardState[idx].z = hubZ + lerp(-0.32, 0.18 + dropJitterZ + cardSeeds[idx].jitterZ, e);
            cardState[idx].rx = lerp(0.08, 0, e);
            cardState[idx].ry = hubYaw + lerp(0.14, dropJitterYaw + cardSeeds[idx].jitterYaw, e);
            cardState[idx].rz = lerp(-0.18, 0, e);
          }
        }
      } else {
        // Crisp square-up into center hub
        const u = easeOutCubic((t - 0.82) / 0.18);
        if (!soundFlags.squareThud && u > 0.45) {
          soundFlags.squareThud = true;
          audio.playDeckThud(1.0);
        }
        for (let cIdx = 0; cIdx < overhandChunks.length; cIdx++) {
          const ch = overhandChunks[cIdx];
          const dropJitterX = ((cIdx % 2 === 0 ? 1 : -1) * 0.06);
          const dropJitterZ = ((cIdx % 2 === 0 ? -1 : 1) * 0.05);
          const dropJitterYaw = ((cIdx % 2 === 0 ? 1 : -1) * 0.075);
          for (let k = 0; k < ch.count; k++) {
            const idx = ch.startIdx + k;
            const destIdx = ch.destStart + k;
            cardState[idx].x = hubX + lerp(dropJitterX + cardSeeds[idx].jitterX, 0, u);
            cardState[idx].y = destIdx * CARD_T + CARD_T * 0.5;
            cardState[idx].z = hubZ + lerp(0.18 + dropJitterZ + cardSeeds[idx].jitterZ, 0, u);
            cardState[idx].rx = 0;
            cardState[idx].ry = hubYaw + lerp(dropJitterYaw + cardSeeds[idx].jitterYaw, 0, u);
            cardState[idx].rz = 0;
          }
        }
      }
    } else {
      // washCut: quick tabletop swirl/spread -> gather -> clean two-packet table cut
      if (t < 0.40) {
        if (!soundFlags.washSwirl && t > 0.02) {
          soundFlags.washSwirl = true;
          audio.playWhoosh(0.24, 0.95);
        }
        const u = easeOutCubic(t / 0.40);
        for (let i = 0; i < DECK_SIZE; i++) {
          const sd = cardSeeds[i];
          const ang = sd.washAngle + u * 1.15;
          const rx = sd.washRadiusX * u;
          const rz = sd.washRadiusZ * u;
          cardState[i].x = hubX + Math.cos(ang) * rx;
          cardState[i].y = (i * 0.0045) + Math.sin(u * Math.PI) * 0.08 + CARD_T * 0.5;
          cardState[i].z = hubZ + Math.sin(ang) * rz;
          cardState[i].rx = 0;
          cardState[i].ry = hubYaw + sd.washSpin * u;
          cardState[i].rz = 0;
        }
      } else if (t < 0.66) {
        if (!soundFlags.washGather && t > 0.42) {
          soundFlags.washGather = true;
          audio.playWhoosh(0.18, 0.85);
        }
        const u = easeInOutCubic((t - 0.40) / 0.26);
        for (let i = 0; i < DECK_SIZE; i++) {
          const sd = cardSeeds[i];
          const ang = sd.washAngle + 1.15 + u * 0.45;
          const rx = sd.washRadiusX * (1 - u);
          const rz = sd.washRadiusZ * (1 - u);
          cardState[i].x = hubX + Math.cos(ang) * rx;
          cardState[i].y = lerp(i * 0.0045, i * CARD_T, u) + CARD_T * 0.5;
          cardState[i].z = hubZ + Math.sin(ang) * rz;
          cardState[i].rx = 0;
          cardState[i].ry = hubYaw + sd.washSpin * (1 - u);
          cardState[i].rz = 0;
        }
      } else {
        // Clean two-packet table cut: top (cutSplit..31) lifts to left, bottom (0..cutSplit-1) moves on top
        const u = (t - 0.66) / 0.34;
        if (!soundFlags.cutLift && u > 0.04) {
          soundFlags.cutLift = true;
          audio.playWhoosh(0.09, 0.8);
        }
        if (!soundFlags.cutDrop && u > 0.78) {
          soundFlags.cutDrop = true;
          audio.playDeckThud(1.05);
        }
        const topCount = DECK_SIZE - cutSplit;
        for (let i = 0; i < DECK_SIZE; i++) {
          const isTop = i >= cutSplit;
          if (isTop) {
            // Top packet lifts right & settles onto table as the new bottom packet
            const localIdx = i - cutSplit;
            const p1 = clamp01(u / 0.50);
            const p2 = clamp01((u - 0.50) / 0.50);
            const x = u < 0.50
              ? lerp(0, 1.35, easeInOutCubic(p1))
              : lerp(1.35, 0, easeInOutCubic(p2));
            const y = u < 0.50
              ? lerp(i * CARD_T, localIdx * CARD_T, easeOutCubic(p1)) + Math.sin(p1 * Math.PI) * 0.45
              : localIdx * CARD_T;
            cardState[i].x = hubX + x;
            cardState[i].y = y + CARD_T * 0.5;
            cardState[i].z = hubZ;
            cardState[i].rx = 0;
            cardState[i].ry = hubYaw;
            cardState[i].rz = 0;
          } else {
            // Bottom packet lifts up and lands cleanly on top of the cut packet
            const destIdx = topCount + i;
            const pMove = clamp01((u - 0.32) / 0.62);
            const e = easeInOutCubic(pMove);
            const arcY = Math.sin(pMove * Math.PI) * 0.65;
            const x = Math.sin(pMove * Math.PI) * -0.55;
            cardState[i].x = hubX + x;
            cardState[i].y = lerp(i * CARD_T, destIdx * CARD_T, e) + arcY + CARD_T * 0.5;
            cardState[i].z = hubZ;
            cardState[i].rx = 0;
            cardState[i].ry = hubYaw;
            cardState[i].rz = Math.sin(pMove * Math.PI) * 0.08;
          }
        }
      }
    }
  };

  // Compute card poses during packet dealing (counter-clockwise, iPREF talon)
  const evaluateDeal = (elapsedMs) => {
    // First set all cards still sitting in the hub deck
    for (let i = 0; i < DECK_SIZE; i++) {
      cardState[i].x = hubX;
      cardState[i].y = i * CARD_T + CARD_T * 0.5;
      cardState[i].z = hubZ;
      cardState[i].rx = 0;
      cardState[i].ry = hubYaw;
      cardState[i].rz = 0;
    }

    for (const pkt of packets) {
      if (elapsedMs < pkt.startMs) continue;

      if (!pkt.soundFired) {
        pkt.soundFired = true;
        audio.playWhoosh(pkt.target === 'talon' ? 0.065 : 0.095, pkt.target === 'talon' ? 0.8 : 1.05);
      }

      const rawT = clamp01((elapsedMs - pkt.startMs) / (pkt.endMs - pkt.startMs));
      const e = easeOutCubic(rawT);

      if (rawT >= 0.85 && pkt.target === 'south' && !pkt.waveFired) {
        pkt.waveFired = true;
        if (typeof options.onSouthWave === 'function') options.onSouthWave(pkt.wave);
      }

      const dest = targets[pkt.target] || targets.talon;
      const baseYaw = pkt.target === 'east'
        ? -0.42
        : pkt.target === 'west'
          ? 0.42
          : 0;

      for (let k = 0; k < pkt.count; k++) {
        const cardIdx = pkt.startCard + k;
        const microDelay = (k / Math.max(1, pkt.count)) * 0.14;
        const ct = clamp01((rawT - microDelay) / (1 - microDelay));
        const ce = easeOutCubic(ct);

        let tx = dest.x;
        let tz = dest.z;
        let ty = (pkt.existingAtTarget + k) * CARD_T + CARD_T * 0.5;
        let tyaw = baseYaw;

        if (pkt.target === 'talon') {
          // Place the 2 talon cards cleanly side-by-side at center of felt
          const slot = pkt.talonSlot + k;
          tx = dest.x + (slot === 0 ? -0.62 : 0.62);
          tz = dest.z;
          ty = CARD_T * 0.5 + 0.01;
          tyaw = slot === 0 ? -0.05 : 0.05;
        } else {
          // Slight natural fan spread as the 5-card packet arrives at the player's seat
          const spreadIdx = pkt.existingAtTarget + k - 4.5;
          const fanStep = pkt.target === 'south' ? 0.24 : 0.14;
          const fanAngle = pkt.target === 'south' ? -spreadIdx * 0.032 : -spreadIdx * 0.025;
          tx = dest.x + spreadIdx * fanStep * Math.cos(baseYaw);
          tz = dest.z + Math.abs(spreadIdx) * 0.025;
          tyaw = baseYaw + fanAngle;
        }

        const startY = cardIdx * CARD_T + CARD_T * 0.5;
        const arcH = pkt.target === 'talon' ? 0.55 : 0.72;
        const y = lerp(startY, ty, ce) + Math.sin(ct * Math.PI) * arcH;

        cardState[cardIdx].x = lerp(hubX, tx, ce);
        cardState[cardIdx].y = y;
        cardState[cardIdx].z = lerp(hubZ, tz, ce);
        cardState[cardIdx].rx = Math.sin(ct * Math.PI) * 0.12;
        cardState[cardIdx].ry = lerp(hubYaw, tyaw, ce);
        cardState[cardIdx].rz = Math.sin(ct * Math.PI) * (pkt.target === 'west' ? 0.12 : pkt.target === 'east' ? -0.12 : 0);
      }
    }
  };

  const applyInstances = () => {
    for (let i = 0; i < DECK_SIZE; i++) {
      const s = cardState[i];
      dummy.position.set(s.x, s.y, s.z);
      dummy.rotation.set(s.rx, s.ry, s.rz);
      dummy.updateMatrix();
      mesh.setMatrixAt(i, dummy.matrix);
    }
    mesh.instanceMatrix.needsUpdate = true;
  };

  return new Promise((resolve) => {
    let rafId = 0;
    let finished = false;
    let skipped = false;
    let startTime = 0;
    let prevTime = 0;
    let frameCount = 0;
    let frameDeltaSum = 0;
    let lastDrawCalls = 1;

    let skipBindTimer = 0;

    const cleanupAndResolve = () => {
      if (finished) return;
      finished = true;
      if (rafId) cancelAnimationFrame(rafId);
      if (skipBindTimer) clearTimeout(skipBindTimer);
      window.removeEventListener('resize', resize);
      if (skipOnInteract) {
        targetElement.removeEventListener('pointerdown', onSkipEvent);
        window.removeEventListener('keydown', onKeySkip);
      }
      if (options.signal) {
        options.signal.removeEventListener('abort', onSkipEvent);
      }
      if (activeRunAbort === onSkipEvent) activeRunAbort = null;

      // Ensure south card waves always fire even if skipped early
      if (skipped && typeof options.onSouthWave === 'function') {
        for (const pkt of packets) {
          if (pkt.target === 'south' && !pkt.waveFired) {
            pkt.waveFired = true;
            options.onSouthWave(pkt.wave);
          }
        }
      }

      if (reuseRenderer) {
        canvas.style.opacity = '0';
        if (canvas.parentNode) canvas.parentNode.removeChild(canvas);
      } else {
        disposeRig(rig);
      }
      if (restoredPosition) targetElement.style.position = '';

      notifyStage('done');
      const totalElapsed = startTime ? performance.now() - startTime : 0;
      const avgFrameTimeMs = frameCount > 0 ? +(frameDeltaSum / frameCount).toFixed(2) : 0;

      resolve({
        shuffleStyle,
        dealStyle,
        dealerSeat,
        dealOrder,
        skipped,
        fallback: false,
        durationMs: Math.round(totalElapsed),
        frameCount,
        avgFrameTimeMs,
        drawCalls: lastDrawCalls
      });
    };

    const onSkipEvent = () => {
      skipped = true;
      cleanupAndResolve();
    };

    const onKeySkip = (ev) => {
      if (ev.code === 'Space' || ev.code === 'Enter' || ev.code === 'Escape') {
        ev.preventDefault();
        skipped = true;
        cleanupAndResolve();
      }
    };

    activeRunAbort = onSkipEvent;
    window.addEventListener('resize', resize);
    if (skipOnInteract) {
      skipBindTimer = setTimeout(() => {
        if (!finished) {
          targetElement.addEventListener('pointerdown', onSkipEvent);
          window.addEventListener('keydown', onKeySkip);
        }
      }, 140);
    }
    if (options.signal) {
      if (options.signal.aborted) {
        onSkipEvent();
        return;
      }
      options.signal.addEventListener('abort', onSkipEvent, { once: true });
    }

    const tick = (now) => {
      if (finished) return;
      if (!startTime) {
        startTime = now;
        prevTime = now;
      }
      const dt = now - prevTime;
      prevTime = now;
      if (frameCount > 0 && dt > 0 && dt < 200) {
        frameDeltaSum += dt;
      }
      frameCount++;

      const elapsed = now - startTime;
      if (elapsed < shuffleDur) {
        notifyStage('shuffle');
        evaluateShuffle(clamp01(elapsed / shuffleDur));
      } else if (elapsed < shuffleDur + dealDur + holdDur) {
        notifyStage('deal');
        evaluateDeal(elapsed);
      } else {
        evaluateDeal(shuffleDur + dealDur + holdDur);
        const fadeT = clamp01((elapsed - (shuffleDur + dealDur + holdDur)) / fadeDur);
        canvas.style.opacity = String(1 - fadeT);
      }

      applyInstances();
      renderer.render(scene, camera);
      lastDrawCalls = renderer.info.render.calls;

      if (elapsed >= totalDur) {
        cleanupAndResolve();
        return;
      }
      rafId = requestAnimationFrame(tick);
    };

    rafId = requestAnimationFrame(tick);
  });
}
