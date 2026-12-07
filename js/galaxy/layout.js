// Where everything sits in the galaxy: the Today sun, comets, star systems with orbits,
// the Nebula inbox, the black hole, and the optional Gravity simulation.
import * as store from '../store.js';
import { rand01, clamp } from '../util.js';

export const SUN = { x: 0, y: 0, r: 52 };
export const NEBULA = { x: -340, y: 450 };
export const BLACKHOLE = { x: 370, y: -430, r: 40 };
export const COMET_RINGS = [
  { h: 1, label: '1 hour' }, { h: 24, label: '1 day' }, { h: 168, label: '1 week' }, { h: 720, label: '1 month' },
];
const TAU = Math.PI * 2;

// Distance from the Today sun for a due date: closer = sooner.
export function cometRadius(dueAt, now = Date.now()) {
  const hours = (dueAt - now) / 3600000;
  if (hours <= 0) return 74 + Math.min(10, -hours * 0.5);
  return Math.min(400, 96 + 95 * Math.log10(1 + hours));
}
export const ringRadius = (h) => 96 + 95 * Math.log10(1 + h);

function bodyRadius(kind, inf) {
  switch (kind) {
    case 'planet': return 7 + Math.min(6, inf.checklist.total * 0.6);
    case 'photo': return 13;
    case 'pulsar': return 7;
    case 'comet': return 6;
    default: return inf.size;
  }
}

export class Layout {
  constructor() {
    this.bodies = new Map();
    this.systems = new Map();
    this.list = [];
    this.sysList = [];
    this.edges = [];
    this.nebulaR = 120;
    this.inboxCount = 0;
    this.time = 0;
    this.gravity = false;
    this.alpha = 0;
  }

  rebuild() {
    const now = Date.now();
    const notes = store.notesIn();
    const systems = store.systemsIn();
    const seenSys = new Set();
    for (const s of systems) {
      let sb = this.systems.get(s.id);
      if (!sb) { sb = { id: s.id, x: null, y: null, tx: 0, ty: 0 }; this.systems.set(s.id, sb); }
      Object.assign(sb, { system: s, members: [], name: s.name, color: s.color });
      seenSys.add(s.id);
    }
    for (const id of [...this.systems.keys()]) if (!seenSys.has(id)) this.systems.delete(id);

    const seen = new Set();
    const inbox = [];
    const comets = [];
    for (const n of notes) {
      const inf = store.info(n);
      let b = this.bodies.get(n.id);
      if (!b) { b = { id: n.id, x: null, y: null, born: now }; this.bodies.set(n.id, b); }
      const kind = inf.kind;
      Object.assign(b, {
        note: n, inf, kind, dark: !!n.locked, pinned: !!n.pinned,
        color: n.locked ? '#a67bff' : inf.color,
        r: bodyRadius(kind, inf), bright: store.brightness(n), createdAt: n.createdAt,
        thumbId: n.attachment?.kind === 'image' ? n.attachment.id : null,
      });
      seen.add(n.id);
      if (kind === 'comet') { b.orbit = { comet: true, a0: rand01(n.id) * TAU }; comets.push(b); }
      else if (n.systemId && this.systems.has(n.systemId)) this.systems.get(n.systemId).members.push(b);
      else inbox.push(b);
    }
    for (const id of [...this.bodies.keys()]) if (!seen.has(id)) this.bodies.delete(id);

    // Orbits: pinned first, then grouped by tag so related notes sit together
    for (const sb of this.systems.values()) {
      const m = sb.members.sort((a, b) =>
        (b.pinned - a.pinned) || (a.inf.tags[0] || '~').localeCompare(b.inf.tags[0] || '~') || a.createdAt - b.createdAt);
      sb.r = 22 + Math.min(18, Math.sqrt(m.length) * 4);
      let ring = 0, idx = 0, R = sb.r + 44, cap = Math.max(5, Math.floor((TAU * R) / 32));
      const rings = [];
      for (const b of m) {
        if (idx >= cap) { rings.push({ R, count: idx }); ring++; idx = 0; R += 34; cap = Math.floor((TAU * R) / 32); }
        b._ring = ring; b._idx = idx++;
      }
      rings.push({ R, count: idx });
      const phase = rand01(sb.id) * TAU;
      for (const b of m) {
        const rg = rings[b._ring];
        b.orbit = { sys: sb, R: rg.R, a0: phase + b._ring * 0.7 + (TAU * b._idx) / rg.count, speed: 0.035 / (1 + b._ring * 0.6) };
      }
      sb.ringRadii = m.length ? rings.map((r) => r.R) : [];
      sb.extent = (m.length ? R : sb.r) + 26;
    }

    // Nebula inbox
    this.inboxCount = inbox.length;
    this.nebulaR = 110 + Math.sqrt(inbox.length) * 16;
    for (const b of inbox) {
      b.orbit = {
        nebula: true, a: rand01(b.id, 1) * TAU,
        rr: Math.sqrt(rand01(b.id, 2)) * (this.nebulaR - 22) + 8, phase: rand01(b.id, 3) * TAU,
      };
    }
    this.placeSystems();
    this.list = [...this.bodies.values()];
    this.sysList = [...this.systems.values()];
    this.edges = store.linkEdges().map(([a, b]) => [this.bodies.get(a), this.bodies.get(b)]).filter(([a, b]) => a && b);
    if (this.gravity) this.startGravity();
  }

  placeSystems() {
    const list = [...this.systems.values()].sort((a, b) => a.system.createdAt - b.system.createdAt);
    list.forEach((sb, i) => {
      if (sb.system.manual) { sb.tx = sb.system.x; sb.ty = sb.system.y; return; }
      const a = 0.35 + i * 2.39996;
      const rad = 700 + i * 90 + sb.extent * 0.5;
      const portrait = window.innerHeight > window.innerWidth;
      sb.tx = Math.cos(a) * rad * (portrait ? 0.72 : 1.15); sb.ty = Math.sin(a) * rad * (portrait ? 1.3 : 0.85);
    });
    const avoid = [
      { x: 0, y: 0, r: 440 },
      { x: NEBULA.x, y: NEBULA.y, r: this.nebulaR + 40 },
      { x: BLACKHOLE.x, y: BLACKHOLE.y, r: 150 },
    ];
    for (let it = 0; it < 60; it++) {
      let movedAny = false;
      for (let i = 0; i < list.length; i++) {
        const a = list[i];
        for (let j = i + 1; j < list.length; j++) {
          const b = list[j];
          const dx = b.tx - a.tx, dy = b.ty - a.ty;
          const d = Math.hypot(dx, dy) || 1;
          const min = a.extent + b.extent + 80;
          if (d < min) {
            const push = (min - d);
            const ux = dx / d, uy = dy / d;
            const am = !a.system.manual, bm = !b.system.manual;
            if (am && bm) { a.tx -= ux * push / 2; a.ty -= uy * push / 2; b.tx += ux * push / 2; b.ty += uy * push / 2; }
            else if (am) { a.tx -= ux * push; a.ty -= uy * push; }
            else if (bm) { b.tx += ux * push; b.ty += uy * push; }
            movedAny = true;
          }
        }
        if (a.system.manual) continue;
        for (const z of avoid) {
          const dx = a.tx - z.x, dy = a.ty - z.y;
          const d = Math.hypot(dx, dy) || 1;
          const min = z.r + a.extent;
          if (d < min) { a.tx = z.x + (dx / d) * min; a.ty = z.y + (dy / d) * min; movedAny = true; }
        }
      }
      if (!movedAny) break;
    }
  }

  setGravity(on) {
    this.gravity = on;
    if (on) this.startGravity();
    else for (const b of this.list) b.sim = null;
  }
  startGravity() {
    for (const b of this.list) {
      if (b.kind === 'comet') { b.sim = null; continue; }
      b.sim = b.sim || { x: b.x ?? 0, y: b.y ?? 0, vx: 0, vy: 0 };
    }
    this.alpha = 1;
  }
  stepGravity() {
    const bodies = this.list.filter((b) => b.sim);
    const a = this.alpha;
    const CELL = 110, CELL2 = CELL * CELL;
    // Numeric cell keys: much cheaper than building strings for every lookup.
    const key = (cx, cy) => (cx + 4096) * 8192 + (cy + 4096);
    const grid = new Map();
    for (const b of bodies) {
      b.cx = Math.floor(b.sim.x / CELL); b.cy = Math.floor(b.sim.y / CELL);
      const k = key(b.cx, b.cy);
      const cell = grid.get(k);
      if (cell) cell.push(b); else grid.set(k, [b]);
      b.fx = 0; b.fy = 0;
    }
    for (const b of bodies) {
      const bx = b.sim.x, by = b.sim.y;
      for (let i = -1; i <= 1; i++) for (let j = -1; j <= 1; j++) {
        const cell = grid.get(key(b.cx + i, b.cy + j));
        if (!cell) continue;
        for (let n = 0; n < cell.length; n++) {
          const o = cell[n];
          if (o === b) continue;
          const dx = bx - o.sim.x, dy = by - o.sim.y;
          const d2 = dx * dx + dy * dy;
          if (d2 > CELL2) continue;
          const d = Math.sqrt(d2) || 0.1;
          const f = (1400 / (d2 > 36 ? d2 : 36)) * a / d;
          b.fx += dx * f; b.fy += dy * f;
        }
      }
      // anchor to home (system or nebula)
      const sys = b.orbit?.sys;
      const hx = sys ? sys.x : NEBULA.x, hy = sys ? sys.y : NEBULA.y, rest = sys ? sys.r + 55 : 40;
      const dx = hx - bx, dy = hy - by;
      const d = Math.hypot(dx, dy) || 1;
      const f = (d - rest) * 0.03 * a / d;
      b.fx += dx * f; b.fy += dy * f;
    }
    for (const [p, q] of this.edges) {
      if (!p.sim || !q.sim) continue;
      const dx = q.sim.x - p.sim.x, dy = q.sim.y - p.sim.y;
      const d = Math.hypot(dx, dy) || 1;
      const f = (d - 60) * 0.05 * a;
      p.fx += (dx / d) * f; p.fy += (dy / d) * f;
      q.fx -= (dx / d) * f; q.fy -= (dy / d) * f;
    }
    const tags = new Map();
    for (const b of bodies) for (const t of b.inf.tags) {
      const c = tags.get(t) || tags.set(t, { x: 0, y: 0, n: 0 }).get(t);
      c.x += b.sim.x; c.y += b.sim.y; c.n++;
    }
    // Shared tags pull notes together, gently, so systems keep their shape.
    // Tags on a large share of notes say little about relatedness, so they are ignored.
    const generic = Math.max(12, bodies.length * 0.15);
    for (const b of bodies) for (const t of b.inf.tags) {
      const c = tags.get(t);
      if (c.n < 2 || c.n > generic) continue;
      b.fx += (c.x / c.n - b.sim.x) * 0.008 * a;
      b.fy += (c.y / c.n - b.sim.y) * 0.008 * a;
    }
    for (const b of bodies) {
      const s = b.sim;
      s.vx = (s.vx + clamp(b.fx, -30, 30)) * 0.8;
      s.vy = (s.vy + clamp(b.fy, -30, 30)) * 0.8;
      s.x += s.vx; s.y += s.vy;
    }
    this.alpha *= 0.986;
  }

  // Advance positions. Returns true while things are visibly moving (not counting slow orbits).
  update(dt, motion) {
    if (motion) this.time += dt / 1000;
    const now = Date.now();
    const k = 1 - Math.exp(-dt * 0.009);
    let anim = false;
    for (const sb of this.systems.values()) {
      if (sb.x == null) { sb.x = sb.tx; sb.y = sb.ty; continue; }
      if (sb.dragging) continue;
      const dx = sb.tx - sb.x, dy = sb.ty - sb.y;
      if (Math.abs(dx) + Math.abs(dy) > 0.5) { sb.x += dx * k; sb.y += dy * k; anim = true; }
    }
    if (this.gravity && this.alpha > 0.015) { this.stepGravity(); this.stepGravity(); anim = true; }
    const t = this.time;
    for (const b of this.list) {
      let tx, ty;
      const o = b.orbit;
      if (b.sim && this.gravity) { tx = b.sim.x; ty = b.sim.y; }
      else if (o.sys) { const a = o.a0 + t * o.speed; tx = o.sys.x + Math.cos(a) * o.R; ty = o.sys.y + Math.sin(a) * o.R; }
      else if (o.nebula) {
        tx = NEBULA.x + Math.cos(o.a) * o.rr + Math.sin(t * 0.3 + o.phase) * 6;
        ty = NEBULA.y + Math.sin(o.a) * o.rr + Math.cos(t * 0.24 + o.phase) * 6;
      } else {
        const R = cometRadius(b.note.dueAt, now);
        const a = o.a0 + t * 0.01;
        tx = Math.cos(a) * R; ty = Math.sin(a) * R;
      }
      b.tx = tx; b.ty = ty;
      if (b.dragging) continue;
      if (b.x == null) { b.x = tx; b.y = ty; continue; }
      const dx = tx - b.x, dy = ty - b.y;
      b.x += dx * k; b.y += dy * k;
      if (Math.abs(dx) + Math.abs(dy) > 2) anim = true;
    }
    return anim;
  }

  bounds() {
    let minX = -420, minY = -420, maxX = 420, maxY = 420;
    const grow = (x, y, r) => { minX = Math.min(minX, x - r); maxX = Math.max(maxX, x + r); minY = Math.min(minY, y - r); maxY = Math.max(maxY, y + r); };
    if (this.inboxCount) grow(NEBULA.x, NEBULA.y, this.nebulaR);
    grow(BLACKHOLE.x, BLACKHOLE.y, 90);
    for (const sb of this.systems.values()) grow(sb.tx, sb.ty, sb.extent);
    return { minX, minY, maxX, maxY };
  }
  boundsOf(bodies) {
    if (!bodies.length) return null;
    let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
    for (const b of bodies) {
      const x = b.x ?? b.tx, y = b.y ?? b.ty, r = (b.extent || b.r || 10) + 30;
      minX = Math.min(minX, x - r); maxX = Math.max(maxX, x + r); minY = Math.min(minY, y - r); maxY = Math.max(maxY, y + r);
    }
    return { minX, minY, maxX, maxY };
  }
}
