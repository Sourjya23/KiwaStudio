# Context Preservation & Story Completeness

Grounded in `mutonby/openshorts` (`DETAIL_PROMPT_TEMPLATE`), `Anil-matcha/AI-Youtube-Shorts-Generator` (`highlights.py`), and `zhouxiaoka/autoclip` (`quality.py`).

## 1. The `STANDS ALONE` Rule
A clip fails if a cold viewer asks *"Wait, who is 'he'?"* or *"What question were they answering?"* in the first 3 seconds:
- **Never open on a pronoun** (`"he"`, `"she"`, `"it"`, `"they"`, `"that"`) without the referent established inside the clip.
- **Include the setup question:** In podcasts/interviews, pull `startSec` back 3–8 seconds to capture the host's prompt before the guest's answer.
- **Never truncate the payoff:** Extend `endSec` past the punchline, laughter decay, or final takeaway sentence.

## 2. Long-VOD Boundary Preservation
- **Overlap Chunking (`highlights.py`):** Split >30-min transcripts into 20-min windows with **60s overlap** so viral moments straddling a chunk boundary are scored intact.
- **Overlap Dedupe:** Collapse candidates overlapping `> 50%`, keeping the higher corroborated score (`momentFusion.ts`).
