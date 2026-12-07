// Moves the light source for the glass sheen and rim: follows phone tilt when allowed,
// otherwise drifts toward your finger.
import { clamp } from '../util.js';

const root = document.documentElement.style;
let target = { x: 30, y: 0, a: 160 };
let cur = { ...target };
let raf = 0;
let tiltOn = false;

function tick() {
  raf = 0;
  cur.x += (target.x - cur.x) * 0.18;
  cur.y += (target.y - cur.y) * 0.18;
  cur.a += (target.a - cur.a) * 0.18;
  root.setProperty('--lx', cur.x.toFixed(1) + '%');
  root.setProperty('--ly', cur.y.toFixed(1) + '%');
  root.setProperty('--la', cur.a.toFixed(1) + 'deg');
  if (Math.abs(target.x - cur.x) + Math.abs(target.y - cur.y) + Math.abs(target.a - cur.a) > 0.3) raf = requestAnimationFrame(tick);
}
function aim(x, y, a) {
  target = { x, y, a };
  if (!raf) raf = requestAnimationFrame(tick);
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
