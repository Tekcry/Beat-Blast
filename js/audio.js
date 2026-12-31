// Audio engine: one shared AudioContext, music playback, synthesized
// game-show sound effects. No voices.
import { settings } from './settings.js';

let ctx = null;
let master, musicBus, duckGain, sfxBus, noiseBuf, scope, scopeData;

export function getCtx() {
  if (!ctx) {
    const AC = window.AudioContext || window.webkitAudioContext;
    ctx = new AC({ latencyHint: 'interactive' });
    const comp = ctx.createDynamicsCompressor();
    comp.threshold.value = -8;
    comp.knee.value = 8;
    comp.ratio.value = 4;
    comp.attack.value = 0.003;
    comp.release.value = 0.2;
    master = ctx.createGain();
    master.connect(comp);
    comp.connect(ctx.destination);
    musicBus = ctx.createGain();
    duckGain = ctx.createGain();
    musicBus.connect(duckGain);
    duckGain.connect(master);
    // the music's live waveform, drawn as the synth hit line
    scope = ctx.createAnalyser();
    scope.fftSize = 1024;
    scope.smoothingTimeConstant = 0.5;
    scopeData = new Float32Array(scope.fftSize);
    musicBus.connect(scope);
    sfxBus = ctx.createGain();
    sfxBus.connect(master);
    noiseBuf = ctx.createBuffer(1, ctx.sampleRate * 2, ctx.sampleRate);
    const d = noiseBuf.getChannelData(0);
    for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
    applyVolumes();
  }
  return ctx;
}

// Current music waveform (-1..1), or null before audio starts.
export function waveform() {
  if (!scope) return null;
  scope.getFloatTimeDomainData(scopeData);
  return scopeData;
}

// Must run inside a tap/click so browsers (especially iPad) allow sound.
export function unlock() {
  const c = getCtx();
  if (c.state !== 'running') c.resume();
  const b = c.createBuffer(1, 1, 22050);
  const s = c.createBufferSource();
  s.buffer = b;
  s.connect(c.destination);
  s.start(0);
}

export function applyVolumes() {
  if (!ctx) return;
  musicBus.gain.value = settings.musicVol;
  sfxBus.gain.value = settings.sfxVol;
}

export function decode(arrayBuffer) {
  const c = getCtx();
  return new Promise((resolve, reject) => {
    let done = false;
    const ok = (b) => { if (!done) { done = true; resolve(b); } };
    const bad = (e) => { if (!done) { done = true; reject(e || new Error('Could not read this audio file')); } };
    const p = c.decodeAudioData(arrayBuffer, ok, bad);
    if (p && p.then) p.then(ok, bad);
  });
}

export function playMusic(buffer, when) {
  const c = getCtx();
  const s = c.createBufferSource();
  s.buffer = buffer;
  s._gain = c.createGain();
  s.connect(s._gain);
  s._gain.connect(musicBus);
  s.start(when);
  return s;
}

// Menu preview: loops part of a song with a gentle fade in / out.
let preview = null;
export function playPreview(buffer, offset = 0) {
  stopPreview();
  const c = getCtx();
  const s = c.createBufferSource();
  const g = c.createGain();
  s.buffer = buffer;
  s.loop = true;
  s.loopStart = Math.min(offset, Math.max(0, buffer.duration - 1));
  s.loopEnd = buffer.duration;
  s.connect(g);
  g.connect(musicBus);
  const t = c.currentTime;
  g.gain.setValueAtTime(0.0001, t);
  g.gain.exponentialRampToValueAtTime(1, t + 0.6);
  s.start(t, s.loopStart);
  preview = { s, g };
}
export function stopPreview() {
  if (!preview || !ctx) { preview = null; return; }
  const { s, g } = preview;
  preview = null;
  const t = ctx.currentTime;
  g.gain.cancelScheduledValues(t);
  g.gain.setValueAtTime(Math.max(0.0001, g.gain.value), t);
  g.gain.setTargetAtTime(0.0001, t, 0.08);
  try { s.stop(t + 0.4); } catch { /* already stopped */ }
}
export function previewPlaying() { return !!preview; }

// Stop a sound, optionally fading it out over `fade` seconds.
export function stopSource(s, fade = 0) {
  if (!s) return;
  s.onended = null;
  if (fade > 0 && s._gain && ctx) {
    const t = ctx.currentTime;
    s._gain.gain.setValueAtTime(s._gain.gain.value, t);
    s._gain.gain.linearRampToValueAtTime(0, t + fade);
    try { s.stop(t + fade + 0.05); } catch { /* already stopped */ }
    setTimeout(() => { try { s.disconnect(); s._gain.disconnect(); } catch { /* ignore */ } }, (fade + 0.2) * 1000);
    return;
  }
  try { s.stop(); } catch { /* already stopped */ }
  try { s.disconnect(); if (s._gain) s._gain.disconnect(); } catch { /* ignore */ }
}

export function duck(on) {
  if (!ctx) return;
  const t = ctx.currentTime;
  duckGain.gain.cancelScheduledValues(t);
  duckGain.gain.setTargetAtTime(on ? 0.45 : 1, t, 0.08);
}

export async function suspend() { if (ctx && ctx.state === 'running') await ctx.suspend(); }
export async function resume() { if (ctx && ctx.state !== 'running') await ctx.resume(); }

// ---------------------------------------------------------------- synth bits

function osc(type, freq, t, dur, vol, o = {}) {
  const os = ctx.createOscillator();
  const g = ctx.createGain();
  os.type = type;
  os.frequency.setValueAtTime(freq, t);
  if (o.glide) os.frequency.exponentialRampToValueAtTime(o.glide, t + (o.glideTime || dur));
  if (o.detune) os.detune.value = o.detune;
  if (o.vibrato) {
    const lfo = ctx.createOscillator();
    const lg = ctx.createGain();
    lfo.frequency.value = o.vibrato.rate;
    lg.gain.value = o.vibrato.depth;
    lfo.connect(lg);
    lg.connect(os.frequency);
    lfo.start(t);
    lfo.stop(t + dur + 0.05);
  }
  const a = o.attack ?? 0.005;
  g.gain.setValueAtTime(0.0001, t);
  g.gain.exponentialRampToValueAtTime(vol, t + a);
  if (o.hold) g.gain.setValueAtTime(vol, t + a + o.hold);
  g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
  let node = os;
  if (o.filter) {
    const f = ctx.createBiquadFilter();
    f.type = o.filter.type || 'lowpass';
    f.frequency.value = o.filter.freq;
    f.Q.value = o.filter.q ?? 1;
    os.connect(f);
    node = f;
  }
  node.connect(g);
  g.connect(o.dest || sfxBus);
  os.start(t);
  os.stop(t + dur + 0.05);
  return os;
}

function noise(t, dur, vol, o = {}) {
  const s = ctx.createBufferSource();
  s.buffer = noiseBuf;
  s.loop = true;
  const f = ctx.createBiquadFilter();
  f.type = o.type || 'bandpass';
  f.frequency.setValueAtTime(o.freq || 1000, t);
  if (o.sweep) f.frequency.exponentialRampToValueAtTime(o.sweep, t + dur);
  f.Q.value = o.q ?? 1;
  const g = ctx.createGain();
  const a = o.attack ?? 0.002;
  g.gain.setValueAtTime(0.0001, t);
  g.gain.exponentialRampToValueAtTime(vol, t + a);
  if (o.hold) g.gain.setValueAtTime(vol, t + a + o.hold);
  g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
  s.connect(f);
  f.connect(g);
  g.connect(o.dest || sfxBus);
  s.start(t, Math.random() * 1.5);
  s.stop(t + dur + 0.05);
}

function bell(t, f, vol = 0.16, dur = 1.2) {
  osc('sine', f, t, dur, vol);
  osc('sine', f * 2.756, t, dur * 0.45, vol * 0.3);
  osc('sine', f * 5.404, t, dur * 0.2, vol * 0.1);
}

function brass(t, f, dur, vol = 0.07) {
  for (const det of [-8, 8]) {
    const os = ctx.createOscillator();
    const fl = ctx.createBiquadFilter();
    const g = ctx.createGain();
    os.type = 'sawtooth';
    os.frequency.value = f;
    os.detune.value = det;
    fl.type = 'lowpass';
    fl.Q.value = 2;
    fl.frequency.setValueAtTime(500, t);
    fl.frequency.linearRampToValueAtTime(3200, t + 0.05);
    fl.frequency.exponentialRampToValueAtTime(1400, t + dur);
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(vol, t + 0.03);
    g.gain.setValueAtTime(vol, t + Math.max(0.04, dur - 0.08));
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    os.connect(fl); fl.connect(g); g.connect(sfxBus);
    os.start(t); os.stop(t + dur + 0.05);
  }
}

// ---------------------------------------------------------------- baked sounds
// A crowd cheer is hundreds of tiny synth voices. Building them mid-song stalls
// an iPad, so the big ones are rendered once into a buffer and replayed.

const baked = new Map();

function bake(key, len, build) {
  const OC = window.OfflineAudioContext || window.webkitOfflineAudioContext;
  if (!OC || baked.has(key)) return;
  baked.set(key, null);
  const live = ctx, bus = sfxBus;
  try {
    const off = new OC(1, Math.ceil(len * live.sampleRate), live.sampleRate);
    ctx = off;
    sfxBus = off.destination;
    try { build(0); } finally { ctx = live; sfxBus = bus; }
    const done = (b) => { if (b) baked.set(key, b); };
    off.oncomplete = (e) => done(e.renderedBuffer);
    const p = off.startRendering();
    if (p && p.then) p.then(done, () => {});
  } catch { /* no offline rendering: the sound is built live instead */ }
}

function playBaked(key, t) {
  const b = baked.get(key);
  if (!b) return false;
  const s = ctx.createBufferSource();
  s.buffer = b;
  s.connect(sfxBus);
  s.start(t);
  return true;
}

function buildCheer(dur, t) {
  for (let i = 0; i < 9; i++) {
    const f = 240 + Math.random() * 220;
    const st = t + Math.random() * 0.15;
    osc('sawtooth', f, st, dur, 0.018, {
      glide: f * (1.25 + Math.random() * 0.2), glideTime: dur * 0.35, attack: 0.12, hold: dur * 0.45,
      vibrato: { rate: 5 + Math.random() * 3, depth: 6 + Math.random() * 6 },
      filter: { type: 'bandpass', freq: 900 + Math.random() * 500, q: 2.5 },
    });
  }
  noise(t, dur, 0.05, { freq: 1300, q: 0.6, attack: 0.15, hold: dur * 0.4 });
  sfx.applause(dur + 0.6, 0.8, t);
}

function buildAirhorn(t) {
  [[0, 0.16], [0.22, 0.13], [0.4, 0.75]].forEach(([o, d]) => {
    for (const f of [415, 419, 830]) {
      osc('sawtooth', f, t + o, d, 0.05, {
        attack: 0.01, hold: d * 0.7, glide: f * 0.97, filter: { freq: 2200, q: 2 },
      });
    }
  });
}

// Render the mid-song crowd sounds ahead of time (call before the song starts).
export function prepare() {
  if (!ctx) return;
  for (const dur of [1.6, 2]) bake('cheer' + dur, dur + 0.8, (t) => buildCheer(dur, t));
  bake('airhorn', 1.3, buildAirhorn);
}

const at = (t) => (t ?? ctx.currentTime);
const ready = () => !!ctx;

const LANE_NOTES = {
  3: [523.25, 659.25, 783.99],
  4: [523.25, 659.25, 783.99, 1046.5],
};

export const sfx = {
  click() {
    if (!ready()) return;
    osc('square', 660, at(), 0.07, 0.06, { glide: 990, filter: { freq: 2500 } });
  },
  select() {
    if (!ready()) return;
    const t = at();
    osc('triangle', 523.25, t, 0.14, 0.15);
    osc('triangle', 783.99, t + 0.07, 0.2, 0.15);
  },
  whoosh(t0) {
    if (!ready()) return;
    noise(at(t0), 0.45, 0.1, { freq: 400, q: 1.4, sweep: 5000, attack: 0.18 });
  },
  hit(lane, lanes, rating) {
    if (!ready() || !settings.hitSounds) return;
    const t = at();
    const f = (LANE_NOTES[lanes] || LANE_NOTES[4])[lane] || 660;
    osc('sine', f, t, 0.22, 0.09);
    osc('triangle', f * 2, t, 0.1, 0.03);
    if (rating === 'perfect') osc('sine', f * 3, t + 0.02, 0.14, 0.025);
  },
  miss() {
    if (!ready()) return;
    osc('triangle', 220, at(), 0.2, 0.07, { glide: 110 });
  },
  countdown(final, t0) {
    if (!ready()) return;
    const t = at(t0);
    if (final) {
      osc('square', 1046.5, t, 0.7, 0.1, { filter: { freq: 3500 }, hold: 0.2 });
      osc('square', 1568, t, 0.7, 0.06, { filter: { freq: 3500 }, hold: 0.2 });
    } else {
      osc('square', 523.25, t, 0.2, 0.1, { filter: { freq: 3000 } });
    }
  },
  ding(t0, f = 1318.5, vol) { if (ready()) bell(at(t0), f, vol); },
  correct(t0) {
    if (!ready()) return;
    const t = at(t0);
    bell(t, 1046.5); bell(t + 0.12, 1318.5); bell(t + 0.24, 1568);
  },
  star(i, t0) {
    if (!ready()) return;
    const t = at(t0);
    const f = [784, 988, 1175, 1568, 1976][i] || 1568;
    bell(t, f, 0.18);
    osc('triangle', f * 2, t + 0.04, 0.25, 0.04);
  },
  fanfare(t0) {
    if (!ready()) return;
    const t = at(t0);
    [392, 523.25, 659.25, 783.99].forEach((f, i) => brass(t + i * 0.13, f, 0.13));
    [523.25, 659.25, 783.99, 1046.5].forEach((f) => brass(t + 0.55, f, 1.1, 0.055));
    noise(t + 0.55, 1.4, 0.12, { type: 'highpass', freq: 6000 });
  },
  applause(dur = 3, intensity = 1, t0) {
    if (!ready()) return;
    const t = at(t0);
    const n = Math.floor(dur * 50 * intensity);
    for (let i = 0; i < n; i++) {
      const u = Math.random();
      const shape = Math.min(1, u * 6) * Math.pow(1 - u, 0.6);
      noise(t + u * dur, 0.025 + Math.random() * 0.04, 0.02 + (0.03 + Math.random() * 0.08) * shape, {
        freq: 800 + Math.random() * 2400, q: 0.6 + Math.random(), attack: 0.001,
      });
    }
    noise(t, dur, 0.05 * intensity, { freq: 2200, q: 0.4, attack: 0.25, hold: dur * 0.4 });
  },
  cheer(dur = 1.8, t0) {
    if (!ready()) return;
    if (!playBaked('cheer' + dur, at(t0))) buildCheer(dur, at(t0));
  },
  aww(t0) {
    if (!ready()) return;
    const t = at(t0);
    for (let i = 0; i < 7; i++) {
      const f = 380 + Math.random() * 90;
      osc('sawtooth', f, t + Math.random() * 0.08, 1.3, 0.016, {
        glide: f * 0.62, glideTime: 1.2, attack: 0.1, hold: 0.5,
        vibrato: { rate: 5, depth: 5 },
        filter: { type: 'bandpass', freq: 750, q: 3 },
      });
    }
  },
  airhorn(t0) {
    if (!ready()) return;
    if (!playBaked('airhorn', at(t0))) buildAirhorn(at(t0));
  },
  drumroll(dur = 2, t0) {
    if (!ready()) return;
    const t = at(t0);
    const step = 0.045;
    for (let x = 0; x < dur; x += step) {
      const v = 0.03 + 0.14 * (x / dur);
      noise(t + x + Math.random() * 0.006, 0.06, v, { type: 'highpass', freq: 1500, q: 0.7 });
    }
    sfx.cymbal(t + dur);
  },
  cymbal(t0) {
    if (!ready()) return;
    const t = at(t0);
    noise(t, 2.2, 0.22, { type: 'highpass', freq: 5500, q: 0.5 });
    osc('sine', 120, t, 0.4, 0.35, { glide: 40 });
  },
  buzzer(t0) {
    if (!ready()) return;
    const t = at(t0);
    osc('square', 120, t, 0.55, 0.07, { hold: 0.4, filter: { freq: 1200 } });
    osc('square', 127, t, 0.55, 0.07, { hold: 0.4, filter: { freq: 1200 } });
  },
  tick(t0) {
    if (!ready()) return;
    osc('square', 1800, at(t0), 0.03, 0.025, { filter: { freq: 4000 } });
  },
};
