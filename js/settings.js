// Player settings, saved on this device.
const KEY = 'bb_settings_v1';

const DEFAULTS = {
  musicVol: 0.9,
  sfxVol: 0.8,
  hitSounds: true,   // little chime on each hit
  speed: 'normal',   // note speed: slow | normal | fast
  delayMs: 0,        // extra sound delay (Bluetooth speakers/headphones)
  noFail: true,      // missing notes never ends the song
};

export const settings = { ...DEFAULTS };

try {
  Object.assign(settings, JSON.parse(localStorage.getItem(KEY) || '{}'));
} catch { /* ignore broken settings */ }

export function saveSettings() {
  try { localStorage.setItem(KEY, JSON.stringify(settings)); } catch { /* private mode */ }
}

export function loadJSON(key, fallback) {
  try {
    const v = JSON.parse(localStorage.getItem(key));
    return v ?? fallback;
  } catch { return fallback; }
}

export function saveJSON(key, value) {
  try { localStorage.setItem(key, JSON.stringify(value)); } catch { /* ignore */ }
}
