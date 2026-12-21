# 🎤 Beat Blast! The Rhythm Game Show

A rhythm game for kids that feels like a TV game show. Four bright columns and a glowing synth line near the bottom that wiggles with the music. Pick a song, then tap right on each note. Tap it as it crosses the line for the most points; tapping it before then is **EARLY** (fewer points, but not a miss). Spotlights, applause, streaks, a crowd meter, a bonus round and star ratings.

Made for fun at home. Not for commercial use.

**Play:** https://tekcry.github.io/Beat-Blast/

## How to play

- Pick a song: tap a song card to hear it, tap it again to stop. Tap **▶ PLAY** on that card, then pick 🐢 Easy, 🐰 Medium or 🚀 Hard to start.

- Upright (portrait) only. The 4 columns fill the width of the screen. Turn a phone or tablet sideways and the game pauses and asks to be turned back upright. On a computer it plays in a tall window in the middle of the screen.

- Notes fall down the lanes. Tap the matching circle when a note reaches it.
- **Tablet / phone:** tap the lanes. **Keyboard:** `D F J K` or the arrow keys.
- Ratings: **PERFECT**, **GREAT**, **GOOD**, **MISS**.
- Notes come in two kinds:
  - **Tap notes**: tap right on the note, best as it crosses the line.
  - **Hold notes** (a note with a tail): tap it and it stops under your finger. Keep holding until the tail has run in for bonus points. Letting go is fine: it stays there (dimmed) and you can press it again to carry on. It never breaks your streak.
- **No-fail mode** (on by default, in ⚙️ settings): missing notes never ends the song. Turn it off to play with 3 lives ❤️❤️❤️: each miss loses one, 10 hits in a row win one back, and losing all 3 stops the song.
- Every 10 in a row raises the points multiplier (up to x4).
- Fill the 👏 **CROWD** meter to start a **BONUS ROUND** with double points for 10 seconds.
- Streak milestones at 10, 25, 50, 75 and 100 set off cheers, airhorns and confetti. There is no voiceover.
- End of song: drumroll, 1 to 5 stars, final score, and a **NEW RECORD** banner for a personal best.
- Difficulty: 🐢 Easy (slow, fewer notes), 🐰 Medium, 🚀 Hard (fast, more notes). Medium and Hard fall faster, have lots more notes and double notes, and keep going through the quiet bits. On Hard, other notes keep coming while you hold, always on the other hand's side. Notes are laid out for two hands: left hand on columns 1-2, right hand on 3-4, and double notes are always one for each hand.
- Press `Esc` or ⏸ to pause.

## Adding music

The game listens to each song, finds the beat and makes the notes by itself. MP3, M4A, AAC, WAV, OGG, FLAC and OPUS all work.

1. On GitHub, open the `music` folder, then **Add file → Upload files**.
2. Drag in the music files and click **Commit changes**.
3. Wait about a minute for the site to update, then open the song screen. The songs appear automatically.

Name files like `Artist - Song Title.mp3` and the game shows the artist and title. To set a different title, artist or emoji, add the file to `music/songs.json` (optional):
```json
[
  { "file": "my-song.mp3", "title": "My Song", "artist": "The Band", "emoji": "🎸" }
]
```
To remove a song, delete its file from the `music` folder. GitHub's website takes files up to 25 MB each.

⚠️ This repo is public, so anything in `music/` can be downloaded by anyone. Only put music here that you are allowed to share.

## Settings (⚙️)
Music and effects volume, hit sounds, note speed, and **Sound delay**. If taps feel late with Bluetooth speakers or headphones, raise Sound delay (try 150-250 ms).

## Install on an iPad or phone
Open the game link in Safari or Chrome, then **Share → Add to Home Screen**. It opens full screen like an app.

## Running locally
It uses JavaScript modules, so open it through a small web server rather than double-clicking `index.html`:
```
python3 -m http.server 8000
```
Then visit http://localhost:8000.

## How it works
Plain HTML, CSS and JavaScript. No build step, no libraries.

| File | What it does |
|---|---|
| `js/analyzer.js` | Finds the tempo and beats (spectral flux + dynamic-programming beat tracking) and writes the note charts |
| `js/game.js` | Falling notes, timing, scoring, streaks, crowd meter, bonus round |
| `js/audio.js` | Music playback, synthesized game-show sounds (fanfare, applause, cheers, drumroll, airhorn) |
| `js/library.js` | Saved songs (IndexedDB), the repo song list, cached charts, high scores |
| `js/fx.js` | Confetti, stage lights, marquee bulbs |
| `js/main.js` | Screens and game-show flow |
