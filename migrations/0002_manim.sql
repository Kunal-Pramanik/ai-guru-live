-- AI Guru Live: Manim engine (videos rendered from AI-written Manim code)
ALTER TABLE videos ADD COLUMN engine TEXT NOT NULL DEFAULT 'scene';  -- scene = JSON scene plan drawn in the browser, manim = rendered MP4
ALTER TABLE videos ADD COLUMN code TEXT;       -- the Manim Python file the AI wrote (manim engine)
ALTER TABLE videos ADD COLUMN job TEXT;        -- JSON: render progress {stage, detail, attempt, at, error}
ALTER TABLE videos ADD COLUMN video_key TEXT;  -- key of the MP4 in storage
ALTER TABLE videos ADD COLUMN vtt TEXT;        -- subtitles (WebVTT)
