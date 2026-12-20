// Screens and the game-show flow: title -> contestant -> songs -> play -> results.
import { settings, saveSettings, loadJSON, saveJSON } from './settings.js';
import * as A from './audio.js';
import * as FX from './fx.js';
import { analyze, ANALYSIS_VERSION } from './analyzer.js';
import { DEMOS, renderDemo } from './demo-songs.js';
import * as Lib from './library.js';
import { Game } from './game.js';

const $ = (s) => document.querySelector(s);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const AVATARS = ['🦄', '🐶', '🐱', '🦊', '🐼', '🦖', '🐸', '🐵', '🐯', '🐙', '🦁', '🐧', '🚀', '🌟', '🤖', '👽'];
const DIFF_NAMES = { easy: 'Easy', normal: 'Medium', hard: 'Hard' };
const RESULT_TITLES = ['', 'GOOD EFFORT!', 'NICE TRY!', 'GREAT JOB!', 'AMAZING!', 'SUPERSTAR!'];
const TIPS = [
  'Tap the buttons when the notes reach the circles!',
  'Keyboard players: use D F J K or the arrow keys.',
  'Each colour has its own square button - tap it when a square lands on it!',
  'Every 10 in a row makes your points bigger!',
  'Fill the CROWD meter for a BONUS ROUND with double points!',
  'Listen to the beat - the notes follow the music.',
  'Using Bluetooth speakers? Set "Sound delay" in ⚙️ settings.',
];

const state = {
  contestant: loadJSON('bb_contestant', { name: '', avatar: '🦄' }),
  diff: loadJSON('bb_diff', 'easy'),
  songs: { mine: [], library: [] },
  selected: null,
  current: null,   // { song, buffer, analysis, diff }
  busy: false,
  previewId: null,
  previewToken: 0,
  preparing: new Map(), // song id -> promise while a newly added song is being scanned
  resultsToken: 0,
};

// ---------------------------------------------------------------- screens

function show(id) {
  if (id !== 'songs') stopPreview();
  document.querySelectorAll('.screen').forEach((s) => s.classList.toggle('active', s.id === 'screen-' + id));
  state.screen = id;
  A.sfx.whoosh();
}

function toast(msg, ms = 2600) {
  const t = $('#toast');
  t.textContent = msg;
  t.classList.add('show');
  clearTimeout(toast._t);
  toast._t = setTimeout(() => t.classList.remove('show'), ms);
}

function openModal(id) { $(id).classList.remove('hidden'); }
function closeModal(id) { $(id).classList.add('hidden'); }

// button click sound for everything
document.addEventListener('click', (e) => {
  if (e.target.closest('button, .song-card')) A.sfx.click();
}, true);

// ---------------------------------------------------------------- title

FX.bulbify($('#title-sign'), 30);

$('#btn-start').addEventListener('click', async () => {
  A.unlock();
  // Android home-screen installs can lock to upright; other browsers ignore this.
  try { screen.orientation.lock('portrait').catch(() => {}); } catch { /* not supported */ }
  A.sfx.fanfare();
  A.sfx.applause(3.2, 1);
  FX.cannons(50);
  FX.party(2500);
  setupContestant();
  show('contestant');
});

// ---------------------------------------------------------------- contestant

function setupContestant() {
  const box = $('#avatars');
  box.innerHTML = '';
  AVATARS.forEach((a) => {
    const b = document.createElement('button');
    b.className = 'avatar' + (a === state.contestant.avatar ? ' on' : '');
    b.textContent = a;
    b.setAttribute('aria-label', 'Choose ' + a);
    b.addEventListener('click', () => {
      state.contestant.avatar = a;
      box.querySelectorAll('.avatar').forEach((x) => x.classList.toggle('on', x === b));
      A.sfx.select();
    });
    box.appendChild(b);
  });
  $('#name-input').value = state.contestant.name;
}

$('#name-input').addEventListener('keydown', (e) => {
  if (e.key === 'Enter') $('#btn-contestant-ok').click();
});

$('#btn-contestant-ok').addEventListener('click', () => {
  const name = $('#name-input').value.trim().slice(0, 14) || 'Superstar';
  state.contestant.name = name;
  saveJSON('bb_contestant', state.contestant);
  A.sfx.correct();
  A.sfx.applause(2.5, 0.9);
  FX.cannons(30);
  openSongs();
});

$('#chip-contestant').addEventListener('click', () => {
  setupContestant();
  show('contestant');
});

// ---------------------------------------------------------------- songs

async function openSongs() {
  $('#chip-avatar').textContent = state.contestant.avatar;
  $('#chip-name').textContent = state.contestant.name;
  show('songs');
  await refreshSongs();
}

async function refreshSongs() {
  const [mine, library] = await Promise.all([Lib.listMySongs(), Lib.listLibrary()]);
  state.songs.mine = mine;
  state.songs.library = library;
  renderGrid($('#grid-mine'), mine, true);
  renderGrid($('#grid-library'), library, false);
  $('#group-library').classList.toggle('hidden', !library.length);
  renderGrid($('#grid-demo'), DEMOS, false);
}

function starsHtml(n) {
  let s = '';
  for (let i = 0; i < 5; i++) s += `<span class="${i < n ? 'on' : ''}">★</span>`;
  return s;
}

function renderGrid(grid, songs, withAdd) {
  grid.innerHTML = '';
  songs.forEach((song, i) => {
    const b = document.createElement('div');
    b.className = 'song-card c' + (i % 6);
    b.dataset.id = song.id;
    b.setAttribute('role', 'button');
    b.tabIndex = 0;
    b.innerHTML = `<span class="sc-emoji"></span>
      <span class="sc-info"><span class="sc-title"></span><span class="sc-artist"></span><span class="sc-stars">${starsHtml(Lib.bestStars(song.id))}</span></span>
      <button class="sc-play">▶ PLAY</button>`;
    b.querySelector('.sc-emoji').textContent = song.emoji || '🎵';
    b.querySelector('.sc-title').textContent = song.title;
    b.querySelector('.sc-artist').textContent = state.preparing.has(song.id) ? '⏳ Getting ready…' : (song.artist || '');
    b.addEventListener('click', (e) => {
      if (e.target.closest('.sc-play')) { e.stopPropagation(); openPlayModal(song); }
      else selectSong(song);
    });
    b.addEventListener('keydown', (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); b.click(); } });
    grid.appendChild(b);
  });
  markCards();
  if (withAdd) {
    const add = document.createElement('button');
    add.className = 'song-card add-card';
    add.innerHTML = '<span class="sc-emoji">➕</span><span class="sc-info"><span class="sc-title">Add songs</span><span class="sc-artist">Pick music files from this device</span></span>';
    add.addEventListener('click', () => $('#file-input').click());
    grid.appendChild(add);
  }
}

async function addFiles(files) {
  const list = Array.from(files).filter((f) => /^audio\//.test(f.type) || /\.(mp3|m4a|aac|wav|ogg|oga|flac|opus|webm)$/i.test(f.name));
  if (!list.length) { toast('Those files are not music files.'); return; }
  const added = [];
  for (const f of list) {
    try { added.push(await Lib.addSongFile(f)); } catch (err) { console.error(err); }
  }
  added.forEach(queuePrepare);
  toast(added.length ? `🎉 Added ${added.length} song${added.length > 1 ? 's' : ''}! Getting ready…` : 'Could not save those songs on this device.');
  if (added.length) { A.sfx.correct(); A.sfx.applause(1.5, 0.6); }
  await refreshSongs();
}

// Scan a newly added song straight away (one at a time) so its first play starts quickly.
let prepChain = Promise.resolve();
function queuePrepare(song) {
  const job = prepChain.then(async () => {
    const buf = await A.decode(await (await Lib.getSongBlob(song.id)).arrayBuffer());
    const analysis = await analyze(buf);
    await Lib.saveChart(song.id, analysis);
  }).catch((err) => {
    console.error(err);
    toast(`😕 Couldn't read "${song.title}". Try a different file.`, 4000);
  }).finally(() => {
    state.preparing.delete(song.id);
    if (state.screen === 'songs') refreshSongs();
  });
  prepChain = job;
  state.preparing.set(song.id, job);
}

$('#file-input').addEventListener('change', async (e) => {
  await addFiles(e.target.files);
  e.target.value = '';
});

// drag & drop music anywhere on the song screen
addEventListener('dragover', (e) => { e.preventDefault(); });
addEventListener('drop', (e) => {
  e.preventDefault();
  if (state.screen === 'songs' && e.dataTransfer && e.dataTransfer.files.length) addFiles(e.dataTransfer.files);
});

// ---------------------------------------------------------------- play modal

// ---------------------------------------------------------------- menu preview

const buffers = new Map(); // song id -> Promise<AudioBuffer> (a few recent ones)
function getBuffer(song) {
  if (!buffers.has(song.id)) {
    const p = (async () => {
      if (song.kind === 'demo') return renderDemo(song);
      const data = song.kind === 'mine'
        ? await (await Lib.getSongBlob(song.id)).arrayBuffer()
        : await fetch(song.url).then((r) => { if (!r.ok) throw new Error('Song file missing'); return r.arrayBuffer(); });
      return A.decode(data);
    })();
    p.catch(() => buffers.delete(song.id));
    buffers.set(song.id, p);
    while (buffers.size > 4) buffers.delete(buffers.keys().next().value);
  }
  return buffers.get(song.id);
}

function previewOffset(song, buf) {
  if (song.kind === 'demo') return 0.5 + (16 * 60) / song.bpm; // where the tune starts
  return buf.duration > 60 ? buf.duration * 0.3 : 0;           // skip most intros
}

function markCards(loadingId) {
  document.querySelectorAll('.song-card[data-id]').forEach((c) => {
    const sel = c.dataset.id === state.previewId;
    c.classList.toggle('selected', sel);
    c.classList.toggle('loading', sel && c.dataset.id === loadingId);
    c.classList.toggle('playing', sel && A.previewPlaying());
  });
}

function stopPreview() {
  state.previewToken++;
  A.stopPreview();
  markCards();
}

// Tap a song once: it's picked and starts playing. Tap it again to stop/start the music.
async function selectSong(song) {
  A.unlock();
  if (state.previewId === song.id && A.previewPlaying()) { stopPreview(); return; }
  state.selected = song;
  state.previewId = song.id;
  const token = ++state.previewToken;
  A.stopPreview();
  A.sfx.select();
  markCards(song.id);
  try {
    const buf = await getBuffer(song);
    if (token !== state.previewToken || state.screen !== 'songs') return;
    A.playPreview(buf, previewOffset(song, buf));
  } catch (err) {
    console.error(err);
    if (token === state.previewToken) toast("😕 Couldn't play that song. Try a different file.", 4000);
  }
  if (token === state.previewToken) markCards();
}

function openPlayModal(song) {
  state.selected = song;
  A.sfx.select();
  $('#mp-emoji').textContent = song.emoji || '🎵';
  $('#mp-title').textContent = song.title;
  $('#mp-artist').textContent = song.artist || '';
  document.querySelectorAll('.diff').forEach((b) => {
    const best = Lib.getBest(song.id, b.dataset.diff);
    b.querySelector('.diff-best').innerHTML = best ? `${starsHtml(best.stars)}<em>${best.score.toLocaleString()}</em>` : '<em>Not played yet</em>';
    b.classList.toggle('on', b.dataset.diff === state.diff);
  });
  $('#btn-delete-song').classList.toggle('hidden', song.kind !== 'mine');
  openModal('#modal-play');
}

// Picking a difficulty starts the game.
document.querySelectorAll('.diff').forEach((b) => {
  b.addEventListener('click', () => {
    state.diff = b.dataset.diff;
    saveJSON('bb_diff', state.diff);
    document.querySelectorAll('.diff').forEach((x) => x.classList.toggle('on', x === b));
    closeModal('#modal-play');
    playSong(state.selected, state.diff);
  });
});

$('#btn-close-play').addEventListener('click', () => closeModal('#modal-play'));
$('#btn-delete-song').addEventListener('click', async () => {
  const s = state.selected;
  if (!s || s.kind !== 'mine') return;
  if (!confirm(`Remove "${s.title}" from this device?`)) return;
  if (state.previewId === s.id) { stopPreview(); state.previewId = null; }
  buffers.delete(s.id);
  await Lib.deleteSong(s.id);
  closeModal('#modal-play');
  toast('Song removed.');
  refreshSongs();
});

// ---------------------------------------------------------------- loading + analysis

async function loadSong(song, onProgress) {
  if (state.current && state.current.song.id === song.id) return state.current;
  onProgress(0.05, song.kind === 'demo' ? 'Warming up the band…' : 'Tuning the instruments…');
  const buffer = await getBuffer(song);
  if (state.preparing.has(song.id)) {
    onProgress(0.1, 'Almost ready…');
    await state.preparing.get(song.id);
  }
  let analysis = await Lib.getChart(song.id);
  if (!analysis || analysis.version !== ANALYSIS_VERSION || Math.abs(analysis.duration - buffer.duration) > 0.5) {
    onProgress(0.12, 'The judges are listening to the beat…');
    analysis = await analyze(buffer, (p) => onProgress(0.12 + p * 0.88));
    if (song.kind !== 'demo') Lib.saveChart(song.id, analysis);
  }
  onProgress(1, 'Ready!');
  state.current = { song, buffer, analysis };
  return state.current;
}

let tipTimer = 0;
function startTips() {
  let i = Math.floor(Math.random() * TIPS.length);
  const el = $('#loading-tip');
  el.textContent = '💡 ' + TIPS[i];
  clearInterval(tipTimer);
  tipTimer = setInterval(() => { i = (i + 1) % TIPS.length; el.textContent = '💡 ' + TIPS[i]; }, 3500);
}

// ---------------------------------------------------------------- game

const game = new Game({
  canvas: $('#game-canvas'),
  els: {
    screen: $('#screen-game'),
    score: $('#hud-score'),
    title: $('#hud-title'),
    progress: $('#hud-progress'),
    hype: $('#hype-fill'),
    combo: $('#combo'),
    comboNum: $('#combo-num'),
    mult: $('#mult'),
    rating: $('#rating'),
    banner: $('#banner'),
    countdown: $('#countdown'),
    lightbar: $('#lightbar'),
    lives: $('#hud-lives'),
  },
  onFinish: (stats) => showResults(stats),
  onPauseRequest: () => pauseGame(),
});

async function playSong(song, diff) {
  if (state.busy || !song) return;
  state.busy = true;
  A.unlock();
  try {
    show('loading');
    startTips();
    $('#loading-fill').style.width = '0%';
    const cur = await loadSong(song, (p, msg) => {
      $('#loading-fill').style.width = Math.round(p * 100) + '%';
      if (msg) $('#loading-title').textContent = msg;
    });
    clearInterval(tipTimer);
    state.current.diff = diff;
    const chart = cur.analysis.charts[diff];
    if (!chart || chart.notes.length < 5) throw new Error('Could not find a beat in this song');

    show('game');
    game.load({ buffer: cur.buffer, chart, beats: cur.analysis.beats, diff, title: song.title });
    FX.party(2200);
    A.sfx.fanfare();
    A.sfx.applause(3, 0.9);
    await sleep(2000);
    if (state.screen !== 'game') return;
    game.start();
  } catch (err) {
    console.error(err);
    clearInterval(tipTimer);
    A.sfx.buzzer();
    toast('😕 Oops! ' + (err && err.message ? err.message : 'That song would not play.'), 4000);
    openSongs();
  } finally {
    state.busy = false;
  }
}

async function pauseGame() {
  if (!game.running || game.paused) return;
  await game.pause();
  openModal('#modal-pause');
}

$('#btn-pause').addEventListener('click', pauseGame);
$('#btn-resume').addEventListener('click', async () => {
  closeModal('#modal-pause');
  await game.resume();
});
$('#btn-restart').addEventListener('click', async () => {
  closeModal('#modal-pause');
  game.stop();
  await A.resume();
  const { song, diff } = state.current;
  playSong(song, diff);
});
$('#btn-quit').addEventListener('click', async () => {
  closeModal('#modal-pause');
  game.stop();
  await A.resume();
  openSongs();
});

// Upright only: pause if a phone/tablet is turned sideways (the "Turn me upright" screen shows).
const sideways = matchMedia('(orientation: landscape) and (pointer: coarse)');
const onSideways = () => { if (sideways.matches && game.running && !game.paused) pauseGame(); };
if (sideways.addEventListener) sideways.addEventListener('change', onSideways); else sideways.addListener(onSideways);

document.addEventListener('visibilitychange', () => {
  if (document.hidden && game.running && !game.paused) pauseGame();
});

// ---------------------------------------------------------------- results

async function showResults(stats) {
  const token = ++state.resultsToken;
  const alive = () => token === state.resultsToken && state.screen === 'results';
  const { song, diff } = state.current;
  const panel = $('.results-panel');
  panel.classList.add('hidden-reveal');
  $('#res-heading').textContent = 'And the results are in…';
  $('#res-record').classList.add('hidden');
  $('#res-title').textContent = '';
  $('#res-score').textContent = '0';
  $('#res-contestant').textContent = `${state.contestant.avatar} ${state.contestant.name} · ${song.title} · ${DIFF_NAMES[diff]}`;
  const stars = $('#res-stars');
  stars.innerHTML = '<span>★</span>'.repeat(5);
  const c = stats.counts;
  $('#res-stats').innerHTML = `
    <div class="st perfect"><b>${c.perfect}</b>Perfect</div>
    <div class="st great"><b>${c.great}</b>Great</div>
    <div class="st good"><b>${c.good}</b>Good</div>
    <div class="st miss"><b>${c.miss}</b>Miss</div>
    <div class="st wide"><b>🔥 ${stats.maxStreak}</b>Best streak</div>
    ${stats.failed
      ? `<div class="st wide"><b>🏁 ${Math.round(stats.progress * 100)}%</b>Of the song</div>`
      : `<div class="st wide"><b>🎯 ${Math.round(stats.accuracy * 100)}%</b>Accuracy</div>`}`;

  if (stats.failed) {
    // Ran out of lives: no stars, no record, quick friendly "try again".
    $('#btn-again').textContent = '🔁 Try Again';
    show('results');
    $('#res-heading').textContent = '💔 Out of lives!';
    await sleep(400);
    if (!alive()) return;
    panel.classList.remove('hidden-reveal');
    $('#res-score').textContent = stats.score.toLocaleString();
    $('#res-title').textContent = 'SO CLOSE!';
    $('#res-title').className = 'res-title pop s1';
    A.sfx.applause(2, 0.5);
    return;
  }
  $('#btn-again').textContent = '🔁 Play Again';
  const isRecord = Lib.saveScore(song.id, diff, {
    score: stats.score, stars: stats.stars, name: state.contestant.name, avatar: state.contestant.avatar, date: Date.now(),
  });

  show('results');
  A.sfx.drumroll(2.2);
  await sleep(2300);
  if (!alive()) return;
  FX.flash();
  panel.classList.remove('hidden-reveal');
  $('#res-heading').textContent = '🎤 The results! 🎤';

  // stars one by one
  for (let i = 0; i < stats.stars; i++) {
    await sleep(380);
    if (!alive()) return;
    stars.children[i].classList.add('on');
    A.sfx.star(i);
    const r = stars.children[i].getBoundingClientRect();
    FX.burst(r.left + r.width / 2, r.top + r.height / 2, 18, 0.6);
  }
  await sleep(300);
  if (!alive()) return;

  // score counts up
  const el = $('#res-score');
  const t0 = performance.now();
  const dur = 1300;
  await new Promise((res) => {
    let lastTick = 0;
    const step = (now) => {
      if (!alive()) return res();
      const k = Math.min(1, (now - t0) / dur);
      el.textContent = Math.round(stats.score * (1 - Math.pow(1 - k, 3))).toLocaleString();
      if (now - lastTick > 60 && k < 1) { A.sfx.tick(); lastTick = now; }
      if (k < 1) requestAnimationFrame(step); else res();
    };
    requestAnimationFrame(step);
  });
  if (!alive()) return;

  const title = RESULT_TITLES[stats.stars];
  $('#res-title').textContent = title;
  $('#res-title').className = 'res-title pop s' + stats.stars;
  A.sfx.fanfare();
  A.sfx.applause(2 + stats.stars * 0.6, 0.6 + stats.stars * 0.12);
  if (stats.stars >= 4) A.sfx.cheer(2.2);
  FX.cannons(15 + stats.stars * 12);
  FX.party(3000);
  if (stats.stars >= 4) FX.rain(3500);

  if (isRecord && stats.score > 0) {
    await sleep(700);
    if (!alive()) return;
    $('#res-record').classList.remove('hidden');
    A.sfx.airhorn();
    FX.rain(3000);
  }
}

$('#btn-again').addEventListener('click', () => {
  state.resultsToken++;
  FX.clear();
  const { song, diff } = state.current;
  playSong(song, diff);
});
$('#btn-pick').addEventListener('click', () => {
  state.resultsToken++;
  FX.clear();
  openSongs();
});

// ---------------------------------------------------------------- settings

function syncSettingsUI() {
  $('#set-music').value = settings.musicVol;
  $('#set-sfx').value = settings.sfxVol;
  $('#set-hits').checked = settings.hitSounds;
  $('#set-delay').value = settings.delayMs;
  $('#set-delay-val').textContent = settings.delayMs + ' ms';
  document.querySelectorAll('.speed').forEach((b) => b.classList.toggle('on', b.dataset.speed === settings.speed));
}

$('#btn-settings').addEventListener('click', () => { syncSettingsUI(); openModal('#modal-settings'); });
$('#set-music').addEventListener('input', (e) => { settings.musicVol = +e.target.value; A.applyVolumes(); });
$('#set-sfx').addEventListener('input', (e) => { settings.sfxVol = +e.target.value; A.applyVolumes(); });
$('#set-sfx').addEventListener('change', () => A.sfx.ding());
$('#set-hits').addEventListener('change', (e) => { settings.hitSounds = e.target.checked; });
$('#set-delay').addEventListener('input', (e) => {
  settings.delayMs = +e.target.value;
  $('#set-delay-val').textContent = settings.delayMs + ' ms';
});
document.querySelectorAll('.speed').forEach((b) => b.addEventListener('click', () => {
  settings.speed = b.dataset.speed;
  syncSettingsUI();
}));
$('#btn-settings-done').addEventListener('click', () => {
  saveSettings();
  closeModal('#modal-settings');
});

// expose for the self-test page
window.BeatBlast = { analyze, renderDemo, DEMOS, state, game };
