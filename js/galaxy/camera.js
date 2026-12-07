// Camera (pan/zoom/fly) and touch gestures for the galaxy canvas.
import { clamp, easeInOut, lerp } from '../util.js';

export const MIN_SCALE = 0.05;
export const MAX_SCALE = 4;

export class Camera {
  constructor() {
    this.x = 0; this.y = 0; this.scale = 0.4;
    this.w = 1; this.h = 1;
    this.vx = 0; this.vy = 0;     // inertia, screen px per ms
    this.flight = null;
    this.held = false;            // a finger is down
  }
  toScreen(wx, wy) { return [(wx - this.x) * this.scale + this.w / 2, (wy - this.y) * this.scale + this.h / 2]; }
  toWorld(sx, sy) { return [(sx - this.w / 2) / this.scale + this.x, (sy - this.h / 2) / this.scale + this.y]; }
  panBy(dx, dy) { this.x -= dx / this.scale; this.y -= dy / this.scale; }
  zoomAt(factor, sx, sy) {
    const [wx, wy] = this.toWorld(sx, sy);
    this.scale = clamp(this.scale * factor, MIN_SCALE, MAX_SCALE);
    const [nx, ny] = this.toWorld(sx, sy);
    this.x += wx - nx; this.y += wy - ny;
  }
  stop() { this.vx = this.vy = 0; this.flight = null; }

  // Fly to a world point. offsetY shifts the target up/down on screen (px), e.g. to clear a card.
  flyTo(x, y, scale = this.scale, ms = 750, offsetY = 0) {
    scale = clamp(scale, MIN_SCALE, MAX_SCALE);
    const from = { x: this.x, y: this.y, s: Math.log(this.scale) };
    const to = { x, y: y + offsetY / scale, s: Math.log(scale) };
    const distPx = Math.hypot(to.x - from.x, to.y - from.y) * Math.min(this.scale, scale);
    const hop = clamp(Math.log(distPx / Math.max(this.w, 1)) * 0.6, 0, 1.6);
    this.vx = this.vy = 0;
    this.flight = { from, to, t0: performance.now(), ms, hop };
  }

  fitBounds(b, { top = 80, bottom = 140, left = 24, right = 24, maxScale = 1.4, ms = 750 } = {}) {
    const bw = Math.max(b.maxX - b.minX, 1), bh = Math.max(b.maxY - b.minY, 1);
    const aw = Math.max(this.w - left - right, 50), ah = Math.max(this.h - top - bottom, 50);
    const scale = clamp(Math.min(aw / bw, ah / bh), MIN_SCALE, maxScale);
    const cx = (b.minX + b.maxX) / 2, cy = (b.minY + b.maxY) / 2;
    // shift so the box centers in the available area, not the whole screen
    const offX = (left - right) / 2 / scale, offY = (top - bottom) / 2 / scale;
    if (ms) this.flyTo(cx - offX, cy - offY, scale, ms);
    else { this.x = cx - offX; this.y = cy - offY; this.scale = scale; }
  }

  // Advance animations. Returns true while moving.
  update(dt) {
    if (this.flight) {
      const f = this.flight;
      const t = clamp((performance.now() - f.t0) / f.ms, 0, 1);
      const e = easeInOut(t);
      this.x = lerp(f.from.x, f.to.x, e);
      this.y = lerp(f.from.y, f.to.y, e);
      this.scale = Math.exp(lerp(f.from.s, f.to.s, e) - f.hop * Math.sin(Math.PI * e));
      if (t >= 1) this.flight = null;
      return true;
    }
    if (!this.held && (Math.abs(this.vx) > 0.01 || Math.abs(this.vy) > 0.01)) {
      this.panBy(this.vx * dt, this.vy * dt);
      const k = Math.pow(0.93, dt / 16.7);
      this.vx *= k; this.vy *= k;
      return true;
    }
    this.vx = this.vy = 0;
    return false;
  }
}

// Pointer gestures: pan with inertia, pinch zoom, tap, double tap, long press, drag after long press.
export function attachGestures(el, cam, h) {
  const pts = new Map();
  let mode = null;            // 'pan' | 'pinch' | 'drag'
  let start = null;           // {x, y, t}
  let moved = false;
  let lpTimer = null;
  let lastTap = { t: 0, x: 0, y: 0 };
  let pinch = null;
  let samples = [];
  const TAP_SLOP = 9;

  const local = (e) => { const r = el.getBoundingClientRect(); return [e.clientX - r.left, e.clientY - r.top]; };
  const clearLP = () => { clearTimeout(lpTimer); lpTimer = null; };

  el.addEventListener('pointerdown', (e) => {
    try { el.setPointerCapture?.(e.pointerId); } catch {}
    const [x, y] = local(e);
    pts.set(e.pointerId, { x, y });
    cam.held = true;
    cam.vx = cam.vy = 0;
    if (cam.flight) cam.flight = null;
    h.onInteract?.();
    if (pts.size === 1) {
      start = { x, y, t: performance.now() };
      moved = false;
      mode = 'pan';
      samples = [{ x, y, t: performance.now() }];
      clearLP();
      lpTimer = setTimeout(() => {
        lpTimer = null;
        if (!moved && pts.size === 1) {
          const ok = h.onLongPress?.(start.x, start.y);
          if (ok) mode = 'drag-wait';
        }
      }, 430);
    } else if (pts.size === 2) {
      clearLP();
      if (mode === 'drag' || mode === 'drag-wait') h.onDragCancel?.();
      mode = 'pinch';
      const [a, b] = [...pts.values()];
      pinch = { d: Math.hypot(a.x - b.x, a.y - b.y), mx: (a.x + b.x) / 2, my: (a.y + b.y) / 2 };
    }
  });

  el.addEventListener('pointermove', (e) => {
    if (!pts.has(e.pointerId)) { h.onHover?.(...local(e)); return; }
    const [x, y] = local(e);
    const p = pts.get(e.pointerId);
    const dx = x - p.x, dy = y - p.y;
    p.x = x; p.y = y;
    if (start && Math.hypot(x - start.x, y - start.y) > TAP_SLOP) {
      if (!moved) { moved = true; if (mode === 'pan') { clearLP(); h.onPanStart?.(); } }
    }
    if (mode === 'drag-wait' && moved) { mode = 'drag'; h.onDragStart?.(x, y); }
    if (mode === 'drag') { h.onDragMove?.(x, y); return; }
    if (mode === 'pan' && moved) {
      cam.panBy(dx, dy);
      const now = performance.now();
      samples.push({ x, y, t: now });
      while (samples.length > 2 && now - samples[0].t > 90) samples.shift();
      h.onInteract?.();
    } else if (mode === 'pinch' && pts.size >= 2) {
      const [a, b] = [...pts.values()];
      const d = Math.hypot(a.x - b.x, a.y - b.y);
      const mx = (a.x + b.x) / 2, my = (a.y + b.y) / 2;
      cam.panBy(mx - pinch.mx, my - pinch.my);
      if (pinch.d > 0) cam.zoomAt(d / pinch.d, mx, my);
      pinch = { d, mx, my };
      h.onInteract?.();
    }
  });

  const end = (e) => {
    if (!pts.has(e.pointerId)) return;
    const [x, y] = local(e);
    pts.delete(e.pointerId);
    clearLP();
    if (mode === 'pinch') {
      if (pts.size === 1) {
        // continue as pan with the remaining finger, without inertia jump
        const [p] = [...pts.values()];
        mode = 'pan'; moved = true; start = { x: p.x, y: p.y, t: performance.now() };
        samples = [{ x: p.x, y: p.y, t: performance.now() }];
      }
      if (pts.size === 0) { mode = null; cam.held = false; }
      return;
    }
    if (pts.size > 0) return;
    cam.held = false;
    const cancelled = e.type === 'pointercancel';
    if (mode === 'drag') { cancelled ? h.onDragCancel?.() : h.onDragEnd?.(x, y); mode = null; return; }
    if (mode === 'drag-wait') { h.onLongPressEnd?.(x, y); mode = null; return; }
    if (mode === 'pan' && !moved && !cancelled) {
      const now = performance.now();
      if (now - lastTap.t < 320 && Math.hypot(x - lastTap.x, y - lastTap.y) < 30) {
        lastTap.t = 0;
        h.onDoubleTap?.(x, y);
      } else {
        lastTap = { t: now, x, y };
        h.onTap?.(x, y);
      }
    } else if (mode === 'pan' && moved && samples.length >= 2) {
      const a = samples[0], b = samples[samples.length - 1];
      const dt = Math.max(b.t - a.t, 1);
      if (performance.now() - b.t < 60) {
        cam.vx = clamp((b.x - a.x) / dt, -4, 4);
        cam.vy = clamp((b.y - a.y) / dt, -4, 4);
      }
      h.onPanEnd?.();
    }
    mode = null;
    h.onInteract?.();
  };
  el.addEventListener('pointerup', end);
  el.addEventListener('pointercancel', end);

  el.addEventListener('wheel', (e) => {
    e.preventDefault();
    const [x, y] = local(e);
    if (e.ctrlKey) cam.zoomAt(Math.exp(-e.deltaY * 0.01), x, y);
    else if (Math.abs(e.deltaX) > Math.abs(e.deltaY) * 0.5 && !e.shiftKey) cam.panBy(-e.deltaX, -e.deltaY);
    else cam.zoomAt(Math.exp(-e.deltaY * 0.0016), x, y);
    cam.flight = null;
    h.onInteract?.();
    h.onPanStart?.();
  }, { passive: false });

  // Safari: stop page-level pinch zoom
  el.addEventListener('gesturestart', (e) => e.preventDefault());
  el.addEventListener('contextmenu', (e) => e.preventDefault());
}
