-- One row per textbook passage. The id is the passage's permanent number.
CREATE TABLE IF NOT EXISTS passages (
  id          TEXT PRIMARY KEY,           -- e.g. AG-7K2QX9
  title       TEXT,
  subject     TEXT,
  grade       TEXT,                       -- e.g. Class 4 (from OCR, may be unknown)
  text        TEXT NOT NULL,              -- OCR text of the passage
  embedding   TEXT NOT NULL,              -- JSON array (768 floats), backup for matching
  created_at  INTEGER NOT NULL
);

-- One animated explainer per passage per language.
CREATE TABLE IF NOT EXISTS videos (
  id          TEXT PRIMARY KEY,           -- e.g. V-AG-7K2QX9-hi-3
  passage_id  TEXT NOT NULL REFERENCES passages(id),
  lang        TEXT NOT NULL,
  version     INTEGER NOT NULL DEFAULT 1,
  engine      TEXT NOT NULL DEFAULT 'scene', -- scene = JSON plan drawn in the browser, manim = rendered MP4
  plan        TEXT NOT NULL,              -- JSON scene plan (what the AI generated)
  code        TEXT,                       -- Manim Python file written by the AI (manim engine)
  job         TEXT,                       -- JSON render progress {stage, detail, attempt, at, error}
  video_key   TEXT,                       -- key of the MP4 in storage
  vtt         TEXT,                       -- subtitles (WebVTT)
  audio       TEXT,                       -- JSON array of audio keys per scene (null = browser voice)
  status      TEXT NOT NULL DEFAULT 'pending',   -- pending | verified | flagged | rejected
  checks      TEXT,                       -- JSON: automatic rule checks + AI review
  stats       TEXT,                       -- JSON: time and tokens per step
  note        TEXT,                       -- reviewer / reporter note
  created_at  INTEGER NOT NULL,
  updated_at  INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS videos_lookup ON videos(passage_id, lang, status);
CREATE INDEX IF NOT EXISTS videos_status ON videos(status, updated_at);
