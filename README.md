# AI Guru Live

Photo of any textbook passage (any class, any subject) → animated explainer, generated on the fly, saved under a passage ID, and checked once by a teacher.

```
photo ──► /api/read ──► OCR (Gemini) ──► embedding ──► passage ID (match or new)
                                                          │
                       video for this ID + language? ─────┤
                        yes ► play from library (no generation tokens)
                        no  ► /api/plan ► AI writes a JSON scene plan
                                        ► safety + rule checks ► saved as "pending"
                                        ► AI second opinion (background)
                              /api/voice ► narration per scene ► R2
                                                          │
browser draws the plan as SVG animation + voice + subtitles
teacher opens /review.html ► approve / reject  (rejected = a new version is made next time)
```

**Why a scene plan and not raw code:** the AI never writes HTML or JavaScript. It writes a small JSON "scene language"
(sun, earth, moon, emoji, circle, rect, arrow, polygon, pie, text, label … + fade_in, move_to, orbit, draw, pulse …).
`src/plan.ts` strips everything outside that language and `public/renderer.js` draws it with a fixed set of shapes,
so generated content can never run code in a student's browser.

## Cloudflare pieces

| Piece | Used for |
|---|---|
| Workers + static assets | API (`src/`) and pages (`public/`) |
| D1 | passages (ID, text, embedding) and videos (plan, status, checks, stats) |
| Vectorize | matching a new photo to an existing passage ID |
| R2 | narration audio |

Everything fits the free plan for a demo.

## Deploy (about 10 minutes)

```bash
npm install
npx wrangler login

npx wrangler d1 create ai-guru-live                 # copy the database_id into wrangler.jsonc
npx wrangler r2 bucket create ai-guru-live-audio
npx wrangler vectorize create ai-guru-passages --dimensions=768 --metric=cosine
npm run db:remote                                    # creates the tables

npx wrangler secret put GEMINI_API_KEY              # paste your key when asked (never in code or git)
npx wrangler secret put REVIEW_TOKEN                # any long random text; teachers type it on /review.html

npm run deploy                                       # prints https://ai-guru-live.<you>.workers.dev
```

Open `/?dev=1` to see the "How this video was made" panel (timings, tokens, passage ID and the generated scene plan).

## Run locally without a Gemini key

```bash
cp .dev.vars.example .dev.vars      # MOCK="1": no AI calls, a fixed eclipse passage and hand-made plan
npm run db:local
npm run dev                          # http://localhost:8787/?dev=1
```

Mock mode is only for testing the pipeline: it returns two fixed sample passages (a science one and, if the photo's file
name contains "fraction", a maths one) with hand-made plans. With a real key (MOCK="0") Gemini reads whatever passage is
photographed, of any class and subject, and writes a new plan for it. A second photo of the same page shows the cache hit. Vectorize does not run locally; matching falls back to the D1 scan.

## Settings (`wrangler.jsonc` → vars)

| Var | Default | Meaning |
|---|---|---|
| `MATCH_THRESHOLD` | 0.92 | cosine similarity needed to treat a photo as an already-known passage |
| `GEMINI_MODEL` / `GEMINI_LITE_MODEL` | chain in `src/gemini.ts` | scene plan model / OCR + review model |
| `TTS_MODEL`, `TTS_VOICE` | Gemini TTS, `Kore` | narration voice; if TTS fails the device voice is used |
| `EMBED_MODEL` | `gemini-embedding-001` | passage matching |

## Status of a video

`pending` (new, shown with a "being checked" badge) → `verified` (teacher approved) · `flagged` (a student or teacher
pressed "Something wrong?") · `rejected` (hidden; the next photo of that passage generates version 2).

## Notes

- Passage matching uses Vectorize first, then scans the latest 300 passages in D1, because a new vector takes a few
  seconds to become searchable in Vectorize.
- Narration and OCR are separate steps in `src/gemini.ts`, so another provider (for example Bodhan AI's Indic OCR or
  TTS models) can be swapped in there.
- Nothing here has been measured with real students yet; the timings and token counts shown in the dev panel are the
  real numbers of each run.
