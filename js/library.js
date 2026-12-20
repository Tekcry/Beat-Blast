// Song storage.
// - "My Songs": audio files added on this device, kept in the browser (IndexedDB). Never uploaded.
// - "Song Library": files listed in music/songs.json in this repo.
// - Charts (the notes made from a song) are cached so a song is only analysed once.
// - High scores live in localStorage.
import { loadJSON, saveJSON } from './settings.js';

const DB_NAME = 'beatblast';
let dbPromise = null;

function db() {
  if (!dbPromise) {
    dbPromise = new Promise((resolve, reject) => {
      const r = indexedDB.open(DB_NAME, 1);
      r.onupgradeneeded = () => {
        const d = r.result;
        if (!d.objectStoreNames.contains('songs')) d.createObjectStore('songs', { keyPath: 'id' });
        if (!d.objectStoreNames.contains('charts')) d.createObjectStore('charts', { keyPath: 'key' });
      };
      r.onsuccess = () => resolve(r.result);
      r.onerror = () => reject(r.error);
    });
  }
  return dbPromise;
}

async function run(store, mode, fn) {
  const d = await db();
  return new Promise((resolve, reject) => {
    const tx = d.transaction(store, mode);
    const req = fn(tx.objectStore(store));
    tx.oncomplete = () => resolve(req && req.result);
    tx.onerror = () => reject(tx.error);
    tx.onabort = () => reject(tx.error);
  });
}

const EMOJIS = ['🎸', '🎤', '🎹', '🥁', '🎺', '🎷', '🎻', '🪇', '💃', '🕺', '🌈', '⚡', '🦄', '🐉', '🍭', '🎈'];

function titleFromFile(name) {
  let base = name.replace(/\.[a-z0-9]{2,5}$/i, '').replace(/[_]+/g, ' ').replace(/\s+/g, ' ').trim();
  base = base.replace(/^\d{1,3}[\s.-]+(?=\D)/, ''); // drop track numbers like "01 - "
  if (base === base.toLowerCase()) base = base.replace(/\b\w/g, (c) => c.toUpperCase());
  const m = base.match(/^(.+?)\s+-\s+(.+)$/);
  if (m) return { artist: m[1].trim(), title: m[2].trim() };
  return { artist: '', title: base || 'My Song' };
}

export async function listMySongs() {
  try {
    const all = await run('songs', 'readonly', (s) => s.getAll());
    return (all || [])
      .sort((a, b) => a.added - b.added)
      .map(({ id, title, artist, emoji }) => ({ id, title, artist, emoji, kind: 'mine' }));
  } catch {
    return [];
  }
}

export async function addSongFile(file) {
  const id = 'mine:' + Date.now().toString(36) + Math.random().toString(36).slice(2, 7);
  const { title, artist } = titleFromFile(file.name);
  const emoji = EMOJIS[Math.floor(Math.random() * EMOJIS.length)];
  const blob = file.slice(0, file.size, file.type);
  await run('songs', 'readwrite', (s) => s.put({ id, title, artist, emoji, blob, added: Date.now() }));
  if (navigator.storage && navigator.storage.persist) navigator.storage.persist().catch(() => {});
  return { id, title, artist, emoji, kind: 'mine' };
}

export async function getSongBlob(id) {
  const rec = await run('songs', 'readonly', (s) => s.get(id));
  if (!rec) throw new Error('Song not found');
  return rec.blob;
}

export async function deleteSong(id) {
  await run('songs', 'readwrite', (s) => s.delete(id));
  await run('charts', 'readwrite', (s) => s.delete(id)).catch(() => {});
}

export async function getChart(key) {
  try {
    const rec = await run('charts', 'readonly', (s) => s.get(key));
    return rec ? rec.data : null;
  } catch {
    return null;
  }
}

export async function saveChart(key, data) {
  try { await run('charts', 'readwrite', (s) => s.put({ key, data })); } catch { /* cache is optional */ }
}

export async function listLibrary() {
  try {
    const res = await fetch('music/songs.json', { cache: 'no-cache' });
    if (!res.ok) return [];
    const list = await res.json();
    if (!Array.isArray(list)) return [];
    return list
      .filter((s) => s && s.file)
      .map((s, i) => ({
        id: 'lib:' + s.file,
        kind: 'library',
        url: 'music/' + encodeURI(s.file),
        title: s.title || titleFromFile(s.file).title,
        artist: s.artist || titleFromFile(s.file).artist,
        emoji: s.emoji || EMOJIS[i % EMOJIS.length],
      }));
  } catch {
    return [];
  }
}

// ---------------------------------------------------------------- scores

const SCORE_KEY = 'bb_scores_v1';

export function getBest(songId, diff) {
  const all = loadJSON(SCORE_KEY, {});
  return (all[songId] && all[songId][diff]) || null;
}

export function bestStars(songId) {
  const all = loadJSON(SCORE_KEY, {});
  const s = all[songId] || {};
  return Math.max(0, ...Object.values(s).map((r) => r.stars || 0));
}

// Returns true when this is a new record for the song + difficulty.
export function saveScore(songId, diff, rec) {
  const all = loadJSON(SCORE_KEY, {});
  all[songId] = all[songId] || {};
  const prev = all[songId][diff];
  const isRecord = !prev || rec.score > prev.score;
  if (isRecord) {
    all[songId][diff] = { ...rec, stars: Math.max(rec.stars, prev ? prev.stars : 0) };
  } else if (rec.stars > prev.stars) {
    prev.stars = rec.stars;
  }
  saveJSON(SCORE_KEY, all);
  return isRecord;
}
