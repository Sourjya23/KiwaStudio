# HOW KIWASTUDIO OPERATES

**Simple Guide:** Everything KiwaStudio does, step by step, in plain English.

---

## 1. WHAT KIWASTUDIO DOES

KiwaStudio turns long streams and podcasts (1 to 7+ hours) into short, ready-to-post vertical Reels with matching English captions, sharp 4K covers, and 1-click social posting — running directly on your own computer with zero paid AI API bills.

---

## 2. HOW IT OPERATES: STEP BY STEP

### Step 1: Add Video (`Live Stream`)
- Paste a YouTube, Twitch, or Kick link, or pick a local video file.
- For multiple videos from one channel, open **Browse Channel VODs** and add them to the overnight queue.
- Choose caption mode: **Audio Whisper (Exact)** (default) or **YT Captions + Audio Sync**.

### Step 2: Hunt Best Moments (`Multi-Signal Scan`)
Before cutting any clip, KiwaStudio scans the **entire** video timeline using four independent clues:
1. **Chat Spikes:** Detects fast chat bursts and reaction words (laugh, clutch, hype) with `-10s` lag adjustment.
2. **Voice & Sound Energy:** Finds sudden loud reactions and excitement peaks against a 10-minute baseline.
3. **Viewer Replays & Clips:** Reads YouTube Most Replayed heatmaps, chapters, and Twitch top viewer clips.
4. **Spoken Words:** Reads subtitles or runs local speech-to-text, snapping start/end times to whole sentences.

### Step 3: Cut & Sync (`Audio-Locked Clips`)
- Cuts the chosen moment into a standalone MP4 in `public/clips/`.
- Runs local Whisper directly on the cut MP4 audio so English words match the exact millisecond someone speaks.
- Automatically creates a dedicated 4K English cover image (`_cover.jpg`) from the sharpest non-black frame.

### Step 4: Fast Triage (`Review Clips`)
- Clips are sorted by score and grouped by length (`<30s`, `30-60s`, `60-120s`).
- Triage with keyboard shortcuts: `J/K` (Next/Prev), `Space` (Play), `A` (Keep), `B` (Skip), `E` (Edit), `X` (Trash with **Undo Trash** recovery).
- Click **Generate 4K Covers** to build separate English thumbnails for all clips in one batch.

### Step 5: Edit & Polish (`Clip Studio`)
- **Check Words Match Voice:** Green speech bars sit above caption blocks. Click anywhere to listen, click **Re-Transcribe Audio**, **Pull YT Captions**, **Auto-Align**, or nudge `+/-0.1s` / `+/-0.5s`.
- **Smart Frame:** Supports `2 People Split`, `Focus Speaker`, `Facecam Split`, `Full Video`, Safe Zones, and Opening Hook stitching (`Cold-Open`).
- **1-Click Auto-Polish & SFX:** Trims pauses (`>= 0.36s`), adds subtle beat zoom, bleeps profanity, mixes sound effects, and balances volume (`-14 LUFS`).
- **4K Cover Maker:** Choose `9:16 4K` (`2160x3840`) or `16:9 4K` (`3840x2160`) with face-aware framing so heads are never sliced off.

### Step 6: 1-Click Publish & Export
- **Instagram Reels:** Connect your Business/Creator account once. KiwaStudio writes an English hook caption, call-to-action, credit, and reach hashtags, then verifies or publishes your edited Reel + 4K cover in 1 click.
- **Local Export:** Save Max Quality Burned MP4, Raw Original MP4, `.SRT` subtitles, `Delivery Kit (.zip)`, `Chat Overlay (Alpha)` matte, or Editor Timeline (`FCPXML`).

---

## 3. HOW KIWASTUDIO LEARNS (`R&D Lab`)
- Every **Keep** or **Trash** teaches the local ranking model which hooks and signals you prefer.
- Saving a **Streamer Profile** remembers your preferred layout, captions, and filters for that creator's future videos.
