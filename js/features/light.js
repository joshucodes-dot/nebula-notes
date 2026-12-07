// Moves the light source for the glass sheen and rim: follows phone tilt when allowed,
// otherwise drifts toward your finger.
import { clamp } from '../util.js';

// Setting a variable on the page root restyles the whole page, so it is set at most a few
// times a second and only when the light has really moved; CSS transitions (the variables are
// registered with @property in app.css) make the movement smooth in between.
const root = document.documentElement.style;
let cur = { x: 30, y: 0, a: 160 };
let pending = null;
let timer = 0;
let lastSet = 0;
let tiltOn = false;
export const light = { minGap: 140 }; // ms between updates; raised at low graphics quality

function apply() {
  timer = 0;
  if (!pending) return;
  cur = pending; pending = null; lastSet = performance.now();
  root.setProperty('--lx', cur.x.toFixed(0) + '%');
  root.setProperty('--ly', cur.y.toFixed(0) + '%');
  root.setProperty('--la', cur.a.toFixed(0) + 'deg');
}
function aim(x, y, a) {
  if (Math.abs(x - cur.x) + Math.abs(y - cur.y) + Math.abs(a - cur.a) < 3) { pending = null; return; }
  pending = { x, y, a };
  if (timer) return;
  const wait = Math.max(0, light.minGap - (performance.now() - lastSet));
  timer = setTimeout(apply, wait);
}

export function initLight() {
  window.addEventListener('pointerdown', (e) => {
    if (tiltOn) return;
    const fx = e.clientX / window.innerWidth, fy = e.clientY / window.innerHeight;
    aim(clamp(fx * 100, 5, 95), clamp(fy * 60 - 20, -20, 40), 120 + fx * 80);
  }, { passive: true });
}

function onOrient(e) {
  if (e.gamma == null) return;
  const g = clamp(e.gamma, -45, 45) / 45;          // left/right tilt
  const b = clamp((e.beta ?? 45) - 45, -40, 40) / 40; // forward/back tilt
  aim(50 + g * 45, clamp(-b * 30, -25, 35), 160 + g * 50);
}

export const tiltSupported = () => 'DeviceOrientationEvent' in window;

// Must be called from a tap on iPhone (permission prompt).
export async function enableTilt() {
  try {
    if (typeof DeviceOrientationEvent?.requestPermission === 'function') {
      const r = await DeviceOrientationEvent.requestPermission();
      if (r !== 'granted') return false;
    }
    window.addEventListener('deviceorientation', onOrient);
    tiltOn = true;
    return true;
  } catch { return false; }
}
export function disableTilt() {
  window.removeEventListener('deviceorientation', onOrient);
  tiltOn = false;
  aim(30, 0, 160);
}
