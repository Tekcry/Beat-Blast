// The gameplay: falling notes, judging taps, streaks, crowd meter and bonus round.
import * as A from './audio.js';
import * as FX from './fx.js';
import { settings } from './settings.js';

// Four lanes, always: each its own bright colour with a square button.
const COLORS = ['#ff2d78', '#ffc414', '#1fe070', '#2f8bff'];
const SHAPES = ['triangle', 'circle', 'diamond', 'star'];
const KEYS = [['d', 'a', 'arrowleft'], ['f', 's', 'arrowdown'], ['j', 'w', 'arrowup'], ['k', 'l', 'arrowright']];
const KEY_LABEL = ['D', 'F', 'J', 'K'];
const APPROACH = { slow: 2.3, normal: 1.8, fast: 1.35 };
const DIFF_APPROACH = { easy: 1.15, normal: 1.0, hard: 0.85 };
const WINDOW_SCALE = { easy: 1.35, normal: 1.15, hard: 1.0 };
const POINTS = { perfect: 100, great: 70, good: 40 };
const RATING_TEXT = { perfect: 'PERFECT!', great: 'GREAT!', good: 'GOOD', miss: 'MISS' };

const MILESTONES = {
  10: ['🔥 10 IN A ROW!', 'Ten in a row!'],
  25: ["⚡ 25 STREAK! YOU'RE ON FIRE!", "You're on fire!"],
  50: ['🚀 50 STREAK! UNSTOPPABLE!', 'Unstoppable!'],
  75: ['🌟 75 STREAK! INCREDIBLE!', 'Incredible!'],
  100: ['👑 100 STREAK! LEGENDARY!', 'Legendary!'],
};

function drawShape(g, shape, x, y, s) {
  g.beginPath();
  if (shape === 'triangle') {
    g.moveTo(x, y - s);
    g.lineTo(x + s * 0.95, y + s * 0.72);
    g.lineTo(x - s * 0.95, y + s * 0.72);
    g.closePath();
  } else if (shape === 'circle') {
    g.arc(x, y, s * 0.8, 0, Math.PI * 2);
  } else if (shape === 'diamond') {
    g.moveTo(x, y - s);
    g.lineTo(x + s * 0.85, y);
    g.lineTo(x, y + s);
    g.lineTo(x - s * 0.85, y);
    g.closePath();
  } else {
    for (let i = 0; i < 10; i++) {
      const r = i % 2 ? s * 0.45 : s * 1.05;
      const a = -Math.PI / 2 + (i * Math.PI) / 5;
      g[i ? 'lineTo' : 'moveTo'](x + Math.cos(a) * r, y + Math.sin(a) * r);
    }
    g.closePath();
  }
}

function roundSq(g, x, y, size, r) {
  const h = size / 2;
  g.beginPath();
  g.moveTo(x - h + r, y - h);
  g.arcTo(x + h, y - h, x + h, y + h, r);
  g.arcTo(x + h, y + h, x - h, y + h, r);
  g.arcTo(x - h, y + h, x - h, y - h, r);
  g.arcTo(x - h, y - h, x + h, y - h, r);
  g.closePath();
}

function rgba(hex, a) {
  const n = parseInt(hex.slice(1), 16);
  return `rgba(${(n >> 16) & 255},${(n >> 8) & 255},${n & 255},${a})`;
}

function shade(hex, amt) {
  const n = parseInt(hex.slice(1), 16);
  let r = (n >> 16) & 255, gg = (n >> 8) & 255, b = n & 255;
  const f = (c) => Math.max(0, Math.min(255, Math.round(amt < 0 ? c * (1 + amt) : c + (255 - c) * amt)));
  r = f(r); gg = f(gg); b = f(b);
  return `rgb(${r},${gg},${b})`;
}

export class Game {
  constructor({ canvas, els, onFinish, onPauseRequest }) {
    this.canvas = canvas;
    this.g = canvas.getContext('2d');
    this.els = els;
    this.onFinish = onFinish;
    this.onPauseRequest = onPauseRequest;
    this.running = false;
    this.src = null;
    this._raf = 0;
    this._touch = matchMedia('(pointer: coarse)').matches;

    this._onKey = (e) => this.keyDown(e);
    this._onKeyUp = (e) => this.keyUp(e);
    this._onPointer = (e) => this.pointerDown(e);
    this._onPointerUp = (e) => this.pointerUp(e);
    this._onResize = () => this.resize();
    canvas.addEventListener('pointerdown', this._onPointer);
    canvas.addEventListener('pointerup', this._onPointerUp);
    canvas.addEventListener('pointercancel', this._onPointerUp);
    addEventListener('resize', this._onResize);
  }

  // ------------------------------------------------------------ setup
  load({ buffer, chart, beats, diff, title }) {
    this.buffer = buffer;
    this.diff = diff;
    this.lanes = chart.lanes;
    this.title = title;
    this.beats = beats || [];
    this.duration = buffer.duration;
    this.notes = chart.notes.map((n) => ({ t: n.t, lane: n.lane, judged: false, hit: false }));
    this.laneNotes = Array.from({ length: this.lanes }, () => []);
    this.notes.forEach((n, i) => this.laneNotes[n.lane].push(i));
    this.laneIdx = new Array(this.lanes).fill(0);
    this.drawFrom = 0;
    this.approach = APPROACH[settings.speed] * DIFF_APPROACH[diff];
    const s = WINDOW_SCALE[diff];
    this.win = { perfect: 0.05 * s, great: 0.095 * s, good: 0.145 * s };

    this.score = 0;
    this.shownScore = -1;
    this.streak = 0;
    this.maxStreak = 0;
    this.counts = { perfect: 0, great: 0, good: 0, miss: 0 };
    this.hype = 0;
    this.bonusUntil = -1;
    this.lastMilestone = 0;
    this.pressed = new Array(this.lanes).fill(0);
    this.laneFlash = new Array(this.lanes).fill(-9);
    this.effects = [];
    this.sparks = [];
    this.beatIdx = 0;
    this.lastCount = null;
    this.pointerLanes = new Map();
    this.finished = false;

    this.els.title.textContent = title;
    this.els.combo.classList.remove('show');
    this.els.rating.className = 'rating';
    this.els.banner.className = 'banner';
    this.els.countdown.className = 'countdown';
    this.els.hype.style.width = '0%';
    this.els.screen.classList.remove('bonus');
    this.updateHud(true);
    this.resize();
    this.buildSprites();
    this.render(-this.approach - 1);
  }

  start() {
    const ctx = A.getCtx();
    this.leadIn = Math.max(3.3, this.approach + 0.8);
    this.t0 = ctx.currentTime + this.leadIn;
    this.src = A.playMusic(this.buffer, this.t0);
    // countdown beeps on whole seconds before the music starts
    for (let i = 3; i >= 1; i--) A.sfx.countdown(false, this.t0 - i * 0.8);
    A.sfx.countdown(true, this.t0);
    this.running = true;
    this.paused = false;
    this._lastCtx = -1;
    addEventListener('keydown', this._onKey);
    addEventListener('keyup', this._onKeyUp);
    const loop = () => {
      if (!this.running) return;
      this.frame();
      this._raf = requestAnimationFrame(loop);
    };
    this._raf = requestAnimationFrame(loop);
  }

  stop() {
    this.running = false;
    cancelAnimationFrame(this._raf);
    removeEventListener('keydown', this._onKey);
    removeEventListener('keyup', this._onKeyUp);
    A.stopSource(this.src);
    this.src = null;
    FX.partyOff();
    this.els.screen.classList.remove('bonus');
  }

  async pause() {
    if (!this.running || this.paused) return;
    this.paused = true;
    await A.suspend();
  }

  async resume() {
    if (!this.paused) return;
    this.paused = false;
    await A.resume();
  }

  // Song time in seconds (negative during the countdown), smoothed between audio clock ticks.
  songTime() {
    const ctx = A.getCtx();
    const c = ctx.currentTime;
    const p = performance.now();
    if (c !== this._lastCtx || ctx.state !== 'running') {
      this._lastCtx = c;
      this._lastPerf = p;
    }
    const extra = Math.min(0.1, (p - this._lastPerf) / 1000);
    const lat = ctx.outputLatency || ctx.baseLatency || 0;
    return c + extra - this.t0 - lat - settings.delayMs / 1000;
  }

  // ------------------------------------------------------------ layout
  resize() {
    const r = this.canvas.getBoundingClientRect();
    this.dpr = Math.min(2, window.devicePixelRatio || 1);
    this.W = r.width;
    this.H = r.height;
    this.canvas.width = Math.round(r.width * this.dpr);
    this.canvas.height = Math.round(r.height * this.dpr);
    const lanes = this.lanes || 4;
    this.laneW = Math.min(this.W / lanes, 250);
    this.x0 = (this.W - this.laneW * lanes) / 2;
    this.pad = Math.min(this.laneW * 0.84, this.H * 0.19);      // square button size
    this.noteS = Math.min(this.pad * 0.8, this.H * 0.115);      // square note size
    this.noteR = this.noteS / 2;
    this.hitY = this.H - this.pad / 2 - Math.max(14, this.laneW * 0.08);
    this.els.rating.style.top = Math.max(150, this.hitY - this.pad * 1.45) + 'px';
    if (this.notes) this.buildSprites();
  }

  laneX(l) { return this.x0 + this.laneW * (l + 0.5); }

  // Draws a chunky square button into a new canvas sprite.
  squareSprite(size, col, shape, mode) {
    const d = this.dpr;
    const S = Math.ceil(size * 1.3);
    const c = document.createElement('canvas');
    c.width = c.height = S * d;
    const g = c.getContext('2d');
    g.scale(d, d);
    const cx = S / 2, cy = S / 2;
    const rad = size * 0.2;
    const lw = Math.max(3, size * 0.07);
    if (mode === 'note') {
      // drop shadow + chunky white border
      g.fillStyle = 'rgba(20,0,40,0.55)';
      roundSq(g, cx, cy + size * 0.07, size, rad); g.fill();
      g.shadowColor = '#fff';
      g.shadowBlur = size * 0.25;
      g.fillStyle = '#fff';
      roundSq(g, cx, cy, size, rad); g.fill();
      g.shadowBlur = 0;
      const grad = g.createLinearGradient(0, cy - size / 2, 0, cy + size / 2);
      grad.addColorStop(0, shade(col, 0.45));
      grad.addColorStop(0.5, col);
      grad.addColorStop(1, shade(col, -0.25));
      g.fillStyle = grad;
      roundSq(g, cx, cy, size - lw * 2, rad * 0.75); g.fill();
      g.fillStyle = 'rgba(255,255,255,0.45)';
      roundSq(g, cx, cy - size * 0.24, size * 0.68, size * 0.1); g.fill();
      g.lineWidth = Math.max(2, size * 0.06);
      g.strokeStyle = 'rgba(40,0,60,0.6)';
      drawShape(g, shape, cx, cy + size * 0.03, size * 0.24);
      g.fillStyle = '#fff';
      g.stroke(); g.fill();
    } else {
      const on = mode === 'on';
      g.fillStyle = 'rgba(20,0,40,0.6)';
      roundSq(g, cx, cy + size * 0.06, size, rad); g.fill();
      g.shadowColor = col;
      g.shadowBlur = size * (on ? 0.5 : 0.25);
      const grad = g.createLinearGradient(0, cy - size / 2, 0, cy + size / 2);
      grad.addColorStop(0, on ? shade(col, 0.6) : shade(col, 0.15));
      grad.addColorStop(1, on ? col : shade(col, -0.45));
      g.fillStyle = grad;
      roundSq(g, cx, cy, size, rad); g.fill();
      g.shadowBlur = 0;
      g.lineWidth = lw;
      g.strokeStyle = on ? '#fff' : shade(col, 0.55);
      roundSq(g, cx, cy, size - lw, rad); g.stroke();
      g.globalAlpha = on ? 1 : 0.75;
      drawShape(g, shape, cx, cy - size * 0.04, size * 0.22);
      g.fillStyle = '#fff';
      g.fill();
    }
    return { canvas: c, S };
  }

  buildSprites() {
    this.noteSprites = [];
    this.padSprites = [];
    this.padOnSprites = [];
    for (let l = 0; l < this.lanes; l++) {
      this.noteSprites.push(this.squareSprite(this.noteS, COLORS[l], SHAPES[l], 'note'));
      this.padSprites.push(this.squareSprite(this.pad, COLORS[l], SHAPES[l], 'pad'));
      this.padOnSprites.push(this.squareSprite(this.pad, COLORS[l], SHAPES[l], 'on'));
    }
  }

  // ------------------------------------------------------------ input
  keyDown(e) {
    if (e.key === 'Escape' || e.key === 'p' || e.key === 'P') {
      e.preventDefault();
      this.onPauseRequest();
      return;
    }
    if (this.paused) return;
    const k = e.key.toLowerCase();
    const lane = KEYS.findIndex((ks) => ks.includes(k));
    if (lane < 0) return;
    e.preventDefault();
    if (e.repeat) return;
    this.press(lane, e.timeStamp);
  }

  keyUp(e) {
    const k = e.key.toLowerCase();
    const lane = KEYS.findIndex((ks) => ks.includes(k));
    if (lane >= 0) this.pressed[lane] = 0;
  }

  pointerDown(e) {
    if (!this.running || this.paused) return;
    e.preventDefault();
    const r = this.canvas.getBoundingClientRect();
    const x = e.clientX - r.left;
    const lane = Math.max(0, Math.min(this.lanes - 1, Math.floor((x - this.x0) / this.laneW)));
    this.pointerLanes.set(e.pointerId, lane);
    this.press(lane, e.timeStamp);
  }

  pointerUp(e) {
    const lane = this.pointerLanes.get(e.pointerId);
    if (lane !== undefined) {
      this.pressed[lane] = 0;
      this.pointerLanes.delete(e.pointerId);
    }
  }

  press(lane, stamp) {
    if (!this.running || this.paused) return;
    let t = this.songTime();
    const lag = stamp ? performance.now() - stamp : 0;
    if (lag > 0 && lag < 150) t -= lag / 1000;
    this.pressed[lane] = 1;
    this.laneFlash[lane] = t;
    const list = this.laneNotes[lane];
    let i = this.laneIdx[lane];
    while (i < list.length && this.notes[list[i]].judged) i++;
    this.laneIdx[lane] = i;
    for (let k = i; k < Math.min(list.length, i + 3); k++) {
      const n = this.notes[list[k]];
      if (n.judged) continue;
      const dt = t - n.t;
      if (Math.abs(dt) <= this.win.good) {
        this.judge(n, dt, t);
        return;
      }
      if (n.t - t > this.win.good) break;
    }
  }

  // ------------------------------------------------------------ scoring
  judge(n, dt, t) {
    const ad = Math.abs(dt);
    const rating = ad <= this.win.perfect ? 'perfect' : ad <= this.win.great ? 'great' : 'good';
    n.judged = true;
    n.hit = true;
    this.counts[rating]++;
    this.streak++;
    this.maxStreak = Math.max(this.maxStreak, this.streak);
    const bonus = t < this.bonusUntil ? 2 : 1;
    this.score += POINTS[rating] * this.multiplier() * bonus;
    if (t >= this.bonusUntil) {
      this.hype = Math.min(100, this.hype + { perfect: 3.2, great: 2.4, good: 1.4 }[rating]);
      if (this.hype >= 100) this.startBonus(t);
    }
    this.showRating(rating);
    A.sfx.hit(n.lane, this.lanes, rating);
    const x = this.laneX(n.lane);
    const col = COLORS[n.lane];
    this.effects.push({ x, y: this.hitY, col, t0: performance.now(), perfect: rating === 'perfect' });
    const count = rating === 'perfect' ? 14 : 8;
    for (let i = 0; i < count; i++) {
      const a = -Math.PI * Math.random();
      const s = 3 + Math.random() * 6;
      this.sparks.push({ x, y: this.hitY, vx: Math.cos(a) * s, vy: Math.sin(a) * s, life: 1, col: rating === 'perfect' ? (i % 2 ? '#fff' : col) : col });
    }
    this.checkMilestone();
    this.updateHud();
  }

  miss(n) {
    n.judged = true;
    this.counts.miss++;
    if (this.streak >= 15) {
      A.sfx.aww();
    } else {
      A.sfx.miss();
    }
    this.streak = 0;
    this.lastMilestone = 0;
    this.hype = Math.max(0, this.hype - 6);
    this.showRating('miss');
    this.updateHud();
  }

  multiplier() {
    return Math.min(4, 1 + Math.floor(this.streak / 10));
  }

  startBonus(t) {
    this.bonusUntil = t + 10;
    this.hype = 100;
    this.els.screen.classList.add('bonus');
    this.showBanner('🎉 BONUS ROUND! DOUBLE POINTS! 🎉', 'gold');
    A.sfx.fanfare();
    A.sfx.cheer(2);
    FX.cannons(40);
    FX.party(10000);
    FX.flash('#ffd23f');
  }

  checkMilestone() {
    const s = this.streak;
    let m = MILESTONES[s];
    if (!m && s > 100 && s % 50 === 0) m = [`👑 ${s} STREAK! SUPERSTAR!`, `${s} in a row! Superstar!`];
    if (!m) return;
    this.lastMilestone = s;
    this.showBanner(m[0]);
    if (s >= 50) A.sfx.airhorn();
    A.sfx.cheer(1.6);
    FX.cannons(s >= 50 ? 45 : 25);
    FX.party(1800);
    FX.flash();
    this.els.combo.classList.remove('boom');
    void this.els.combo.offsetWidth;
    this.els.combo.classList.add('boom');
  }

  showRating(r) {
    const el = this.els.rating;
    el.textContent = RATING_TEXT[r];
    el.className = 'rating';
    void el.offsetWidth;
    el.className = 'rating show ' + r;
  }

  showBanner(text, cls = '') {
    const el = this.els.banner;
    el.textContent = text;
    el.className = 'banner';
    void el.offsetWidth;
    el.className = 'banner show ' + cls;
  }

  updateHud(force) {
    if (force || this.shownScore !== this.score) {
      this.els.score.textContent = this.score.toLocaleString();
      this.shownScore = this.score;
    }
    const c = this.els.combo;
    if (this.streak >= 3) {
      c.classList.add('show');
      this.els.comboNum.textContent = this.streak;
      const m = this.multiplier();
      this.els.mult.textContent = m > 1 ? `x${m}` : '';
      c.dataset.level = Math.min(4, m);
    } else {
      c.classList.remove('show');
    }
  }

  stats() {
    const total = this.notes.length || 1;
    const c = this.counts;
    const acc = (c.perfect + c.great * 0.75 + c.good * 0.5) / total;
    const stars = acc >= 0.93 ? 5 : acc >= 0.82 ? 4 : acc >= 0.66 ? 3 : acc >= 0.45 ? 2 : 1;
    return { score: this.score, counts: { ...c }, maxStreak: this.maxStreak, accuracy: acc, stars, total: this.notes.length };
  }

  // ------------------------------------------------------------ frame
  frame() {
    if (this.paused) return;
    const t = this.songTime();

    // countdown display
    if (t < 0) {
      const n = Math.ceil(-t / 0.8);
      const label = n <= 3 ? String(n) : '';
      if (label !== this.lastCount) {
        this.lastCount = label;
        const el = this.els.countdown;
        el.textContent = label;
        el.className = 'countdown';
        if (label) { void el.offsetWidth; el.className = 'countdown show'; }
      }
    } else if (this.lastCount !== 'GO') {
      this.lastCount = 'GO';
      const el = this.els.countdown;
      el.textContent = 'GO!';
      el.className = 'countdown';
      void el.offsetWidth;
      el.className = 'countdown show go';
      FX.flash('#2de2e6');
    }

    // auto-miss notes that slipped past
    for (let l = 0; l < this.lanes; l++) {
      const list = this.laneNotes[l];
      let i = this.laneIdx[l];
      while (i < list.length) {
        const n = this.notes[list[i]];
        if (n.judged) { i++; continue; }
        if (t - n.t > this.win.good) { this.miss(n); i++; continue; }
        break;
      }
      this.laneIdx[l] = i;
    }

    // stage lights pulse on the beat
    while (this.beatIdx < this.beats.length && this.beats[this.beatIdx] <= t) {
      this.beatIdx++;
      const lb = this.els.lightbar;
      lb.classList.toggle('alt');
    }

    // bonus round meter drains while active
    if (t < this.bonusUntil) {
      this.hype = Math.max(0, ((this.bonusUntil - t) / 10) * 100);
    } else if (this.bonusUntil > 0 && this.els.screen.classList.contains('bonus')) {
      this.els.screen.classList.remove('bonus');
      this.hype = 0;
    }
    this.els.hype.style.width = this.hype.toFixed(1) + '%';
    this.els.progress.style.width = Math.max(0, Math.min(100, (t / this.duration) * 100)) + '%';

    this.render(t);

    if (!this.finished && t > this.duration + 0.3) {
      this.finished = true;
      const s = this.stats();
      this.stop();
      this.onFinish(s);
    }
  }

  render(t) {
    const g = this.g;
    const { W, H, lanes, laneW, x0, hitY, noteS, pad } = this;
    g.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
    g.clearRect(0, 0, W, H);
    const hwW = laneW * lanes;
    const bonus = t < this.bonusUntil;
    const now = performance.now();

    // four coloured lanes
    for (let l = 0; l < lanes; l++) {
      const col = COLORS[l];
      const lx = x0 + l * laneW;
      const lg = g.createLinearGradient(0, 0, 0, H);
      lg.addColorStop(0, rgba(col, 0.5));
      lg.addColorStop(0.6, rgba(col, 0.68));
      lg.addColorStop(1, rgba(col, 0.88));
      g.fillStyle = '#1a0436';
      g.fillRect(lx, 0, laneW, H);
      g.fillStyle = lg;
      g.fillRect(lx, 0, laneW, H);
      // flash when pressed
      const since = t - this.laneFlash[l];
      const a = this.pressed[l] ? 0.5 : Math.max(0, 0.5 - since * 2.5);
      if (a > 0.01) {
        const fg = g.createLinearGradient(0, hitY, 0, 0);
        fg.addColorStop(0, rgba('#ffffff', a));
        fg.addColorStop(1, rgba('#ffffff', 0));
        g.fillStyle = fg;
        g.fillRect(lx, 0, laneW, hitY);
      }
    }
    // bonus round: rainbow shimmer over the lanes
    if (bonus) {
      g.globalAlpha = 0.18;
      g.fillStyle = `hsl(${(now / 5) % 360},100%,60%)`;
      g.fillRect(x0, 0, hwW, H);
      g.globalAlpha = 1;
    }
    g.strokeStyle = 'rgba(255,255,255,0.55)';
    g.lineWidth = 3;
    for (let l = 1; l < lanes; l++) {
      g.beginPath(); g.moveTo(x0 + l * laneW, 0); g.lineTo(x0 + l * laneW, H); g.stroke();
    }
    // side rails
    g.strokeStyle = bonus ? `hsl(${(now / 4) % 360},100%,65%)` : '#ffffff';
    g.lineWidth = 5;
    g.shadowColor = g.strokeStyle;
    g.shadowBlur = 14;
    g.beginPath(); g.moveTo(x0, 0); g.lineTo(x0, H); g.moveTo(x0 + hwW, 0); g.lineTo(x0 + hwW, H); g.stroke();
    g.shadowBlur = 0;

    const speed = (hitY + noteS) / this.approach;

    // beat lines
    g.lineWidth = 3;
    for (let i = Math.max(0, this.beatIdx - 2); i < this.beats.length; i++) {
      const b = this.beats[i];
      const y = hitY - (b - t) * speed;
      if (y < -10) break;
      if (y > hitY) continue;
      g.strokeStyle = `rgba(255,255,255,${0.08 + 0.2 * (y / hitY)})`;
      g.beginPath(); g.moveTo(x0, y); g.lineTo(x0 + hwW, y); g.stroke();
    }

    // square buttons (pulse on the beat)
    let pulse = 0;
    const lb = this.beats[this.beatIdx - 1];
    if (lb !== undefined) pulse = Math.exp(-(t - lb) * 10);
    for (let l = 0; l < lanes; l++) {
      const x = this.laneX(l);
      const on = this.pressed[l] || t - this.laneFlash[l] < 0.08;
      const sp = on ? this.padOnSprites[l] : this.padSprites[l];
      const sc = (on ? 0.93 : 1) + pulse * 0.05;
      const S = sp.S * sc;
      g.drawImage(sp.canvas, x - S / 2, hitY - S / 2 + (on ? pad * 0.04 : 0), S, S);
      if (!this._touch) {
        g.fillStyle = 'rgba(255,255,255,0.9)';
        g.font = `700 ${Math.round(pad * 0.16)}px Fredoka, sans-serif`;
        g.textAlign = 'center';
        g.textBaseline = 'middle';
        g.fillText(KEY_LABEL[l], x, hitY + pad * 0.3);
      }
    }

    // square notes
    while (this.drawFrom < this.notes.length && this.notes[this.drawFrom].t < t - 1.5) this.drawFrom++;
    for (let i = this.drawFrom; i < this.notes.length; i++) {
      const n = this.notes[i];
      const y = hitY - (n.t - t) * speed;
      if (y < -noteS) break;
      if (n.hit) continue;
      if (y > H + noteS) continue;
      const sp = this.noteSprites[n.lane];
      g.globalAlpha = n.judged ? 0.3 : 1;
      g.drawImage(sp.canvas, this.laneX(n.lane) - sp.S / 2, y - sp.S / 2, sp.S, sp.S);
    }
    g.globalAlpha = 1;

    // hit bursts: expanding squares
    this.effects = this.effects.filter((e) => {
      const k = (now - e.t0) / 320;
      if (k >= 1) return false;
      g.globalAlpha = 1 - k;
      g.strokeStyle = e.perfect ? '#fff' : e.col;
      g.lineWidth = 8 * (1 - k) + 1;
      const size = pad * (1 + k * 0.6);
      roundSq(g, e.x, e.y, size, size * 0.2);
      g.stroke();
      return true;
    });
    // sparks
    this.sparks = this.sparks.filter((p) => {
      p.x += p.vx; p.y += p.vy; p.vy += 0.3; p.life -= 0.035;
      if (p.life <= 0) return false;
      g.globalAlpha = p.life;
      g.fillStyle = p.col;
      const sz = 7 * p.life + 2;
      g.fillRect(p.x - sz / 2, p.y - sz / 2, sz, sz);
      return true;
    });
    g.globalAlpha = 1;
  }
}
