---
name: kiwa-caption-and-hook
description: KiwaStudio's permanent editing skill for viral clip selection, standalone hook extraction, audio-locked burned captions, split-seam placement, and English reach copy + hashtags.
---

# KiwaStudio Caption, Hook & Clipping Skill

Use this skill whenever KiwaStudio selects highlight moments, generates burned-in captions, renders cold-open hooks, or writes social post copy and hashtags for vertical Reels/Shorts.

## 1. Clip Selection & Standalone Hook Rules (`momentFusion.ts`)

1. **STANDS ALONE Context Guard (No Dangling Pronouns)**:
   - Never open a clip on an unresolved referent (`he`, `she`, `it`, `they`, `them`, `that`, `this`, `those`, `these`, `which`, `so`, `but`, `and then`, `because`).
   - If the first spoken segment begins with a dangling pronoun, pull `startSec` back to the nearest prior establishing segment (within 12s, staying inside `maxDur + 6s` soft budget). If no prior context exists, apply a score penalty and flag `Needs Context Check`.
2. **Word-Boundary Snapping**:
   - Snap `startSec` to the nearest word start with up to `0.35s` pre-roll lead, and `endSec` to the nearest word end with up to `0.45s` tail so words are never clipped mid-syllable.
3. **Concrete Hook Extraction (`hookSentence` & `whyViral`)**:
   - Prefer an opening-5s or peak-segment line containing curiosity gaps, questions (`?`), numbers/stats, or contrarian pivots (`never`, `always`, `secret`, `truth`, `mistake`).
   - Populate `hookSentence` (<= 110 chars) and `whyViral` so every 99-score clip explains *why* it hooks viewers and feeds downstream cover/caption generators.

## 2. Burned Caption & Cold-Open Sync Rules (`opusEngine.ts`, `opusReframe.ts`)

1. **Full-Clip Caption Coverage**:
   - Never silently truncate captions at 26 cues. Support full-clip cue rendering (up to 180 cues) with per-word karaoke pop highlight up to 220 overlay specs and clean cue-level fallback beyond that.
2. **Cold-Open Hook Caption Sync**:
   - When `coldOpenHook` prepends a `[0..hookDur]` teaser from `hookStartSec`, you MUST:
     1. Rebase the hook segment's own cues (`buildColdOpenHookCues`) into `[0..hookDur]` so the opening teaser is captioned.
     2. Shift all body cues by `+hookDur` (`shiftWordCuesForColdOpen`).
3. **Split-Seam & Safe-Zone Placement**:
   - On `9:16-split`, `dual-speakers`, or `quad-panel` layouts, default `yPct` to `50` (centered on the horizontal split seam) so captions never cover the bottom speaker's face.
   - On single-speaker `9:16`, keep captions in the lower-third safe zone (`yPct ~ 74`), above the bottom platform UI bar (~340px on 1080x1920) and below the top status/hook-card zone.
4. **Profanity Masking & Audio Mastering**:
   - Apply `censorSpans` word masking before rendering caption PNGs.
   - Master audio with `loudnorm=I=-14:TP=-2.0:LRA=11` (2 dBTP ceiling prevents AAC inter-sample clipping) and scrub container metadata (`-map_metadata -1 -map_chapters -1`, `-movflags +faststart`).

## 3. English Post Copy & Hashtag Rules (`instagramPublisher.ts`)

1. **English-Only Output**:
   - All hook headlines, spoken quotes, CTAs, cover cards, and hashtags must be clean ASCII/English.
2. **Hook + Spoken Insight + Topic-Tailored CTA**:
   - Line 1: Concrete `hookLine` preserving acronyms (`AI`, `CEO`, etc.) + subtle energy emoji.
   - Line 2: Best spoken quote/insight from the clip (prioritizing questions, numbers, or contrarian statements, <= 140 chars).
   - Line 3: Topic-matched engagement CTA (e.g., finance/startup debate, AI/tech hot take, gaming 1–10 rating, or mindset takeaway) — never a single generic boilerplate line for every topic.
3. **Balanced Reach Hashtags (8–12 tags)**:
   - Combine up to 7 niche topic tags + optional creator `@handle` tag + broad Reels discovery tags (`#reels`, `#reelsinstagram`, `#viralclips`, `#trendingreels`, `#explorepage`), capped at 12 total.
