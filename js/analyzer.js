// Listens to a song and builds the note charts.
// 1. Onset envelope from spectral flux (low / mid / high bands).
// 2. Tempo from autocorrelation of the envelope.
// 3. Beat positions with dynamic-programming beat tracking (Ellis 2007).
// 4. Notes on strong beats / half-beats, lanes picked from how "bright" each hit sounds.

export const ANALYSIS_VERSION = 13;

const N = 1024;   // FFT size
const HOP = 256;  // hop between frames

function makeFFT(n) {
  const levels = Math.log2(n);
  const rev = new Uint32Array(n);
  for (let i = 0; i < n; i++) {
    let r = 0;
    for (let b = 0; b < levels; b++) r |= ((i >>> b) & 1) << (levels - 1 - b);
    rev[i] = r;
  }
  const cos = new Float64Array(n / 2);
  const sin = new Float64Array(n / 2);
  for (let i = 0; i < n / 2; i++) {
    cos[i] = Math.cos((2 * Math.PI * i) / n);
    sin[i] = Math.sin((2 * Math.PI * i) / n);
  }
  return function fft(re, im) {
    for (let i = 0; i < n; i++) {
      const j = rev[i];
      if (j > i) {
        let t = re[i]; re[i] = re[j]; re[j] = t;
        t = im[i]; im[i] = im[j]; im[j] = t;
      }
    }
    for (let size = 2; size <= n; size <<= 1) {
      const half = size >> 1;
      const step = n / size;
      for (let i = 0; i < n; i += size) {
        for (let j = 0, k = 0; j < half; j++, k += step) {
          const a = i + j, b = a + half;
          const tre = re[b] * cos[k] + im[b] * sin[k];
          const tim = im[b] * cos[k] - re[b] * sin[k];
          re[b] = re[a] - tre; im[b] = im[a] - tim;
          re[a] += tre; im[a] += tim;
        }
      }
    }
  };
}

const yieldUI = () => new Promise((r) => setTimeout(r, 0));

function mulberry32(a) {
  return function () {
    a |= 0; a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function percentile(arr, p) {
  if (!arr.length) return 0;
  const s = Array.from(arr).sort((a, b) => a - b);
  return s[Math.min(s.length - 1, Math.max(0, Math.floor(p * (s.length - 1))))];
}

export async function analyze(buffer, onProgress = () => {}) {
  const sr0 = buffer.sampleRate;
  const ds = sr0 >= 32000 ? 2 : 1;
  const sr = sr0 / ds;
  const len = Math.floor(buffer.length / ds);
  const mono = new Float32Array(len);
  const nch = buffer.numberOfChannels;
  for (let c = 0; c < nch; c++) {
    const d = buffer.getChannelData(c);
    const scale = 1 / (nch * ds);
    for (let i = 0, j = 0; i < len; i++) {
      let s = 0;
      for (let k = 0; k < ds; k++) s += d[j++];
      mono[i] += s * scale;
    }
  }

  const fps = sr / HOP;
  const nFrames = Math.max(8, Math.floor((len - N) / HOP) + 1);
  const fft = makeFFT(N);
  const win = new Float64Array(N);
  for (let i = 0; i < N; i++) win[i] = 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / N);
  const re = new Float64Array(N);
  const im = new Float64Array(N);
  const half = N / 2;
  const prev = new Float32Array(half);
  const binHz = sr / N;
  const b1 = Math.max(2, Math.round(150 / binHz));
  const b2 = Math.round(2500 / binHz);
  const nLo = b1 - 1, nMid = b2 - b1, nHi = half - b2;

  const env = new Float32Array(nFrames);
  const lo = new Float32Array(nFrames);
  const mid = new Float32Array(nFrames);
  const hi = new Float32Array(nFrames);
  const rms = new Float32Array(nFrames);

  for (let f = 0; f < nFrames; f++) {
    const off = f * HOP;
    let e = 0;
    for (let i = 0; i < N; i++) {
      const x = off + i < len ? mono[off + i] : 0;
      e += x * x;
      re[i] = x * win[i];
      im[i] = 0;
    }
    rms[f] = Math.sqrt(e / N);
    fft(re, im);
    let l = 0, m = 0, h = 0;
    for (let k = 1; k < half; k++) {
      const mag = Math.log1p(20 * Math.sqrt(re[k] * re[k] + im[k] * im[k]));
      const d = mag - prev[k];
      prev[k] = mag;
      if (d > 0) {
        if (k < b1) l += d; else if (k < b2) m += d; else h += d;
      }
    }
    if (f === 0) { l = m = h = 0; }
    lo[f] = l / nLo; mid[f] = m / nMid; hi[f] = h / nHi;
    env[f] = 1.5 * lo[f] + mid[f] + 0.7 * hi[f];
    if ((f & 1023) === 0) {
      onProgress(0.75 * (f / nFrames));
      await yieldUI();
    }
  }

  // Remove the slow-moving part of the envelope, keep the "hits".
  const n = nFrames;
  const W = Math.max(1, Math.round(fps * 0.25));
  const pre = new Float64Array(n + 1);
  for (let i = 0; i < n; i++) pre[i + 1] = pre[i] + env[i];
  const o = new Float32Array(n);
  let sq = 0;
  for (let i = 0; i < n; i++) {
    const a = Math.max(0, i - W), b = Math.min(n, i + W + 1);
    const v = env[i] - (pre[b] - pre[a]) / (b - a);
    o[i] = v > 0 ? v : 0;
    sq += o[i] * o[i];
  }
  const std = Math.sqrt(sq / n) || 1;
  for (let i = 0; i < n; i++) o[i] /= std;
  onProgress(0.8);
  await yieldUI();

  // ---- tempo
  const minLag = Math.floor((fps * 60) / 200);
  const maxLag = Math.ceil((fps * 60) / 60);
  const ac = new Float64Array(maxLag * 3 + 2);
  const acAt = (L) => {
    if (L >= ac.length) return 0;
    if (ac[L] === 0 && L < n) {
      let s = 0;
      for (let i = 0; i + L < n; i++) s += o[i] * o[i + L];
      ac[L] = s / (n - L) + 1e-12;
    }
    return ac[L];
  };
  let bestLag = Math.round((fps * 60) / 120);
  let bestScore = -Infinity;
  const scoreAt = (L) => {
    const bpm = (60 * fps) / L;
    const w = Math.exp(-0.5 * Math.pow(Math.log2(bpm / 120) / 0.9, 2));
    return w * (acAt(L) + 0.5 * acAt(2 * L) + 0.33 * acAt(3 * L));
  };
  const scores = new Float64Array(maxLag + 2);
  for (let L = minLag; L <= maxLag + 1; L++) scores[L] = scoreAt(L);
  for (let L = minLag; L <= maxLag; L++) {
    if (scores[L] > bestScore) { bestScore = scores[L]; bestLag = L; }
  }
  let lagF = bestLag;
  if (bestLag > minLag && bestLag < maxLag) {
    const a = scores[bestLag - 1], b = scores[bestLag], c = scores[bestLag + 1];
    const den = a - 2 * b + c;
    if (den < 0) lagF = bestLag + (0.5 * (a - c)) / den;
  }
  let bpm = (60 * fps) / lagF;
  while (bpm < 75) bpm *= 2;
  while (bpm > 165) bpm /= 2;
  onProgress(0.85);
  await yieldUI();

  // ---- beat tracking (dynamic programming)
  const period = (60 * fps) / bpm;
  const sig = Math.max(1, period / 32);
  const gw = Math.ceil(sig * 3);
  const ls = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    let s = 0;
    for (let k = -gw; k <= gw; k++) {
      const j = i + k;
      if (j >= 0 && j < n) s += o[j] * Math.exp(-0.5 * (k / sig) * (k / sig));
    }
    ls[i] = s;
  }
  const dLo = Math.max(1, Math.round(period / 2));
  const dHi = Math.round(period * 2);
  const pen = new Float64Array(dHi + 1);
  for (let d = dLo; d <= dHi; d++) pen[d] = -100 * Math.pow(Math.log(d / period), 2);
  const cum = new Float64Array(n);
  const back = new Int32Array(n).fill(-1);
  for (let i = 0; i < n; i++) {
    let bv = -Infinity, bi = -1;
    for (let d = dLo; d <= dHi; d++) {
      const j = i - d;
      if (j < 0) break;
      const v = cum[j] + pen[d];
      if (v > bv) { bv = v; bi = j; }
    }
    cum[i] = ls[i] + (bi >= 0 ? bv : 0);
    back[i] = bi;
  }
  // last beat: last local max of cum that is above half the median local max
  const maxima = [];
  for (let i = 1; i < n - 1; i++) if (cum[i] > cum[i - 1] && cum[i] >= cum[i + 1]) maxima.push(i);
  let last = n - 1;
  if (maxima.length) {
    const med = percentile(maxima.map((i) => cum[i]), 0.5);
    for (let k = maxima.length - 1; k >= 0; k--) {
      if (cum[maxima[k]] > 0.5 * med) { last = maxima[k]; break; }
    }
  }
  let beatsF = [];
  for (let i = last; i >= 0; i = back[i]) beatsF.push(i);
  beatsF.reverse();
  // trim weak beats at the start and end (silence / fade)
  if (beatsF.length > 8) {
    const vals = beatsF.map((b) => ls[b]);
    const th = 0.5 * Math.sqrt(vals.reduce((s, v) => s + v * v, 0) / vals.length);
    let s = 0, e = beatsF.length;
    while (s < e && vals[s] < th) s++;
    while (e > s && vals[e - 1] < th) e--;
    beatsF = beatsF.slice(s, e);
  }
  onProgress(0.92);
  await yieldUI();

  const frameTime = (f) => (f * HOP + N / 2) / sr + 0.003;
  const duration = buffer.duration;
  let beats = beatsF.map(frameTime);
  if (beats.length < 4) {
    // Fallback: a steady 100 BPM grid.
    bpm = 100;
    beats = [];
    for (let t = 1; t < duration - 1; t += 0.6) beats.push(t);
  }

  // ---- note charts
  const gaps = [];
  for (let i = 1; i < beats.length; i++) gaps.push(beats[i] - beats[i - 1]);
  const beatLen = Math.min(1, Math.max(0.3, percentile(gaps, 0.5) || 0.6));
  const toFrame = (t) => Math.max(0, Math.min(n - 1, Math.round(((t - 0.003) * sr - N / 2) / HOP)));
  const peakNear = (t, r = 2) => {
    const c = toFrame(t);
    let best = c, bv = -1;
    for (let k = -r; k <= r; k++) {
      const j = c + k;
      if (j >= 0 && j < n && o[j] > bv) { bv = o[j]; best = j; }
    }
    return { v: bv, f: best };
  };
  // loudness gate so quiet intros / outros get no notes
  const rmsSorted = percentile(rms, 0.6);
  const loud = (t) => {
    const c = toFrame(t);
    let m = 0;
    for (let k = -8; k <= 8; k++) { const j = c + k; if (j >= 0 && j < n) m = Math.max(m, rms[j]); }
    return m > 0.12 * rmsSorted;
  };
  const brightness = (f) => {
    let l = 0, m = 0, h = 0;
    for (let k = -2; k <= 2; k++) {
      const j = f + k;
      if (j >= 0 && j < n) { l += lo[j]; m += mid[j]; h += hi[j]; }
    }
    return (h * 1.2 + m * 0.6) / (l * 1.5 + m + h + 1e-9);
  };

  const cands = [];
  for (let i = 0; i < beats.length; i++) {
    const t = beats[i];
    cands.push({ t, sub: false, idx: i });
    if (i + 1 < beats.length) cands.push({ t: (t + beats[i + 1]) / 2, sub: true, idx: i });
  }
  for (const c of cands) {
    const p = peakNear(c.t, c.sub ? 3 : 2);
    c.v = p.v;
    c.f = p.f;
    c.loud = loud(c.t);
    // snap gently to the real hit if there is one close by
    c.snap = p.v > 0.6 ? frameTime(p.f) : c.t;
  }
  const beatVals = cands.filter((c) => !c.sub && c.loud).map((c) => c.v);

  const DIFFS = {
    // every: seconds between hold notes (random within range); holdBeats: length range in beats
    // fill: no gap longer than this many beats while the song is playing (0 = off)
    // tapsDuringHold: other columns keep going while a hold is held
    easy:   { lanes: 4, beatP: 0.3, subP: 2.0, gap: 0.5, chordP: 2.0, every: [5, 9], holdBeats: [2, 4], fill: 2 },
    normal: { lanes: 4, beatP: 0.08, subP: 0.55, gap: 0.2, chordP: 0.78, every: [4, 8], holdBeats: [2, 4], fill: 1 },
    hard:   { lanes: 4, beatP: 0, subP: 0.2, gap: 0.15, chordP: 0.6, every: [3.5, 7], holdBeats: [1, 3], fill: 0.5, tapsDuringHold: true },
  };

  const charts = {};
  for (const [name, cfg] of Object.entries(DIFFS)) {
    const rng = mulberry32(Math.round(duration * 1000) + name.length * 7919);
    const beatTh = percentile(beatVals, cfg.beatP);
    const subTh = cfg.subP > 1 ? Infinity : percentile(beatVals, cfg.subP);
    const chordTh = cfg.chordP > 1 ? Infinity : percentile(beatVals, cfg.chordP);
    const picked = [];
    let lastT = -10;
    for (const c of cands) {
      if (!c.loud) continue;
      if (c.sub ? c.v < subTh : c.v < beatTh) continue;
      const t = c.snap;
      if (t - lastT < cfg.gap) continue;
      picked.push({ t, v: c.v, b: brightness(c.f), chord: !c.sub && c.v >= chordTh });
      lastT = t;
    }
    // Keep players busy: fill any quiet stretch with notes on the beat grid,
    // from the first to the last loud moment of the song.
    if (cfg.fill) {
      let step = cfg.fill;
      if (step < 1 && beatLen < 0.45) step = 1;   // fast songs: whole beats are plenty
      if (step >= 1 && beatLen < 0.36) step = 2;
      const loudC = cands.filter((c) => c.loud);
      const from = loudC.length ? loudC[0].t : 0, to = loudC.length ? loudC[loudC.length - 1].t : 0;
      const grid = cands.filter((c) => c.t >= from && c.t <= to && (step < 1 || !c.sub) && (step < 2 || c.idx % 2 === 0));
      const maxGap = step * beatLen * 1.25;
      const times = picked.map((p) => p.t);
      for (const c of grid) {
        // nearest picked notes either side
        let lo = 0, hi = times.length;
        while (lo < hi) { const m = (lo + hi) >> 1; if (times[m] < c.snap) lo = m + 1; else hi = m; }
        const before = lo > 0 ? times[lo - 1] : -99, after = lo < times.length ? times[lo] : 99;
        if (after - before <= maxGap) continue;
        if (c.snap - before < Math.max(cfg.gap, step * beatLen * 0.75) || after - c.snap < cfg.gap) continue;
        times.splice(lo, 0, c.snap);
        picked.splice(lo, 0, { t: c.snap, v: c.v, b: brightness(c.f), chord: false });
      }
    }
    // lanes: rank by brightness so every lane gets used evenly
    const order = picked.map((p, i) => i).sort((a, b) => picked[a].b - picked[b].b);
    order.forEach((pi, rank) => {
      picked[pi].lane = Math.min(cfg.lanes - 1, Math.floor((rank / order.length) * cfg.lanes));
    });
    const notes = [];
    const lastIn = new Array(cfg.lanes).fill(-10); // last note time in each column
    // pick a column that has been free long enough (tall notes must not overlap)
    const freeLane = (want, t, not = -1) => {
      if (want !== not && t - lastIn[want] >= LANE_GAP) return want;
      const opts = [];
      for (let l = 0; l < cfg.lanes; l++) if (l !== not && t - lastIn[l] >= LANE_GAP) opts.push(l);
      if (!opts.length) return -1;
      return opts[Math.floor(rng() * opts.length)];
    };
    for (let i = 0; i < picked.length; i++) {
      const p = picked[i];
      let lane = p.lane;
      const prev1 = notes[notes.length - 1];
      const prev2 = notes[notes.length - 2];
      if (prev1 && prev2 && prev1.lane === lane && prev2.lane === lane) {
        lane = (lane + (rng() < 0.5 ? 1 : cfg.lanes - 1)) % cfg.lanes;
      }
      const t = Math.round(p.t * 1000) / 1000;
      lane = freeLane(lane, t);
      if (lane < 0) continue;
      notes.push({ t, lane });
      lastIn[lane] = t;
      const gapPrev = prev1 ? p.t - prev1.t : 9;
      const gapNext = picked[i + 1] ? picked[i + 1].t - p.t : 9;
      if (p.chord && gapPrev > 0.25 && gapNext > 0.25) {
        // double notes: one for each hand (left hand = columns 1-2, right hand = 3-4)
        const other = hand(lane) ? [0, 1] : [2, 3];
        if (rng() < 0.5) other.reverse();
        const l2 = other.find((l) => t - lastIn[l] >= LANE_GAP);
        if (l2 !== undefined) { notes.push({ t, lane: l2 }); lastIn[l2] = t; }
      }
    }
    charts[name] = { lanes: cfg.lanes, notes: addLongNotes(notes, cfg, rng, beatLen, duration) };
    charts[name].notes.sort((a, b) => a.t - b.t || a.lane - b.lane);
  }
  onProgress(1);

  return {
    version: ANALYSIS_VERSION,
    bpm: Math.round(bpm * 10) / 10,
    duration,
    beats: beats.map((b) => Math.round(b * 1000) / 1000),
    charts,
  };
}

// Turn some notes into hold notes (keep a finger on until the tail passes the line),
// with gaps around them. Path points are { t, lane }: start and end, same column.

// Seconds between two notes in the same column.
export const LANE_GAP = 0.45;

// Columns 1-2 are played by the left hand, 3-4 by the right.
const hand = (lane) => (lane < 2 ? 0 : 1);

function addLongNotes(notes, cfg, rng, beatLen, duration) {
  const range = (a) => a[0] + rng() * (a[a.length - 1] - a[0]);
  const out = [];
  let next = (notes[0] ? notes[0].t : 0) + range(cfg.every) + 2;
  let skipUntil = -1;
  const lastIn = [-10, -10, -10, -10]; // last time each column was used
  const keep = (n) => { out.push(n); lastIn[n.lane] = n.t; };
  let hold = null;          // the hold being played right now
  let lastDuring = -10;     // last tap kept while a hold is going (Hard)
  for (let i = 0; i < notes.length; i++) {
    const nt = notes[i];
    if (nt.t <= skipUntil) {
      // Hard: keep some taps in the other columns while the hold is held
      // (only on the other hand's columns, one at a time, so they are easy to reach)
      if (cfg.tapsDuringHold && hold && hand(nt.lane) !== hand(hold.lane) && nt.t > hold.t + 0.3 && nt.t < hold.end
        && nt.t - lastDuring >= 0.4 && nt.t - lastIn[nt.lane] >= LANE_GAP) {
        keep(nt);
        lastDuring = nt.t;
      }
      continue;
    }
    // a column's first note after a long note must also be clear of its tail
    if (nt.t - lastIn[nt.lane] < LANE_GAP) continue;
    const sameTime = (notes[i + 1] && notes[i + 1].t === nt.t) || (notes[i - 1] && notes[i - 1].t === nt.t);
    if (nt.t < next || sameTime) { keep(nt); continue; }
    const beatsLong = Math.round(range(cfg.holdBeats));
    const end = Math.round((nt.t + beatsLong * beatLen) * 1000) / 1000;
    if (end > duration - 1.5) { keep(nt); continue; }
    const path = [{ t: nt.t, lane: nt.lane }, { t: end, lane: nt.lane }];
    hold = { t: nt.t, lane: nt.lane, type: 'hold', end, path };
    out.push(hold);
    lastIn[nt.lane] = end;
    skipUntil = end + Math.max(0.35, beatLen * 0.75);
    next = end + range(cfg.every);
  }
  return out;
}
