// Confetti, stage lights and marquee bulbs.

const canvas = document.getElementById('confetti');
const g = canvas.getContext('2d');
let parts = [];
let running = false;
let dpr = 1;

const COLORS = ['#ffd23f', '#ff3cac', '#2de2e6', '#3ddc84', '#4d9dff', '#ff4d6d', '#ffffff', '#b967ff'];

function resize() {
  dpr = Math.min(2, window.devicePixelRatio || 1);
  canvas.width = innerWidth * dpr;
  canvas.height = innerHeight * dpr;
}
addEventListener('resize', resize);
resize();

function spawn(x, y, vx, vy) {
  parts.push({
    x, y, vx, vy,
    rot: Math.random() * Math.PI, vr: (Math.random() - 0.5) * 0.4,
    w: 6 + Math.random() * 8, h: 4 + Math.random() * 6,
    color: COLORS[(Math.random() * COLORS.length) | 0],
    life: 0, max: 2.5 + Math.random() * 2,
    round: Math.random() < 0.3,
  });
}

export function burst(x, y, count = 60, power = 1) {
  for (let i = 0; i < count; i++) {
    const a = Math.random() * Math.PI * 2;
    const s = (4 + Math.random() * 9) * power;
    spawn(x, y, Math.cos(a) * s, Math.sin(a) * s - 6 * power);
  }
  start();
}

// Confetti cannons from both bottom corners.
export function cannons(count = 50) {
  for (let i = 0; i < count; i++) {
    spawn(0, innerHeight, 6 + Math.random() * 10, -(14 + Math.random() * 12));
    spawn(innerWidth, innerHeight, -(6 + Math.random() * 10), -(14 + Math.random() * 12));
  }
  start();
}

let rainUntil = 0;
export function rain(ms = 3000) {
  rainUntil = Math.max(rainUntil, performance.now() + ms);
  start();
}

export function clear() {
  parts = [];
  rainUntil = 0;
}

let last = 0;
function start() {
  if (running) return;
  running = true;
  last = performance.now();
  requestAnimationFrame(tick);
}

function tick(now) {
  const dt = Math.min(0.05, (now - last) / 1000);
  last = now;
  if (now < rainUntil) {
    for (let i = 0; i < 4; i++) spawn(Math.random() * innerWidth, -20, (Math.random() - 0.5) * 3, Math.random() * 3);
  }
  g.setTransform(dpr, 0, 0, dpr, 0, 0);
  g.clearRect(0, 0, innerWidth, innerHeight);
  const k = dt * 60;
  parts = parts.filter((p) => {
    p.life += dt;
    p.vy += 0.35 * k;
    p.vx *= Math.pow(0.985, k);
    p.vy *= Math.pow(0.985, k);
    p.x += p.vx * k;
    p.y += p.vy * k;
    p.rot += p.vr * k;
    if (p.life > p.max || p.y > innerHeight + 40) return false;
    g.save();
    g.translate(p.x, p.y);
    g.rotate(p.rot);
    g.globalAlpha = Math.min(1, (p.max - p.life) * 2);
    g.fillStyle = p.color;
    if (p.round) {
      g.beginPath(); g.arc(0, 0, p.w / 2, 0, Math.PI * 2); g.fill();
    } else {
      g.fillRect(-p.w / 2, -p.h / 2, p.w, Math.abs(Math.cos(p.rot * 2)) * p.h + 1);
    }
    g.restore();
    return true;
  });
  if (parts.length || now < rainUntil) requestAnimationFrame(tick);
  else { running = false; g.clearRect(0, 0, canvas.width, canvas.height); }
}

// ---------------------------------------------------------------- lights

let partyTimer = 0;
export function party(ms = 1500) {
  document.body.classList.add('party');
  clearTimeout(partyTimer);
  partyTimer = setTimeout(() => document.body.classList.remove('party'), ms);
}
export function partyOff() {
  clearTimeout(partyTimer);
  document.body.classList.remove('party');
}

const flashEl = document.getElementById('flash');
export function flash(color = '#ffffff') {
  flashEl.style.background = color;
  flashEl.classList.remove('go');
  void flashEl.offsetWidth;
  flashEl.classList.add('go');
}

export function shake(el = document.querySelector('main')) {
  el.classList.remove('shake');
  void el.offsetWidth;
  el.classList.add('shake');
}

// Put a ring of chasing light bulbs around an element.
export function bulbify(el, spacing = 30) {
  let holder = el.querySelector(':scope > .bulbs');
  if (!holder) {
    holder = document.createElement('div');
    holder.className = 'bulbs';
    el.appendChild(holder);
  }
  const place = () => {
    holder.innerHTML = '';
    const w = el.offsetWidth, h = el.offsetHeight;
    if (!w || !h) return;
    const inset = 3;
    const r = Math.min(26, h / 4);
    const pts = [];
    const line = (x1, y1, x2, y2) => {
      const len = Math.hypot(x2 - x1, y2 - y1);
      const n = Math.max(1, Math.round(len / spacing));
      for (let i = 0; i < n; i++) pts.push([x1 + ((x2 - x1) * i) / n, y1 + ((y2 - y1) * i) / n]);
    };
    line(r, inset, w - r, inset);
    line(w - inset, r, w - inset, h - r);
    line(w - r, h - inset, r, h - inset);
    line(inset, h - r, inset, r);
    pts.forEach(([x, y], i) => {
      const b = document.createElement('i');
      b.className = 'bulb';
      b.style.left = x + 'px';
      b.style.top = y + 'px';
      b.style.animationDelay = (i % 3) * -0.25 + 's';
      holder.appendChild(b);
    });
  };
  place();
  new ResizeObserver(place).observe(el);
}
