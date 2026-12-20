import { getCtx } from './audio.js';

// Built-in practice tracks. Composed and synthesized right here in the browser,
// so they always work - even before any real songs have been added.

const midi = (n) => 440 * Math.pow(2, (n - 69) / 12);

function mulberry32(a) {
  return function () {
    a |= 0; a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const MAJ = { I: [0, 4, 7], IV: [5, 9, 12], V: [7, 11, 14], vi: [9, 12, 16] };
const MIN = { i: [0, 3, 7], VI: [-4, 0, 3], III: [3, 7, 10], VII: [-2, 2, 5] };

export const DEMOS = [
  {
    id: 'demo:sunshine', kind: 'demo', title: 'Studio Sunshine', artist: 'The Beat Blast Band', emoji: '☀️',
    bpm: 100, root: 60, style: 'pop', seed: 11,
    prog: [MAJ.I, MAJ.V, MAJ.vi, MAJ.IV],
    sections: [['intro', 4], ['A', 8], ['B', 8], ['A', 8], ['outro', 2]],
  },
  {
    id: 'demo:disco', kind: 'demo', title: 'Disco Lights', artist: 'The Beat Blast Band', emoji: '🪩',
    bpm: 118, root: 57, style: 'disco', seed: 29,
    prog: [MIN.i, MIN.VI, MIN.III, MIN.VII],
    sections: [['intro', 4], ['A', 8], ['B', 8], ['A', 8], ['B', 8], ['outro', 2]],
  },
  {
    id: 'demo:rocket', kind: 'demo', title: 'Rocket Rally', artist: 'The Beat Blast Band', emoji: '🚀',
    bpm: 140, root: 52, style: 'rock', seed: 7,
    prog: [MAJ.I, MAJ.IV, MAJ.V, MAJ.IV],
    sections: [['intro', 4], ['A', 8], ['B', 8], ['A', 8], ['B', 8], ['outro', 2]],
  },
];

const RHYTHMS = [
  [[0, 1], [1, 0.5], [1.5, 0.5], [2, 1], [3, 1]],
  [[0, 0.5], [0.5, 0.5], [1, 1], [2, 0.5], [2.5, 0.5], [3, 1]],
  [[0, 1.5], [1.5, 0.5], [2, 1], [3, 0.5], [3.5, 0.5]],
  [[0, 0.5], [1, 0.5], [1.5, 1], [3, 1]],
  [[0, 1], [1, 1], [2, 0.5], [2.5, 1.5]],
];

function makeMotif(rng) {
  const bars = [];
  let idx = 2 + Math.floor(rng() * 2);
  for (let b = 0; b < 2; b++) {
    const r = RHYTHMS[Math.floor(rng() * RHYTHMS.length)];
    bars.push(r.map(([beat, len]) => {
      idx = Math.max(0, Math.min(5, idx + (rng() < 0.5 ? -1 : 1) * (rng() < 0.25 ? 2 : 1)));
      return { beat, len, idx };
    }));
  }
  return bars;
}

// A tiny sample-level synthesizer: much faster than OfflineAudioContext with thousands of nodes.
function makeSynth(sr, len) {
  const L = new Float32Array(len);
  const R = new Float32Array(len);
  const rand = () => Math.random() * 2 - 1;
  const lpCoef = (fc) => 1 - Math.exp((-2 * Math.PI * fc) / sr);
  const add = (t, dur, pan, fn) => {
    const s0 = Math.max(0, Math.round(t * sr));
    const n = Math.min(len - s0, Math.round(dur * sr));
    const gl = Math.cos(((pan + 1) * Math.PI) / 4) * 1.41;
    const gr = Math.sin(((pan + 1) * Math.PI) / 4) * 1.41;
    for (let i = 0; i < n; i++) {
      const v = fn(i / sr);
      L[s0 + i] += v * gl;
      R[s0 + i] += v * gr;
    }
  };
  const TAU = Math.PI * 2;
  const I = {
    kick(t, vol = 0.95) {
      let ph = 0;
      add(t, 0.42, 0, (tt) => {
        const f = 45 + 115 * Math.exp(-tt / 0.03);
        ph += (TAU * f) / sr;
        const click = tt < 0.004 ? rand() * 0.3 * (1 - tt / 0.004) : 0;
        return (Math.sin(ph) * Math.exp(-tt / 0.12) + click) * vol;
      });
    },
    snare(t, vol = 0.45) {
      let lp = 0, ph = 0;
      const a = lpCoef(1300);
      add(t, 0.25, 0, (tt) => {
        const x = rand();
        lp += a * (x - lp);
        const f = 160 + 60 * Math.exp(-tt / 0.02);
        ph += (TAU * f) / sr;
        return vol * ((x - lp) * Math.exp(-tt / 0.055) + 0.6 * Math.sin(ph) * Math.exp(-tt / 0.035));
      });
    },
    clap(t, vol = 0.35) {
      let l1 = 0, l2 = 0;
      const a1 = lpCoef(900), a2 = lpCoef(2600);
      add(t, 0.22, 0, (tt) => {
        const x = rand();
        l1 += a1 * (x - l1);
        l2 += a2 * (x - l2);
        let e;
        if (tt < 0.011) e = Math.exp(-tt / 0.003);
        else if (tt < 0.022) e = Math.exp(-(tt - 0.011) / 0.003);
        else e = Math.exp(-(tt - 0.022) / 0.05);
        return (l2 - l1) * e * vol * 2.5;
      });
    },
    hat(t, open = false, vol = 0.12) {
      let p1 = 0, p2 = 0;
      const d = open ? 0.09 : 0.016;
      add(t, open ? 0.32 : 0.07, (t * 7) % 2 > 1 ? -0.35 : 0.35, (tt) => {
        const x = rand();
        const hp = x - 2 * p1 + p2;
        p2 = p1; p1 = x;
        return hp * 0.45 * Math.exp(-tt / d) * vol;
      });
    },
    crash(t) {
      let p1 = 0;
      add(t, 2, 0, (tt) => {
        const x = rand();
        const hp = x - p1;
        p1 = x;
        return hp * 0.6 * Math.exp(-tt / 0.5) * 0.2;
      });
    },
    bass(t, f, d, vol = 0.32) {
      let ph = 0, low = 0, band = 0;
      add(t, d + 0.02, 0, (tt) => {
        ph += f / sr;
        if (ph >= 1) ph -= 1;
        const x = 2 * ph - 1;
        const fc = 300 + 1100 * Math.exp(-tt / 0.08);
        const ff = 2 * Math.sin((Math.PI * fc) / sr);
        low += ff * band;
        const high = x - low - 0.4 * band;
        band += ff * high;
        const rel = tt > d * 0.85 ? Math.max(0, 1 - (tt - d * 0.85) / (d * 0.15 + 0.02)) : 1;
        return low * Math.min(1, tt / 0.006) * rel * vol;
      });
    },
    pad(t, freqs, d, vol = 0.035) {
      const a = lpCoef(1600);
      freqs.forEach((f, i) => {
        for (const det of [-7, 7]) {
          const fr = f * Math.pow(2, det / 1200);
          let ph = Math.random(), lp = 0;
          add(t, d, i % 2 ? -0.4 : 0.4, (tt) => {
            ph += fr / sr;
            if (ph >= 1) ph -= 1;
            lp += a * (2 * ph - 1 - lp);
            return lp * Math.min(1, tt / 0.08) * Math.min(1, (d - tt) / 0.1) * vol;
          });
        }
      });
    },
    stab(t, freqs, vol = 0.05) {
      const a = lpCoef(2500);
      freqs.forEach((f) => {
        let ph = 0, lp = 0;
        add(t, 0.2, 0, (tt) => {
          ph += f / sr;
          if (ph >= 1) ph -= 1;
          lp += a * ((ph < 0.5 ? 1 : -1) - lp);
          return lp * Math.min(1, tt / 0.004) * Math.exp(-tt / 0.05) * vol;
        });
      });
    },
    lead(t, f, d, vol = 0.1) {
      const a = lpCoef(3200);
      let ph = 0, ph2 = 0, lp = 0;
      add(t, d, 0.1, (tt) => {
        ph += f / sr;
        if (ph >= 1) ph -= 1;
        ph2 += (TAU * f * 2) / sr;
        lp += a * ((ph < 0.5 ? 1 : -1) - lp);
        const env = Math.min(1, tt / 0.01) * (tt > d * 0.6 ? 0.7 : 1) * Math.min(1, (d - tt) / 0.04);
        return (lp + 0.4 * Math.sin(ph2)) * env * vol;
      });
    },
  };
  return { L, R, I };
}

const rendered = new Map();

export async function renderDemo(song) {
  if (rendered.has(song.id)) return rendered.get(song.id);
  const spb = 60 / song.bpm;
  const barLen = 4 * spb;
  const totalBars = song.sections.reduce((s, [, n]) => s + n, 0);
  const start = 0.5;
  const dur = start + totalBars * barLen + 2.5;
  const sr = 44100;
  const len = Math.ceil(dur * sr);
  const { L, R, I } = makeSynth(sr, len);
  const rng = mulberry32(song.seed);
  const motifs = { A: makeMotif(rng), B: makeMotif(rng) };
  const st = song.style;

  let bar = 0;
  for (const [sec, count] of song.sections) {
    for (let b = 0; b < count; b++, bar++) {
      const t = start + bar * barLen;
      const at = (beat) => t + beat * spb;
      const chord = song.prog[bar % song.prog.length];
      const lastBar = b === count - 1;

      if (sec === 'outro') {
        if (b === 0) {
          I.kick(t); I.crash(t);
          I.pad(t, chord.map((c) => midi(song.root + c)), barLen * 1.5, 0.05);
          I.bass(t, midi(song.root - 24 + chord[0]), barLen * 1.2);
          I.lead(t, midi(song.root + 12 + chord[0]), barLen, 0.08);
        }
        continue;
      }

      if (b === 0 && sec !== 'intro') I.crash(t);

      // drums
      const fill = lastBar;
      for (let s = 0; s < 8; s++) {
        const beat = s / 2;
        if (fill && beat >= 3) continue;
        if (st === 'disco') I.hat(at(beat), s % 2 === 1, s % 2 ? 0.1 : 0.08);
        else I.hat(at(beat), false, s % 2 ? 0.07 : 0.11);
      }
      const kicks = st === 'disco' ? [0, 1, 2, 3] : st === 'rock' ? [0, 1.5, 2] : [0, 2, 2.5];
      kicks.forEach((k) => I.kick(at(k)));
      if (sec !== 'intro' || b >= 2) {
        I.snare(at(1));
        if (!fill) I.snare(at(3));
        if (st === 'disco' || sec === 'B') { I.clap(at(1)); if (!fill) I.clap(at(3)); }
      }
      if (fill) {
        for (let s = 0; s < 4; s++) I.snare(at(3 + s * 0.25), 0.25 + s * 0.07);
      }

      // bass
      const br = midi(song.root - 24 + chord[0]);
      if (st === 'disco') {
        for (let s = 0; s < 8; s++) I.bass(at(s / 2), s % 2 ? br * 2 : br, spb * 0.45);
      } else if (st === 'rock') {
        for (let s = 0; s < 8; s++) I.bass(at(s / 2), br, spb * 0.42, 0.28);
      } else {
        I.bass(at(0), br, spb * 1.4);
        I.bass(at(1.5), br, spb * 0.45);
        I.bass(at(2), br, spb * 0.9);
        I.bass(at(3), br * 2, spb * 0.45);
        I.bass(at(3.5), br * 1.5, spb * 0.45);
      }

      // chords
      const cf = chord.map((c) => midi(song.root + c));
      if (st === 'disco') {
        I.pad(t, cf, barLen, 0.02);
        for (let s = 0; s < 4; s++) I.stab(at(s + 0.5), cf.map((f) => f * 2), 0.03);
      } else {
        I.pad(t, cf, barLen, sec === 'intro' ? 0.025 : 0.035);
      }

      // melody
      if (sec === 'A' || sec === 'B') {
        const motif = motifs[sec][bar % 2];
        const tones = [...chord, ...chord.map((c) => c + 12)];
        const octave = sec === 'B' ? 24 : 12;
        motif.forEach(({ beat, len: l, idx }) => {
          I.lead(at(beat), midi(song.root + octave + tones[idx]), l * spb * 0.9, sec === 'B' ? 0.08 : 0.1);
        });
      }
    }
    await new Promise((r) => setTimeout(r, 0));
  }

  // gentle "glue": normalise, then soft-clip
  let peak = 0;
  for (let i = 0; i < len; i++) peak = Math.max(peak, Math.abs(L[i]), Math.abs(R[i]));
  const g = 1.25 / (peak || 1);
  const norm = 0.92 / Math.tanh(1.25);
  for (let i = 0; i < len; i++) {
    L[i] = Math.tanh(L[i] * g) * norm;
    R[i] = Math.tanh(R[i] * g) * norm;
  }
  const buf = getCtx().createBuffer(2, len, sr);
  buf.getChannelData(0).set(L);
  buf.getChannelData(1).set(R);
  rendered.set(song.id, buf);
  return buf;
}

// Exact drum times, used by the self-test to check the beat detector.
export function demoKickTimes(song) {
  const spb = 60 / song.bpm;
  const times = [];
  let bar = 0;
  for (const [sec, count] of song.sections) {
    for (let b = 0; b < count; b++, bar++) {
      if (sec === 'outro') continue;
      const kicks = song.style === 'disco' ? [0, 1, 2, 3] : song.style === 'rock' ? [0, 1.5, 2] : [0, 2, 2.5];
      kicks.forEach((k) => times.push(0.5 + bar * 4 * spb + k * spb));
    }
  }
  return times;
}
