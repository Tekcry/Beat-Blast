# Song Library

Upload music files to this folder and they appear in the game under **📀 Song Library** on every device. Nothing else to edit.

1. **Add file → Upload files**, drag in the music, then **Commit changes**.
2. Wait about a minute, then open the song screen.

- Works with MP3, M4A, AAC, WAV, OGG, FLAC and OPUS.
- Name files `Artist - Song Title.mp3` to show the artist and title.
- Optional: set a different title, artist or emoji in `songs.json`:
  ```json
  [
    { "file": "my-song.mp3", "title": "My Song", "artist": "The Band", "emoji": "🎸" }
  ]
  ```
- To remove a song, delete its file here.
- GitHub's limit is 25 MB per file when uploading in the browser.

This repo is public: anyone can download files in this folder. Only add music you are allowed to share. For your own music, use **➕ Add songs** in the game instead - those stay on the device.
