// The galaxy view: draws everything on one canvas, handles picking, dragging and effects.
// The loop sleeps when nothing moves, and runs at a low idle rate for gentle ambient motion.
import { Camera, attachGestures } from './camera.js';
import { Layout, SUN, NEBULA, BLACKHOLE, COMET_RINGS, ringRadius, cometRadius } from './layout.js';
import * as S from './sprites.js';
import * as store from '../store.js';
import { clamp, rgba, rand01, haptic } from '../util.js';

export const THEMES = {
  deep: {
    bg: '#03040b', bg2: '#0e0c28', clouds: ['#5b3cc4', '#1f5fd1', '#a83f9a', '#283a9a'],
    text: 'rgba(236,240,255,0.95)', dim: 'rgba(190,200,255,0.62)', outline: 'rgba(2,3,12,0.8)',
    line: 'rgba(150,180,255,0.45)', ring: 'rgba(150,170,255,0.10)', guide: 'rgba(255,210,140,0.17)',
    sun: '#ffcf70', nebula: ['#7a4cff', '#ff5fb0', '#3f8cff'], accent: '#9fc0ff', light: false,
  },
  aurora: {
    bg: '#010809', bg2: '#03201e', clouds: ['#14b88a', '#1f7fd1', '#5a3cc4', '#0f8a6a'],
    text: 'rgba(230,255,248,0.95)', dim: 'rgba(170,240,220,0.6)', outline: 'rgba(0,8,8,0.8)',
    line: 'rgba(120,255,210,0.42)', ring: 'rgba(120,255,210,0.09)', guide: 'rgba(170,255,210,0.16)',
    sun: '#b4ffd6', nebula: ['#2fe0a0', '#3fa0ff', '#9a6bff'], accent: '#7dffcf', light: false,
  },
  mars: {
    bg: '#0a0303', bg2: '#2a0d0a', clouds: ['#c4472a', '#d18a2a', '#8a2c4a', '#6a2a1a'],
    text: 'rgba(255,240,232,0.95)', dim: 'rgba(255,200,180,0.6)', outline: 'rgba(10,2,2,0.8)',
    line: 'rgba(255,170,130,0.45)', ring: 'rgba(255,170,130,0.09)', guide: 'rgba(255,190,140,0.18)',
    sun: '#ffb070', nebula: ['#ff7a4c', '#ffb35f', '#c43f6a'], accent: '#ffb38a', light: false,
  },
  daylight: {
    bg: '#d9e2f4', bg2: '#f6f8fd', clouds: ['#9fb6ff', '#ffc2d6', '#bde8ff', '#d6c6ff'],
    text: 'rgba(18,22,48,0.92)', dim: 'rgba(40,50,100,0.62)', outline: 'rgba(255,255,255,0.9)',
    line: 'rgba(50,70,160,0.42)', ring: 'rgba(40,60,140,0.13)', guide: 'rgba(200,120,20,0.25)',
    sun: '#ff9d2e', nebula: ['#8fa8ff', '#ff9fc4', '#9fdcff'], accent: '#3a5bd9', light: true,
  },
};

const TAU = Math.PI * 2;
const FONT = '-apple-system, BlinkMacSystemFont, "SF Pro Text", system-ui, sans-serif';
const ROUNDED = 'ui-rounded, -apple-system, "SF Pro Rounded", system-ui, sans-serif';
const trunc = (s, n) => (s.length > n ? s.slice(0, n - 1) + '…' : s);

export class Galaxy {
  constructor(canvas, h = {}) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d', { alpha: false });
    this.cam = new Camera();
    this.layout = new Layout();
    this.h = h;
    this.active = true;
    this.selected = null;
    this.highlight = null;
    this.effects = [];
    this.lens = [];
    this.timeWarp = null;
    this.drag = null;
    this.pressHit = null;
    this.shooting = null;
    this.motion = true;
    this.lowPower = false;
    this.lensOn = true;
    // Graphics quality: 2 = high, 1 = balanced, 0 = low. With autoQuality on, the renderer
    // steps down by itself when frames run slow, and back up when there is room.
    this.quality = 2;
    this.autoQuality = true;
    this.perf = { dts: [], costs: [], good: 0, dropped: false };
    this.chain = false;
    this.textW = new Map();   // cached label widths
    this.strCache = new Map(); // cached date strings
    this.last = performance.now();
    this.loadedAt = performance.now();
    this.raf = 0;
    this.idle = 0;
    this.lastInteract = 0;
    this.lastSample = 0;
    this.frame = this.frame.bind(this);
    this.setTheme('deep');
    this.resize();
    window.addEventListener('resize', () => this.resize());
    window.visualViewport?.addEventListener('resize', () => this.resize());
    this.attach();
  }

  // ---------- setup ----------
  setTheme(name) {
    this.themeName = THEMES[name] ? name : 'deep';
    this.theme = THEMES[this.themeName];
    S.setLightMode(this.theme.light);
    S.clearCache();
    this.bgClouds = Array.from({ length: 7 }, (_, i) => ({
      x: (rand01('cx' + i) - 0.5) * 5200, y: (rand01('cy' + i) - 0.5) * 5200,
      size: 2600 + rand01('cs' + i) * 2400, color: this.theme.clouds[i % this.theme.clouds.length],
    }));
    this.bdKey = null;
    this.invalidate();
  }
  setQuality(q) {
    q = clamp(Math.round(q), 0, 2);
    if (q === this.quality) return;
    this.quality = q;
    this.perf.dts.length = 0; this.perf.costs.length = 0;
    this.resize();
  }
  resize() {
    const w = window.innerWidth, h = window.innerHeight;
    const cap = this.lowPower ? 1.25 : [1.25, 1.5, 2][this.quality];
    this.dpr = Math.min(window.devicePixelRatio || 1, cap);
    this.canvas.width = Math.round(w * this.dpr);
    this.canvas.height = Math.round(h * this.dpr);
    this.canvas.style.width = w + 'px';
    this.canvas.style.height = h + 'px';
    const turned = (this.cam.w > this.cam.h) !== (w > h);
    this.cam.w = w; this.cam.h = h;
    this.bdKey = null;
    if (turned && this.layout.sysList.length) this.layout.placeSystems();
    this.invalidate();
  }
  rebuild() { this.layout.rebuild(); this.invalidate(); }
  setActive(on) {
    if (on === this.active) return;
    this.active = on;
    if (on) { this.last = performance.now(); this.invalidate(); }
  }
  setLens(rects) { this.lens = rects; this.invalidate(); }

  // ---------- loop ----------
  request() { if (!this.raf) this.raf = requestAnimationFrame(this.frame); }
  invalidate() { clearTimeout(this.idle); this.request(); }
  frame(now) {
    this.raf = 0;
    clearTimeout(this.idle);
    const raw = now - this.last;
    const dt = Math.min(64, raw);
    this.last = now;
    if (!this.active || document.hidden) { this.chain = false; return; }
    const moving = this.cam.update(dt);
    const anim = this.layout.update(dt, this.motion && !this.lowPower);
    if (this.drag) this.edgePan(dt);
    const t0 = performance.now();
    this.draw(now);
    // Only frames that follow straight on from a busy frame say anything about speed.
    if (this.chain) this.measure(raw, performance.now() - t0);
    if (moving || this.cam.held) this.h.onCamera?.();
    const busy = moving || anim || this.cam.held || this.effects.length || this.drag || this.shooting ||
      now - this.lastInteract < 400 || now - this.loadedAt < 1500;
    this.chain = !!busy;
    if (busy) { this.request(); return; }
    // Idle: slow ambient motion. Lower quality means fewer idle frames (and less glass to re-blur).
    if (this.motion && !this.lowPower) this.idle = setTimeout(() => this.request(), 1000 / [8, 15, 24][this.quality]);
    // Adaptive glass tint reads pixels back from the GPU, which stalls Safari, so only do it
    // once things have settled, and rarely.
    if (this.lensOn && this.quality > 0 && this.h.onGlassTint && now - this.lastSample > 4000 && now - this.lastInteract > 1500) {
      this.lastSample = now; this.sampleTint();
    }
  }

  // Frame-time governor: step quality down when frames are slow, up when there is plenty of room.
  // A steady ~33 ms with cheap drawing is iPhone Low Power Mode's 30 fps cap, not slowness.
  measure(dt, cost) {
    if (!this.autoQuality || this.lowPower || performance.now() - this.loadedAt < 2500 || dt > 250) return;
    const p = this.perf;
    p.dts.push(dt); p.costs.push(cost);
    if (p.dts.length < 45) return;
    const sorted = (a) => a.slice().sort((x, y) => x - y);
    const d = sorted(p.dts), c = sorted(p.costs);
    const med = d[d.length >> 1], p75 = d[Math.floor(d.length * 0.75)], cmed = c[c.length >> 1];
    p.dts.length = 0; p.costs.length = 0;
    const slow = med > 26 && (cmed > 8 || p75 > 40);
    if (slow && this.quality > 0) {
      p.dropped = true; p.good = 0;
      this.setQuality(this.quality - 1);
      this.h.onQuality?.(this.quality);
    } else if (!slow && !p.dropped && this.quality < 2 && med < 19 && cmed < 4) {
      if (++p.good >= 3) { p.good = 0; this.setQuality(this.quality + 1); this.h.onQuality?.(this.quality); }
    } else p.good = 0;
  }

  // ---------- drawing ----------
  draw(now) {
    const { ctx, cam, theme: T } = this;
    const W = cam.w, H = cam.h, s = cam.scale, t = now / 1000;
    const add = T.light ? 'source-over' : 'lighter';
    ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
    ctx.globalCompositeOperation = 'source-over';
    ctx.globalAlpha = 1;
    this.drawBackdrop();
    this.drawBackground(t, add);

    const X = (x) => (x - cam.x) * s + W / 2;
    const Y = (y) => (y - cam.y) * s + H / 2;
    const vis = (x, y, r) => x + r > -20 && x - r < W + 20 && y + r > -20 && y - r < H + 20;
    const L = this.layout;
    const hl = this.highlight;
    const labels = [];
    const tw = this.timeWarp;
    const pnow = performance.now();

    // Comet guide rings around the Today sun
    if (s > 0.15 && !tw) {
      ctx.setLineDash([3, 7]); ctx.lineWidth = 1; ctx.strokeStyle = T.guide;
      ctx.font = `600 10px ${FONT}`; ctx.textAlign = 'center'; ctx.fillStyle = T.guide;
      for (const r of COMET_RINGS) {
        const R = ringRadius(r.h) * s;
        ctx.beginPath(); ctx.arc(X(0), Y(0), R, 0, TAU); ctx.stroke();
        if (s > 0.3) ctx.fillText(r.label, X(0), Y(0) - R - 4);
      }
      ctx.setLineDash([]);
    }

    // Nebula inbox
    {
      const x = X(NEBULA.x), y = Y(NEBULA.y), R = L.nebulaR * s;
      if (vis(x, y, R * 1.6)) {
        ctx.globalCompositeOperation = add;
        ctx.globalAlpha = this.drag?.target?.type === 'nebula' ? 1 : 0.85;
        ctx.save(); ctx.translate(x, y); ctx.rotate(t * 0.012);
        const c = S.cloud(T.nebula, 3);
        ctx.drawImage(c, -R * 1.55, -R * 1.55, R * 3.1, R * 3.1);
        ctx.restore();
        ctx.globalAlpha = 1;
        labels.push({ x, y: y + R + 14, text: 'Nebula', sub: L.inboxCount ? `Inbox · ${L.inboxCount}` : 'Inbox', big: true });
      }
    }

    this.drawBlackHole(X(BLACKHOLE.x), Y(BLACKHOLE.y), s, t, labels, vis);

    // Orbit rings
    if (s > 0.18) {
      ctx.globalCompositeOperation = 'source-over';
      ctx.strokeStyle = T.ring; ctx.lineWidth = 1;
      ctx.beginPath();
      for (const sb of L.sysList) {
        const x = X(sb.x), y = Y(sb.y);
        if (!vis(x, y, sb.extent * s)) continue;
        for (const R of sb.ringRadii) { ctx.moveTo(x + R * s, y); ctx.arc(x, y, R * s, 0, TAU); }
      }
      ctx.stroke();
    }

    // Constellation lines (links)
    if (L.edges.length) {
      ctx.globalCompositeOperation = 'source-over';
      ctx.lineWidth = 1.2;
      ctx.strokeStyle = T.line;
      ctx.globalAlpha = hl ? 0.25 : 1;
      ctx.beginPath();
      for (const [a, b] of L.edges) {
        if (tw && (a.createdAt > tw || b.createdAt > tw)) continue;
        if (a.dark !== b.dark && !store.state.darkKey) continue;
        ctx.moveTo(X(a.x), Y(a.y)); ctx.lineTo(X(b.x), Y(b.y));
      }
      ctx.stroke();
      ctx.globalAlpha = 1;
      if (s > 0.25 && store.state.constellations.length) this.constellationLabels(X, Y, labels);
    }

    // Star system suns
    for (const sb of L.sysList) {
      const x = X(sb.x), y = Y(sb.y), R = Math.max(sb.r * s, 3);
      if (!vis(x, y, R * 5)) continue;
      const target = this.drag?.target?.type === 'system' && this.drag.target.id === sb.id;
      this.drawSun(x, y, R * (target ? 1.25 : 1), sb.color, t + rand01(sb.id) * 10, add, hl ? 0.45 : 1);
      labels.push({ x, y: y + R + 16, text: trunc(sb.name, 26), sub: s > 0.28 ? `${sb.members.length} note${sb.members.length === 1 ? '' : 's'}` : '', big: true });
    }

    // Today sun
    {
      const x = X(SUN.x), y = Y(SUN.y), R = Math.max(SUN.r * s, 5);
      if (vis(x, y, R * 5)) {
        const target = this.drag?.target?.type === 'sun';
        this.drawSun(x, y, R * (target ? 1.2 : 1), T.sun, t, add, 1);
        const d = new Date(); d.setHours(0, 0, 0, 0);
        labels.push({ x, y: y + R + 16, text: 'Today', sub: this.dateStr('day', d.getTime()), big: true });
      }
    }

    // Notes
    const showLabels = s > 0.72;
    for (const b of L.list) {
      if (tw) {
        if (b.createdAt > tw) { b.twShown = false; continue; }
        if (!b.twShown) { b.twShown = true; b.popAt = pnow; }
      }
      const x = X(b.x), y = Y(b.y);
      const pr = Math.max(b.r * s, 1.4);
      if (!vis(x, y, pr * 6 + 30)) continue;
      let pop = 1;
      const popAt = b.popAt ?? (b.born > Date.now() - 2500 ? (b.popAt = pnow + rand01(b.id) * 500) : 0);
      if (popAt) {
        const p = (pnow - popAt) / 550;
        if (p < 0) continue;
        if (p < 1) { const q = p - 1; pop = 1 + 2.2 * q * q * q + 1.2 * q * q; }
      }
      const dim = hl && !hl.has(b.id) ? 0.14 : 1;
      this.drawBody(b, x, y, pr * pop, t, add, dim, s);
      const isSel = this.selected === b.id;
      if ((showLabels || (b.pinned && s > 0.3) || isSel || (hl && hl.has(b.id) && s > 0.2) || (b.kind === 'comet' && s > 0.42)) && dim === 1) {
        let text = trunc(b.inf.title, 24);
        labels.push({ x, y: y + Math.max(pr * 1.5, 6) + 12, text, comet: b.kind === 'comet' ? b.note : null });
      }
      if (isSel || (hl && hl.has(b.id))) {
        ctx.globalCompositeOperation = 'source-over';
        ctx.globalAlpha = 0.85;
        ctx.strokeStyle = isSel ? T.text : T.accent;
        ctx.lineWidth = 1.5;
        ctx.beginPath(); ctx.arc(x, y, Math.max(pr * 1.6, 9) + 5 + Math.sin(t * 3) * 1.5, 0, TAU); ctx.stroke();
        ctx.globalAlpha = 1;
      }
    }

    // Labels on top
    this.drawLabels(labels);

    // Drag ghost connector to target
    if (this.drag?.target?.type === 'note') {
      const a = this.drag.b, b = this.drag.target.b;
      ctx.globalCompositeOperation = 'source-over';
      ctx.strokeStyle = T.accent; ctx.lineWidth = 2; ctx.setLineDash([4, 4]);
      ctx.beginPath(); ctx.moveTo(X(a.x), Y(a.y)); ctx.lineTo(X(b.x), Y(b.y)); ctx.stroke();
      ctx.setLineDash([]);
    }

    this.drawEffects(pnow, X, Y, add);
    if (this.shooting) this.drawShootingStar(pnow, add);
    if (this.lensOn && this.quality > 0 && this.lens.length) this.drawLens();
    ctx.globalAlpha = 1;
    ctx.globalCompositeOperation = 'source-over';
  }

  // Sky gradient and big soft clouds. They are pure blur, so they are drawn into a small
  // quarter-resolution canvas, redrawn only when they actually move, and stretched to fill
  // the screen in one draw instead of several huge overlapping glows every frame.
  drawBackdrop() {
    const { ctx, cam, theme: T } = this;
    const W = cam.w, H = cam.h, f = 4;
    const k = 0.11 * Math.pow(cam.scale / 0.4, 0.35);
    const key = `${this.themeName}|${W}|${H}|${Math.round(cam.x * k)}|${Math.round(cam.y * k)}|${k.toFixed(4)}`;
    const bd = this.bd ||= document.createElement('canvas');
    if (key !== this.bdKey) {
      this.bdKey = key;
      const bw = Math.ceil(W / f), bh = Math.ceil(H / f);
      if (bd.width !== bw || bd.height !== bh) { bd.width = bw; bd.height = bh; }
      const b = bd.getContext('2d', { alpha: false });
      b.setTransform(1 / f, 0, 0, 1 / f, 0, 0);
      b.globalCompositeOperation = 'source-over';
      b.globalAlpha = 1;
      const g = b.createRadialGradient(W / 2, H * 0.42, 0, W / 2, H * 0.42, Math.max(W, H) * 0.9);
      g.addColorStop(0, T.bg2); g.addColorStop(1, T.bg);
      b.fillStyle = g;
      b.fillRect(0, 0, W, H);
      b.globalCompositeOperation = T.light ? 'source-over' : 'lighter';
      b.globalAlpha = T.light ? 0.7 : 0.55;
      for (const c of this.bgClouds) {
        const size = c.size * k;
        const x = W / 2 + (c.x - cam.x) * k, y = H / 2 + (c.y - cam.y) * k;
        if (x + size / 2 < 0 || x - size / 2 > W || y + size / 2 < 0 || y - size / 2 > H) continue;
        b.drawImage(S.halo(c.color, 0.5), x - size / 2, y - size / 2, size, size);
      }
    }
    ctx.drawImage(bd, 0, 0, W, H);
  }

  drawBackground(t, add) {
    const { ctx, cam } = this;
    const W = cam.w, H = cam.h;
    const layers = [
      { size: 384, count: 140, r: 0.5, seed: 7, speed: 0.02, alpha: 0.6 },
      { size: 448, count: 70, r: 0.8, seed: 13, speed: 0.05, alpha: 0.75 },
      { size: 512, count: 28, r: 1.15, seed: 29, speed: 0.09, alpha: 0.75 + 0.25 * Math.sin(t * 1.3) },
    ];
    if (this.quality === 0) layers.shift(); // the faintest, densest layer
    const dpr = this.dpr;
    ctx.globalCompositeOperation = 'source-over';
    for (const L of layers) {
      const tile = S.starTile(Math.round(L.size * dpr), L.count, L.r * dpr, L.seed, this.theme.light);
      const ox = ((-cam.x * L.speed) % L.size + L.size) % L.size - L.size;
      const oy = ((-cam.y * L.speed) % L.size + L.size) % L.size - L.size;
      ctx.globalAlpha = L.alpha;
      for (let x = ox; x < W; x += L.size) for (let y = oy; y < H; y += L.size) ctx.drawImage(tile, x, y, L.size, L.size);
    }
    ctx.globalAlpha = 1;
  }

  drawSun(x, y, R, color, t, add, alpha) {
    const { ctx } = this;
    ctx.globalCompositeOperation = add;
    ctx.globalAlpha = alpha;
    const hs = R * 8;
    ctx.drawImage(S.halo(color, 0.55), x - hs / 2, y - hs / 2, hs, hs);
    ctx.save(); ctx.translate(x, y); ctx.rotate(t * 0.04);
    const rs = R * 4.6;
    ctx.globalAlpha = alpha * 0.8;
    ctx.drawImage(S.rays(color), -rs / 2, -rs / 2, rs, rs);
    ctx.restore();
    ctx.globalAlpha = alpha;
    const g = ctx.createRadialGradient(x, y, 0, x, y, R * 1.25);
    if (this.theme.light) {
      g.addColorStop(0, '#fffaf0'); g.addColorStop(0.55, color); g.addColorStop(0.8, rgba(color, 0.6)); g.addColorStop(1, rgba(color, 0));
      ctx.globalCompositeOperation = 'source-over';
    } else {
      g.addColorStop(0, '#ffffff'); g.addColorStop(0.5, '#fffaf0'); g.addColorStop(0.78, color); g.addColorStop(1, rgba(color, 0));
    }
    ctx.fillStyle = g;
    ctx.beginPath(); ctx.arc(x, y, R * 1.25, 0, TAU); ctx.fill();
    ctx.globalAlpha = 1;
  }

  drawBlackHole(x, y, s, t, labels, vis) {
    const { ctx } = this;
    const grow = this.drag?.target?.type === 'blackhole' ? 1.4 : this.drag ? 1.12 : 1;
    const R = Math.max(BLACKHOLE.r * s * grow, 4);
    if (!vis(x, y, R * 4)) return;
    const tilt = -0.35;
    ctx.globalCompositeOperation = this.theme.light ? 'source-over' : 'lighter';
    ctx.globalAlpha = 0.5;
    const hs = R * 6;
    ctx.drawImage(S.halo('#ff7a3d', 0.4), x - hs / 2, y - hs / 2, hs, hs);
    ctx.globalAlpha = 1;
    const disk = (front) => {
      ctx.save();
      if (front) {
        ctx.beginPath();
        const c = Math.cos(tilt), sn = Math.sin(tilt);
        ctx.moveTo(x - c * R * 5, y - sn * R * 5); ctx.lineTo(x + c * R * 5, y + sn * R * 5);
        ctx.lineTo(x + c * R * 5 - sn * R * 5, y + sn * R * 5 + c * R * 5); ctx.lineTo(x - c * R * 5 - sn * R * 5, y - sn * R * 5 + c * R * 5);
        ctx.closePath(); ctx.clip();
      }
      ctx.translate(x, y); ctx.rotate(tilt); ctx.scale(1, 0.3); ctx.rotate(t * 0.35);
      ctx.drawImage(S.disk(), -R * 3.2, -R * 3.2, R * 6.4, R * 6.4);
      ctx.restore();
    };
    disk(false);
    ctx.globalCompositeOperation = 'source-over';
    ctx.fillStyle = '#000';
    ctx.beginPath(); ctx.arc(x, y, R * 0.95, 0, TAU); ctx.fill();
    ctx.strokeStyle = 'rgba(255,215,160,0.9)';
    ctx.lineWidth = Math.max(1, R * 0.08);
    ctx.beginPath(); ctx.arc(x, y, R * 1.02, 0, TAU); ctx.stroke();
    ctx.globalCompositeOperation = this.theme.light ? 'source-over' : 'lighter';
    disk(true);
    ctx.globalCompositeOperation = 'source-over';
    if (s > 0.2) labels.push({ x, y: y + R * 1.6 + 14, text: 'Black hole', sub: 'Archive', big: true });
  }

  drawBody(b, x, y, pr, t, add, dim, s) {
    const { ctx } = this;
    const a = b.bright * dim;
    const color = b.kind === 'comet' && b.note.dueAt < Date.now() ? '#ff5a5a' : b.color;
    switch (b.kind) {
      case 'planet': {
        ctx.globalCompositeOperation = 'source-over';
        ctx.globalAlpha = (0.55 + 0.45 * b.bright) * dim;
        const size = pr * 3.125;
        ctx.drawImage(S.planet(color), x - size / 2, y - size / 2, size, size);
        const cl = b.inf.checklist;
        if (cl.total && cl.done === cl.total) {
          ctx.strokeStyle = `rgba(255,215,120,${0.85 * dim})`;
          ctx.lineWidth = Math.max(1, pr * 0.16);
          ctx.beginPath(); ctx.ellipse(x, y, pr * 1.9, pr * 0.55, -0.4, 0, TAU); ctx.stroke();
        }
        if (s > 0.5 && cl.total) {
          const n = Math.min(cl.items.length, 12);
          for (let j = 0; j < n; j++) {
            const ang = t * 0.45 + (j * TAU) / n + rand01(b.id) * TAU;
            const mr = pr + 7 + (j % 2) * 4;
            const mx = x + Math.cos(ang) * mr, my = y + Math.sin(ang) * mr * 0.85;
            if (cl.items[j].done) {
              ctx.globalCompositeOperation = add; ctx.globalAlpha = dim;
              ctx.drawImage(S.star(color), mx - 6, my - 6, 12, 12);
            } else {
              ctx.globalCompositeOperation = 'source-over'; ctx.globalAlpha = 0.55 * dim;
              ctx.fillStyle = this.theme.light ? '#6a7090' : '#8a90b0';
              ctx.beginPath(); ctx.arc(mx, my, 1.9, 0, TAU); ctx.fill();
            }
          }
        }
        break;
      }
      case 'photo': {
        const bmp = store.state.thumbs.get(b.thumbId);
        ctx.globalCompositeOperation = add; ctx.globalAlpha = 0.6 * dim;
        const hs = pr * 5;
        ctx.drawImage(S.halo(color, 0.6), x - hs / 2, y - hs / 2, hs, hs);
        ctx.globalCompositeOperation = 'source-over'; ctx.globalAlpha = dim;
        if (bmp) ctx.drawImage(S.photoDisc(b.thumbId, bmp), x - pr, y - pr, pr * 2, pr * 2);
        else { const size = pr * 3.125; ctx.drawImage(S.planet(color), x - size / 2, y - size / 2, size, size); }
        break;
      }
      case 'pulsar': {
        ctx.globalCompositeOperation = add; ctx.globalAlpha = a;
        const size = pr * 6;
        ctx.drawImage(S.star(color), x - size / 2, y - size / 2, size, size);
        ctx.save(); ctx.translate(x, y); ctx.rotate(t * 2.2 + rand01(b.id) * TAU);
        ctx.fillStyle = rgba(color, 0.5 * dim);
        ctx.fillRect(-pr * 5, -0.8, pr * 10, 1.6);
        ctx.restore();
        const ph = (t * 0.8 + rand01(b.id)) % 1;
        ctx.strokeStyle = rgba(color, (1 - ph) * 0.6 * dim); ctx.lineWidth = 1.2;
        ctx.beginPath(); ctx.arc(x, y, pr * (1.4 + ph * 4), 0, TAU); ctx.stroke();
        break;
      }
      case 'comet': {
        const R = Math.hypot(b.x, b.y) || 1;
        const close = 1 - clamp((R - 74) / 326, 0, 1);
        const len = (36 + 120 * close) * Math.max(s, 0.25);
        const k = len / 240;
        ctx.globalCompositeOperation = add; ctx.globalAlpha = dim;
        ctx.save(); ctx.translate(x, y); ctx.rotate(Math.atan2(b.y, b.x));
        ctx.drawImage(S.tail(color), -16 * k, -32 * k * 1.4, 256 * k, 64 * k * 1.4);
        ctx.restore();
        const size = Math.max(pr * 7, 14);
        if (b.note.dueAt < Date.now()) {
          ctx.globalAlpha = (0.45 + 0.3 * Math.sin(t * 4)) * dim;
          const hs = size * 2.2;
          ctx.drawImage(S.halo('#ff4040', 0.7), x - hs / 2, y - hs / 2, hs, hs);
        }
        ctx.globalAlpha = dim;
        ctx.drawImage(S.star(color), x - size / 2, y - size / 2, size, size);
        break;
      }
      default: {
        ctx.globalCompositeOperation = add; ctx.globalAlpha = a;
        const size = pr * 6;
        ctx.drawImage(S.star(color), x - size / 2, y - size / 2, size, size);
      }
    }
    if (b.dark) {
      ctx.globalCompositeOperation = 'source-over'; ctx.globalAlpha = 0.9 * dim;
      ctx.strokeStyle = 'rgba(166,123,255,0.85)'; ctx.lineWidth = 1.2;
      ctx.beginPath(); ctx.arc(x, y, pr * 1.7 + 2, 0, TAU); ctx.stroke();
      ctx.fillStyle = 'rgba(10,0,30,0.85)';
      ctx.beginPath(); ctx.arc(x, y, Math.max(1.5, pr * 0.45), 0, TAU); ctx.fill();
    }
    if (b.pinned) {
      ctx.globalCompositeOperation = add;
      ctx.globalAlpha = (0.55 + 0.3 * Math.sin(t * 2 + rand01(b.id) * 6)) * dim;
      const ss = Math.max(pr * 10, 44);
      ctx.drawImage(S.spikes(color), x - ss / 2, y - ss / 2, ss, ss);
    }
    ctx.globalAlpha = 1;
  }

  // Cached text width: measuring text and switching fonts are slow in Safari, and labels
  // rarely change between frames.
  textWidth(font, text) {
    const key = font + '|' + text;
    let w = this.textW.get(key);
    if (w === undefined) {
      if (this.textW.size > 4000) this.textW.clear();
      if (this.curFont !== font) { this.ctx.font = font; this.curFont = font; }
      w = this.ctx.measureText(text).width;
      this.textW.set(key, w);
    }
    return w;
  }
  // Cached date strings (formatting dates with the locale is slow to do every frame).
  dateStr(kind, ms) {
    const key = kind + ms;
    let s = this.strCache.get(key);
    if (s === undefined) {
      if (this.strCache.size > 2000) this.strCache.clear();
      s = kind === 'day'
        ? new Date(ms).toLocaleDateString([], { weekday: 'short', month: 'short', day: 'numeric' })
        : new Date(ms).toLocaleString([], { weekday: 'short', hour: 'numeric', minute: '2-digit' });
      this.strCache.set(key, s);
    }
    return s;
  }

  drawLabels(labels) {
    const { ctx, theme: T } = this;
    ctx.globalCompositeOperation = 'source-over';
    ctx.textAlign = 'center';
    ctx.lineJoin = 'round';
    ctx.strokeStyle = T.outline;
    this.curFont = null; // font state may have changed elsewhere this frame
    const setFont = (f) => { if (this.curFont !== f) { ctx.font = f; this.curFont = f; } };
    const BIG = `700 13px ${ROUNDED}`, SMALL = `600 11.5px ${FONT}`, SUB = `500 10.5px ${FONT}`;
    let n = 0;
    const placed = [];
    labels.sort((a, b) => (b.big ? 1 : 0) - (a.big ? 1 : 0));
    for (const l of labels) {
      if (n > 160) break;
      if (l.x < -100 || l.x > this.cam.w + 100 || l.y < -20 || l.y > this.cam.h + 30) continue;
      const font = l.big ? BIG : SMALL;
      // skip labels that would overlap one already drawn (bigger labels win)
      const w = this.textWidth(font, l.text) / 2 + 4;
      const box = { x0: l.x - w, x1: l.x + w, y0: l.y - 12, y1: l.y + (l.sub || l.comet ? 16 : 4) };
      if (placed.some((p) => box.x0 < p.x1 && box.x1 > p.x0 && box.y0 < p.y1 && box.y1 > p.y0)) continue;
      placed.push(box);
      n++;
      setFont(font);
      ctx.lineWidth = 3;
      ctx.strokeText(l.text, l.x, l.y);
      ctx.fillStyle = T.text;
      ctx.fillText(l.text, l.x, l.y);
      let sub = l.sub;
      if (l.comet) sub = l.comet.dueAt < Date.now() ? 'Overdue' : this.dateStr('due', l.comet.dueAt);
      if (sub) {
        setFont(SUB);
        ctx.strokeText(sub, l.x, l.y + 13);
        ctx.fillStyle = l.comet && l.comet.dueAt < Date.now() ? '#ff7a7a' : T.dim;
        ctx.fillText(sub, l.x, l.y + 13);
      }
    }
  }

  constellationLabels(X, Y, labels) {
    const L = this.layout;
    if (this.adjFor !== L.edges) { // rebuilt only when the links change
      this.adjFor = L.edges;
      this.adj = new Map();
      for (const [a, b] of L.edges) {
        (this.adj.get(a.id) || this.adj.set(a.id, []).get(a.id)).push(b);
        (this.adj.get(b.id) || this.adj.set(b.id, []).get(b.id)).push(a);
      }
    }
    const adj = this.adj;
    for (const c of store.state.constellations) {
      const start = L.bodies.get(c.anchorId);
      if (!start || !adj.has(start.id)) continue;
      const seen = new Set([start.id]);
      const queue = [start];
      let sx = 0, sy = 0, minY = Infinity;
      while (queue.length) {
        const b = queue.pop();
        sx += b.x; sy += b.y; minY = Math.min(minY, b.y);
        for (const o of adj.get(b.id) || []) if (!seen.has(o.id)) { seen.add(o.id); queue.push(o); }
      }
      const n = seen.size;
      labels.push({ x: X(sx / n), y: Y(minY) - 22, text: '✦ ' + c.name, big: true });
    }
  }

  // ---------- liquid glass lens ----------
  // Re-draws the galaxy under each glass control slightly magnified in the middle and bent at
  // the edges, so the blurred glass on top looks like it refracts the stars behind it.
  // Safari copies the whole canvas every time a canvas is drawn onto itself, so the area under
  // each control is copied once into a separate buffer and the bends are drawn from there.
  drawLens() {
    const { ctx, canvas } = this;
    const dpr = this.dpr;
    const cw = canvas.width, ch = canvas.height;
    const buf = this.lensBuf ||= document.createElement('canvas');
    if (buf.width !== cw || buf.height !== ch) { buf.width = cw; buf.height = ch; }
    const bctx = buf.getContext('2d', { alpha: false });
    for (const g of this.lens) {
      if (!g || g.w < 4) continue;
      const x0 = clamp(Math.floor(g.x * dpr), 0, cw), y0 = clamp(Math.floor(g.y * dpr), 0, ch);
      const x1 = clamp(Math.ceil((g.x + g.w) * dpr), 0, cw), y1 = clamp(Math.ceil((g.y + g.h) * dpr), 0, ch);
      if (x1 - x0 > 0 && y1 - y0 > 0) bctx.drawImage(canvas, x0, y0, x1 - x0, y1 - y0, x0, y0, x1 - x0, y1 - y0);
    }
    ctx.save();
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.globalAlpha = 1;
    ctx.globalCompositeOperation = 'source-over';
    const rr = (x, y, w, h, r) => {
      r = Math.max(0, Math.min(r, w / 2, h / 2));
      ctx.moveTo(x + r, y); ctx.arcTo(x + w, y, x + w, y + h, r); ctx.arcTo(x + w, y + h, x, y + h, r);
      ctx.arcTo(x, y + h, x, y, r); ctx.arcTo(x, y, x + w, y, r); ctx.closePath();
    };
    const blit = (X, Y, W, H, m) => {
      let sw = W / m, sh = H / m;
      let sx = X + (W - sw) / 2, sy = Y + (H - sh) / 2;
      sx = clamp(sx, 0, cw - sw); sy = clamp(sy, 0, ch - sh);
      if (sw > cw || sh > ch) return;
      ctx.drawImage(buf, sx, sy, sw, sh, X, Y, W, H);
    };
    for (const g of this.lens) {
      if (!g || g.w < 4) continue;
      const X = g.x * dpr, Y = g.y * dpr, W = g.w * dpr, H = g.h * dpr, R = g.r * dpr;
      ctx.save();
      ctx.beginPath(); rr(X, Y, W, H, R); ctx.clip();
      blit(X, Y, W, H, 1.07);
      const band = Math.min(W, H) * 0.2;
      const steps = this.quality >= 2 ? [[0, 0.8], [band * 0.34, 0.86], [band * 0.67, 0.93]] : [[0, 0.82], [band * 0.5, 0.91]];
      for (const [inset, m] of steps) {
        ctx.save();
        ctx.beginPath();
        rr(X + inset, Y + inset, W - inset * 2, H - inset * 2, R - inset);
        rr(X + band, Y + band, W - band * 2, H - band * 2, R - band);
        ctx.clip('evenodd');
        blit(X, Y, W, H, m);
        ctx.restore();
      }
      ctx.restore();
    }
    ctx.restore();
  }

  sampleTint() {
    if (!this.lens.length) return;
    this.sampler ||= Object.assign(document.createElement('canvas'), { width: 4, height: 4 });
    const sctx = this.sampler.getContext('2d', { willReadFrequently: true });
    const dpr = this.dpr;
    this.lens.forEach((g, i) => {
      if (!g || g.w < 4) return;
      try {
        sctx.drawImage(this.canvas, g.x * dpr, g.y * dpr, g.w * dpr, g.h * dpr, 0, 0, 4, 4);
        const d = sctx.getImageData(0, 0, 4, 4).data;
        let sum = 0;
        for (let k = 0; k < d.length; k += 4) sum += 0.2126 * d[k] + 0.7152 * d[k + 1] + 0.0722 * d[k + 2];
        this.h.onGlassTint(i, sum / 16 / 255);
      } catch {}
    });
  }

  // ---------- effects ----------
  addEffect(e) { this.effects.push({ t0: performance.now(), ...e }); this.invalidate(); }
  ripple(x, y) { this.addEffect({ type: 'ripple', x, y, dur: 450 }); }
  warp(x, y) {
    const rays = Array.from({ length: 90 }, () => ({ a: Math.random() * TAU, d: 10 + Math.random() * 80, w: 0.6 + Math.random() * 1.4 }));
    this.addEffect({ type: 'warp', x, y, dur: 480, rays });
  }
  supernova(id) {
    const b = this.layout.bodies.get(id);
    if (!b) return;
    const parts = Array.from({ length: 46 }, () => ({ a: Math.random() * TAU, v: 0.4 + Math.random() * 1.2, r: 1 + Math.random() * 2.2 }));
    this.addEffect({ type: 'nova', wx: b.x, wy: b.y, color: b.color, dur: 1100, parts });
  }
  swallow(id) {
    const b = this.layout.bodies.get(id);
    if (!b) return;
    this.addEffect({ type: 'swallow', wx: b.x, wy: b.y, color: b.color, r: b.r, dur: 1000 });
  }
  burst(id) {
    const b = this.layout.bodies.get(id);
    if (b) b.popAt = performance.now();
    this.invalidate();
  }
  drawEffects(now, X, Y, add) {
    const { ctx } = this;
    const s = this.cam.scale;
    this.effects = this.effects.filter((e) => now - e.t0 < e.dur);
    for (const e of this.effects) {
      const p = clamp((now - e.t0) / e.dur, 0, 1);
      if (e.type === 'ripple') {
        ctx.globalCompositeOperation = 'source-over';
        ctx.strokeStyle = rgba(this.theme.light ? '#3a5bd9' : '#ffffff', 0.5 * (1 - p));
        ctx.lineWidth = 1.5;
        ctx.beginPath(); ctx.arc(e.x, e.y, 6 + p * 30, 0, TAU); ctx.stroke();
      } else if (e.type === 'warp') {
        ctx.globalCompositeOperation = add;
        const W = Math.max(this.cam.w, this.cam.h);
        ctx.strokeStyle = this.theme.light ? 'rgba(40,60,160,0.5)' : 'rgba(220,230,255,0.75)';
        for (const r of e.rays) {
          const r1 = r.d + p * p * W * 0.9;
          const r2 = r1 + 20 + p * p * W * 0.7;
          ctx.globalAlpha = (1 - p) * 0.9;
          ctx.lineWidth = r.w;
          ctx.beginPath();
          ctx.moveTo(e.x + Math.cos(r.a) * r1, e.y + Math.sin(r.a) * r1);
          ctx.lineTo(e.x + Math.cos(r.a) * r2, e.y + Math.sin(r.a) * r2);
          ctx.stroke();
        }
        ctx.globalAlpha = 1;
      } else if (e.type === 'nova') {
        const x = X(e.wx), y = Y(e.wy);
        ctx.globalCompositeOperation = add;
        const flash = Math.max(0, 1 - p * 2.5);
        if (flash) {
          ctx.globalAlpha = flash;
          const fs = 40 + p * 300;
          ctx.drawImage(S.star('#ffffff'), x - fs / 2, y - fs / 2, fs, fs);
        }
        ctx.globalAlpha = 1 - p;
        ctx.strokeStyle = rgba(e.color, 0.9);
        ctx.lineWidth = 2 * (1 - p) + 0.5;
        ctx.beginPath(); ctx.arc(x, y, 8 + p * 90, 0, TAU); ctx.stroke();
        for (const q of e.parts) {
          const d = 6 + q.v * p * 110;
          ctx.globalAlpha = (1 - p) * 0.9;
          const ps = q.r * 5;
          ctx.drawImage(S.star(e.color), x + Math.cos(q.a) * d - ps / 2, y + Math.sin(q.a) * d - ps / 2, ps, ps);
        }
        ctx.globalAlpha = 1;
      } else if (e.type === 'swallow') {
        const ang0 = Math.atan2(e.wy - BLACKHOLE.y, e.wx - BLACKHOLE.x);
        const d0 = Math.hypot(e.wy - BLACKHOLE.y, e.wx - BLACKHOLE.x);
        const q = p * p;
        const d = d0 * (1 - q), ang = ang0 + q * 7;
        const x = X(BLACKHOLE.x + Math.cos(ang) * d), y = Y(BLACKHOLE.y + Math.sin(ang) * d);
        ctx.globalCompositeOperation = add;
        ctx.globalAlpha = 1 - q * 0.8;
        const size = Math.max(4, e.r * s * 6 * (1 - q));
        ctx.drawImage(S.star(e.color), x - size / 2, y - size / 2, size, size);
        if (p > 0.85) {
          const f = (p - 0.85) / 0.15;
          ctx.globalAlpha = 1 - f;
          ctx.strokeStyle = 'rgba(255,200,140,0.9)'; ctx.lineWidth = 2;
          ctx.beginPath(); ctx.arc(X(BLACKHOLE.x), Y(BLACKHOLE.y), BLACKHOLE.r * s * (1.1 + f * 1.2), 0, TAU); ctx.stroke();
        }
        ctx.globalAlpha = 1;
      }
    }
  }

  // ---------- shooting star (daily resurfacing) ----------
  launchShootingStar(noteId) {
    const W = this.cam.w, H = this.cam.h;
    const fromLeft = Math.random() < 0.5;
    const y0 = H * (0.18 + Math.random() * 0.25);
    this.shooting = {
      noteId, t0: performance.now(), dur: 3400,
      x0: fromLeft ? -40 : W + 40, y0, x1: fromLeft ? W + 40 : -40, y1: y0 + H * (0.15 + Math.random() * 0.2),
    };
    this.invalidate();
  }
  shootingPos(now) {
    const sh = this.shooting;
    const p = (now - sh.t0) / sh.dur;
    const e = p < 0.5 ? p * 0.8 : 0.4 + (p - 0.5) * 1.2; // slow down in the middle so it's tappable
    return { p, x: sh.x0 + (sh.x1 - sh.x0) * e, y: sh.y0 + (sh.y1 - sh.y0) * e };
  }
  drawShootingStar(now, add) {
    const { ctx } = this;
    const { p, x, y } = this.shootingPos(now);
    if (p >= 1) { this.shooting = null; return; }
    const sh = this.shooting;
    const ang = Math.atan2(sh.y1 - sh.y0, sh.x1 - sh.x0);
    const len = 150;
    const g = ctx.createLinearGradient(x, y, x - Math.cos(ang) * len, y - Math.sin(ang) * len);
    const c = this.theme.light ? '40,60,170' : '255,255,255';
    g.addColorStop(0, `rgba(${c},0.95)`); g.addColorStop(1, `rgba(${c},0)`);
    ctx.globalCompositeOperation = add;
    ctx.strokeStyle = g; ctx.lineWidth = 2.2; ctx.lineCap = 'round';
    ctx.beginPath(); ctx.moveTo(x, y); ctx.lineTo(x - Math.cos(ang) * len, y - Math.sin(ang) * len); ctx.stroke();
    ctx.drawImage(S.star('#ffe9a8'), x - 14, y - 14, 28, 28);
    ctx.lineCap = 'butt';
  }

  // ---------- picking & dragging ----------
  pick(sx, sy) {
    const cam = this.cam, s = cam.scale;
    if (this.shooting) {
      const pos = this.shootingPos(performance.now());
      if (Math.hypot(pos.x - sx, pos.y - sy) < 46) return { type: 'shooting', id: this.shooting.noteId };
    }
    let best = null, bestD = Infinity;
    for (const b of this.layout.list) {
      if (this.timeWarp && b.createdAt > this.timeWarp) continue;
      const [x, y] = cam.toScreen(b.x, b.y);
      const d = Math.hypot(x - sx, y - sy);
      const hitR = Math.max(b.r * s * 1.5, 18);
      if (d < hitR && d < bestD) { best = { type: 'note', id: b.id, b }; bestD = d; }
    }
    if (best) return best;
    for (const sb of this.layout.sysList) {
      const [x, y] = cam.toScreen(sb.x, sb.y);
      if (Math.hypot(x - sx, y - sy) < Math.max(sb.r * s * 1.4, 22)) return { type: 'system', id: sb.id, sb };
    }
    {
      const [x, y] = cam.toScreen(SUN.x, SUN.y);
      if (Math.hypot(x - sx, y - sy) < Math.max(SUN.r * s * 1.3, 24)) return { type: 'sun' };
    }
    {
      const [x, y] = cam.toScreen(BLACKHOLE.x, BLACKHOLE.y);
      if (Math.hypot(x - sx, y - sy) < Math.max(BLACKHOLE.r * s * 2, 26)) return { type: 'blackhole' };
    }
    {
      const [x, y] = cam.toScreen(NEBULA.x, NEBULA.y);
      if (Math.hypot(x - sx, y - sy) < this.layout.nebulaR * s) return { type: 'nebula' };
    }
    return null;
  }

  startDrag(hit) {
    if (!hit) return;
    if (hit.type === 'note') { hit.b.dragging = true; this.drag = { type: 'note', b: hit.b, id: hit.id, target: null }; }
    else if (hit.type === 'system') { hit.sb.dragging = true; this.drag = { type: 'system', sb: hit.sb, id: hit.id, target: null }; }
    haptic(10);
    this.invalidate();
  }
  moveDrag(sx, sy) {
    const d = this.drag;
    if (!d) return;
    d.sx = sx; d.sy = sy;
    const [wx, wy] = this.cam.toWorld(sx, sy);
    if (d.type === 'system') { d.sb.x = wx; d.sb.y = wy; this.invalidate(); return; }
    d.b.x = wx; d.b.y = wy;
    const s = this.cam.scale;
    let target = null;
    const near = (x, y, r) => { const [px, py] = this.cam.toScreen(x, y); return Math.hypot(px - sx, py - sy) < r; };
    if (near(BLACKHOLE.x, BLACKHOLE.y, Math.max(BLACKHOLE.r * s * 2.2, 46))) target = { type: 'blackhole' };
    else if (near(SUN.x, SUN.y, Math.max(SUN.r * s * 1.5, 40))) target = { type: 'sun' };
    else {
      for (const sb of this.layout.sysList) if (near(sb.x, sb.y, Math.max(sb.r * s * 1.6, 36))) { target = { type: 'system', id: sb.id }; break; }
      if (!target) {
        for (const b of this.layout.list) {
          if (b === d.b) continue;
          if (near(b.x, b.y, Math.max(b.r * s * 1.6, 22))) { target = { type: 'note', id: b.id, b }; break; }
        }
      }
      if (!target && near(NEBULA.x, NEBULA.y, this.layout.nebulaR * s)) target = { type: 'nebula' };
    }
    if (target?.type !== d.target?.type || target?.id !== d.target?.id) { if (target) haptic(6); }
    d.target = target;
    this.invalidate();
  }
  endDrag() {
    const d = this.drag;
    this.drag = null;
    if (!d) return null;
    if (d.type === 'note') d.b.dragging = false;
    if (d.type === 'system') d.sb.dragging = false;
    this.invalidate();
    return d;
  }
  edgePan(dt) {
    const d = this.drag;
    if (!d || d.sx == null) return;
    const m = 44, sp = 0.5 * dt;
    let dx = 0, dy = 0;
    if (d.sx < m) dx = sp; else if (d.sx > this.cam.w - m) dx = -sp;
    if (d.sy < m + 40) dy = sp; else if (d.sy > this.cam.h - m - 60) dy = -sp;
    if (dx || dy) { this.cam.panBy(dx, dy); this.moveDrag(d.sx, d.sy); }
  }

  attach() {
    attachGestures(this.canvas, this.cam, {
      onInteract: () => { this.lastInteract = performance.now(); this.invalidate(); },
      onPanStart: () => this.h.onPanStart?.(),
      onTap: (x, y) => { this.ripple(x, y); this.h.onTap?.(this.pick(x, y), x, y); },
      onDoubleTap: (x, y) => {
        const hit = this.pick(x, y);
        if (hit?.type === 'note') this.h.onOpen?.(hit.id, x, y);
        else { const [wx, wy] = this.cam.toWorld(x, y); this.cam.flyTo(wx, wy, this.cam.scale * 2.2, 420); this.invalidate(); }
      },
      onLongPress: (x, y) => {
        const hit = this.pick(x, y);
        if (hit?.type === 'note' || hit?.type === 'system') { this.pressHit = hit; haptic(12); this.selected = hit.type === 'note' ? hit.id : this.selected; this.invalidate(); return true; }
        return false;
      },
      onLongPressEnd: () => { const hit = this.pressHit; this.pressHit = null; if (hit) this.h.onLongPress?.(hit); },
      onDragStart: () => { if (this.pressHit) this.startDrag(this.pressHit); this.pressHit = null; this.h.onDragStart?.(); },
      onDragMove: (x, y) => this.moveDrag(x, y),
      onDragEnd: () => { const d = this.endDrag(); if (d) this.h.onDrop?.(d); },
      onDragCancel: () => { this.endDrag(); this.pressHit = null; },
    });
  }

  // ---------- camera helpers ----------
  focusNote(id, { scale = 1.15, offsetY = 90, ms = 750 } = {}) {
    const b = this.layout.bodies.get(id);
    if (!b) return false;
    this.cam.flyTo(b.tx ?? b.x, b.ty ?? b.y, Math.max(this.cam.scale, scale), ms, offsetY);
    this.invalidate();
    return true;
  }
  focusPoint(x, y, scale, offsetY = 0) { this.cam.flyTo(x, y, scale, 750, offsetY); this.invalidate(); }
  fitAll(ms = 800) { this.cam.fitBounds(this.layout.bounds(), { ms, top: 110, bottom: 130 }); this.invalidate(); }
  fitBodies(ids, insets) {
    const bodies = ids.map((id) => this.layout.bodies.get(id)).filter(Boolean);
    const b = this.layout.boundsOf(bodies);
    if (b) { this.cam.fitBounds(b, { maxScale: 1.2, ...insets }); this.invalidate(); }
  }
  screenPos(id) {
    const b = this.layout.bodies.get(id);
    return b ? this.cam.toScreen(b.x, b.y) : [this.cam.w / 2, this.cam.h / 2];
  }
}
