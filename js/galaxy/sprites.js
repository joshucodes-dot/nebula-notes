// Pre-rendered glow sprites. Drawing a cached image is far cheaper than building gradients every frame.
import { hexToRgb } from '../util.js';

const cache = new Map();
let lightMode = false;
export function setLightMode(on) { if (on !== lightMode) { lightMode = on; cache.clear(); } }
export const clearCache = () => cache.clear();

function make(key, w, h, draw) {
  let c = cache.get(key);
  if (c) return c;
  c = document.createElement('canvas');
  c.width = w; c.height = h;
  draw(c.getContext('2d'), w, h);
  cache.set(key, c);
  return c;
}
const rgb = (hex, a) => { const [r, g, b] = hexToRgb(hex); return `rgba(${r},${g},${b},${a})`; };
function shade(hex, f) {
  const [r, g, b] = hexToRgb(hex);
  const m = (v) => Math.round(f < 0 ? v * (1 + f) : v + (255 - v) * f);
  return `rgb(${m(r)},${m(g)},${m(b)})`;
}

// Star: crisp core + colored glow. Core radius is ~1/6 of the sprite size.
export function star(color) {
  return make('star' + color + lightMode, 64, 64, (ctx) => {
    const g = ctx.createRadialGradient(32, 32, 0, 32, 32, 32);
    if (lightMode) {
      g.addColorStop(0, shade(color, -0.55)); g.addColorStop(0.14, shade(color, -0.45));
      g.addColorStop(0.19, rgb(color, 0.95)); g.addColorStop(0.34, rgb(color, 0.35)); g.addColorStop(1, rgb(color, 0));
    } else {
      g.addColorStop(0, '#fff'); g.addColorStop(0.11, '#fff'); g.addColorStop(0.17, rgb(color, 1));
      g.addColorStop(0.3, rgb(color, 0.42)); g.addColorStop(0.55, rgb(color, 0.1)); g.addColorStop(1, rgb(color, 0));
    }
    ctx.fillStyle = g; ctx.fillRect(0, 0, 64, 64);
  });
}

// Soft halo, no core
export function halo(color, strength = 0.55) {
  return make('halo' + color + strength + lightMode, 128, 128, (ctx) => {
    const g = ctx.createRadialGradient(64, 64, 0, 64, 64, 64);
    g.addColorStop(0, rgb(color, strength)); g.addColorStop(0.35, rgb(color, strength * 0.35)); g.addColorStop(1, rgb(color, 0));
    ctx.fillStyle = g; ctx.fillRect(0, 0, 128, 128);
  });
}

// Shaded planet with atmosphere. Planet disc radius = 0.32 of sprite size.
export function planet(color) {
  return make('planet' + color + lightMode, 96, 96, (ctx) => {
    const atm = ctx.createRadialGradient(48, 48, 26, 48, 48, 48);
    atm.addColorStop(0, rgb(color, 0.45)); atm.addColorStop(1, rgb(color, 0));
    ctx.fillStyle = atm; ctx.fillRect(0, 0, 96, 96);
    const g = ctx.createRadialGradient(40, 38, 2, 48, 48, 31);
    g.addColorStop(0, shade(color, 0.55)); g.addColorStop(0.45, color); g.addColorStop(1, shade(color, -0.7));
    ctx.fillStyle = g;
    ctx.beginPath(); ctx.arc(48, 48, 30.7, 0, Math.PI * 2); ctx.fill();
    // banding
    ctx.save(); ctx.clip();
    ctx.globalAlpha = 0.12; ctx.fillStyle = '#fff';
    for (let i = -2; i <= 2; i++) ctx.fillRect(10, 46 + i * 9, 76, 3);
    ctx.restore();
  });
}

// Four-point diffraction flare for North Stars (pinned)
export function spikes(color) {
  return make('spikes' + color + lightMode, 128, 128, (ctx) => {
    ctx.globalCompositeOperation = lightMode ? 'source-over' : 'lighter';
    const line = (horizontal, len, width, alpha) => {
      const g = horizontal ? ctx.createLinearGradient(64 - len, 0, 64 + len, 0) : ctx.createLinearGradient(0, 64 - len, 0, 64 + len);
      const c = lightMode ? shade(color, -0.4) : '#ffffff';
      g.addColorStop(0, rgb(lightMode ? '#334' : color, 0)); g.addColorStop(0.5, c); g.addColorStop(1, rgb(lightMode ? '#334' : color, 0));
      ctx.globalAlpha = alpha; ctx.fillStyle = g;
      if (horizontal) ctx.fillRect(64 - len, 64 - width / 2, len * 2, width);
      else ctx.fillRect(64 - width / 2, 64 - len, width, len * 2);
    };
    line(true, 64, 2, 0.9); line(false, 64, 2, 0.9); line(true, 40, 5, 0.25); line(false, 40, 5, 0.25);
  });
}

// Sun rays (rotated at draw time)
export function rays(color) {
  return make('rays' + color + lightMode, 256, 256, (ctx) => {
    ctx.translate(128, 128);
    for (let i = 0; i < 14; i++) {
      ctx.rotate((Math.PI * 2) / 14);
      const len = 90 + (i % 3) * 18;
      const g = ctx.createLinearGradient(0, 0, len, 0);
      g.addColorStop(0, rgb(color, lightMode ? 0.5 : 0.55)); g.addColorStop(1, rgb(color, 0));
      ctx.fillStyle = g;
      ctx.beginPath(); ctx.moveTo(0, -7); ctx.lineTo(len, 0); ctx.lineTo(0, 7); ctx.fill();
    }
  });
}

// Comet tail, pointing right from the head at (16, 32)
export function tail(color) {
  return make('tail' + color + lightMode, 256, 64, (ctx) => {
    for (let i = 0; i < 60; i++) {
      const t = i / 60;
      const x = 16 + t * 230, r = 4 + t * 14;
      ctx.fillStyle = rgb(color, (1 - t) * (lightMode ? 0.12 : 0.09));
      ctx.beginPath(); ctx.arc(x, 32, r, 0, Math.PI * 2); ctx.fill();
    }
  });
}

// Accretion disk (drawn squashed + rotated)
export function disk() {
  return make('disk' + lightMode, 256, 256, (ctx) => {
    const g = ctx.createRadialGradient(128, 128, 40, 128, 128, 128);
    g.addColorStop(0, 'rgba(255,240,200,0)');
    g.addColorStop(0.12, 'rgba(255,230,180,0.95)');
    g.addColorStop(0.3, 'rgba(255,150,70,0.75)');
    g.addColorStop(0.6, 'rgba(200,60,140,0.35)');
    g.addColorStop(1, 'rgba(90,40,160,0)');
    ctx.fillStyle = g; ctx.fillRect(0, 0, 256, 256);
    // streaks
    ctx.globalCompositeOperation = 'destination-out';
    ctx.translate(128, 128);
    for (let i = 0; i < 26; i++) {
      ctx.rotate(0.24 + (i % 4) * 0.05);
      ctx.fillStyle = 'rgba(0,0,0,0.18)';
      ctx.fillRect(48 + (i * 7) % 40, -1.5, 60, 3);
    }
  });
}

// Big soft nebula cloud built from several colored puffs
export function cloud(colors, seed = 1) {
  return make('cloud' + colors.join() + seed + lightMode, 384, 384, (ctx) => {
    let s = seed * 9301;
    const rnd = () => ((s = (s * 9301 + 49297) % 233280) / 233280);
    for (let i = 0; i < 16; i++) {
      const x = 192 + (rnd() - 0.5) * 210, y = 192 + (rnd() - 0.5) * 210, r = 50 + rnd() * 90;
      const c = colors[i % colors.length];
      const g = ctx.createRadialGradient(x, y, 0, x, y, r);
      g.addColorStop(0, rgb(c, lightMode ? 0.22 : 0.2)); g.addColorStop(1, rgb(c, 0));
      ctx.fillStyle = g; ctx.fillRect(0, 0, 384, 384);
    }
  });
}

// Tileable layer of background stars
export function starTile(size, count, maxR, seed, dark) {
  return make(`tile${size}-${count}-${maxR}-${seed}-${lightMode}`, size, size, (ctx) => {
    let s = seed;
    const rnd = () => ((s = (s * 16807) % 2147483647) / 2147483647);
    for (let i = 0; i < count; i++) {
      const x = rnd() * size, y = rnd() * size, r = 0.4 + rnd() * maxR, a = 0.35 + rnd() * 0.65;
      const tint = rnd();
      ctx.fillStyle = dark
        ? `rgba(40,50,90,${a * 0.35})`
        : tint < 0.15 ? `rgba(255,210,170,${a})` : tint < 0.3 ? `rgba(170,200,255,${a})` : `rgba(255,255,255,${a})`;
      ctx.beginPath(); ctx.arc(x, y, r, 0, Math.PI * 2); ctx.fill();
    }
  });
}

// Circular photo for photo planets
export function photoDisc(id, bitmap) {
  return make('photo' + id, 128, 128, (ctx) => {
    ctx.beginPath(); ctx.arc(64, 64, 62, 0, Math.PI * 2); ctx.clip();
    const s = Math.min(bitmap.width, bitmap.height);
    ctx.drawImage(bitmap, (bitmap.width - s) / 2, (bitmap.height - s) / 2, s, s, 0, 0, 128, 128);
    const g = ctx.createRadialGradient(46, 42, 10, 64, 64, 66);
    g.addColorStop(0, 'rgba(255,255,255,0.18)'); g.addColorStop(0.6, 'rgba(0,0,0,0)'); g.addColorStop(1, 'rgba(0,0,10,0.65)');
    ctx.fillStyle = g; ctx.fillRect(0, 0, 128, 128);
  });
}
