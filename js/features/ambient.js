// A soft generated space hum (no audio files). Off by default.
let ac = null, master = null;

export function startHum() {
  if (ac) return;
  ac = new (window.AudioContext || window.webkitAudioContext)();
  master = ac.createGain();
  master.gain.value = 0;
  master.connect(ac.destination);
  const filter = ac.createBiquadFilter();
  filter.type = 'lowpass'; filter.frequency.value = 420; filter.Q.value = 6;
  filter.connect(master);
  for (const [f, g] of [[55, 0.5], [55.4, 0.5], [82.4, 0.25], [110.2, 0.12]]) {
    const o = ac.createOscillator();
    o.type = 'sawtooth'; o.frequency.value = f;
    const og = ac.createGain(); og.gain.value = g;
    o.connect(og).connect(filter); o.start();
  }
  // slow sweep of the filter so it breathes
  const lfo = ac.createOscillator(); lfo.frequency.value = 0.05;
  const lg = ac.createGain(); lg.gain.value = 180;
  lfo.connect(lg).connect(filter.frequency); lfo.start();
  master.gain.linearRampToValueAtTime(0.05, ac.currentTime + 2.5);
}

export function stopHum() {
  if (!ac) return;
  const c = ac;
  master.gain.linearRampToValueAtTime(0, c.currentTime + 0.8);
  setTimeout(() => c.close(), 900);
  ac = null; master = null;
}
export const humOn = () => !!ac;
export function suspendHum(hidden) { if (ac) hidden ? ac.suspend() : ac.resume(); }
