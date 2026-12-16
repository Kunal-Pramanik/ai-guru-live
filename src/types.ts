export interface Env {
  ASSETS: Fetcher;
  DB: D1Database;
  AUDIO?: R2Bucket;
  AUDIO_KV?: KVNamespace; // free alternative to R2 (no card needed)
  VEC?: VectorizeIndex;

  GEMINI_API_KEY?: string; // secret
  REVIEW_TOKEN?: string; // secret – needed to approve / reject videos
  GEMINI_MODEL?: string;
  GEMINI_LITE_MODEL?: string;
  TTS_MODEL?: string;
  TTS_VOICE?: string;
  EMBED_MODEL?: string;
  MATCH_THRESHOLD?: string;
  MOCK?: string; // "1" = no Gemini calls (offline testing)
  ENGINE?: string; // "manim" = AI writes Manim code, rendered on the Space; "scene" = JSON plan drawn in the browser
  SPACE_URL?: string; // render service, e.g. https://<user>-ai-guru-render.hf.space
  SPACE_TOKEN?: string; // secret shared with the render service (it signs every progress / result call)
  GITHUB_REPO?: string; // render on GitHub Actions: "owner/repo" of the render repo, e.g. Kunal-Pramanik/ai-guru-render
  GITHUB_TOKEN?: string; // secret: fine-grained token with Contents read+write on that one repo (to start the workflow)
}

export const LANGS = ["hi", "en", "gu", "bn", "mr"] as const;
export type Lang = (typeof LANGS)[number];
export const LANG_NAME: Record<Lang, string> = {
  hi: "Hindi",
  en: "English",
  gu: "Gujarati",
  bn: "Bengali",
  mr: "Marathi",
};

export type Status = "pending" | "verified" | "flagged" | "rejected";

/* ---------- scene plan: what the AI writes, what the browser draws ---------- */

export const KINDS = [
  "sun", "earth", "moon", "circle", "ellipse", "rect", "line", "arrow", "polygon", "text", "label", "emoji", "pie",
] as const;
export const ACTIONS = [
  "fade_in", "fade_out", "move_to", "orbit", "grow", "pulse", "draw", "rotate", "highlight",
] as const;
export const BGS = ["sky", "night", "space", "plain", "soil", "water"] as const;

export interface El {
  id: string;
  kind: (typeof KINDS)[number];
  x: number;
  y: number;
  r?: number;
  w?: number;
  h?: number;
  x2?: number;
  y2?: number;
  points?: number[];
  fill?: string;
  stroke?: string;
  opacity?: number;
  text?: string;
  size?: number;
  parts?: number;
  filled?: number;
  hidden?: boolean;
}
export interface Step {
  at: number;
  dur: number;
  target: string;
  action: (typeof ACTIONS)[number];
  x?: number;
  y?: number;
  cx?: number;
  cy?: number;
  angle?: number;
}
export interface Scene {
  caption: string;
  narration: string;
  bg: (typeof BGS)[number];
  elements: El[];
  steps: Step[];
}
export interface Plan {
  title: string;
  scenes: Scene[];
}