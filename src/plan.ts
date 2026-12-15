/* The scene plan: JSON schema for Gemini, the prompt, and the safety + rule checks.
   The AI never writes HTML or JavaScript. It writes this small JSON "scene language";
   the browser draws it with a fixed set of shapes. Anything outside the language is dropped. */

import { ACTIONS, BGS, KINDS, LANG_NAME, type El, type Lang, type Plan, type Scene, type Step } from "./types";

export const W = 960;
export const H = 540;

/* ---------------- 1. OCR ---------------- */

export const OCR_SCHEMA = {
  type: "object",
  properties: {
    is_passage: { type: "boolean", description: "true if the photo shows readable printed study text" },
    title: { type: "string", description: "short heading for the passage, in English" },
    subject: { type: "string", description: "e.g. Science, Mathematics, History, Geography, Civics, Hindi, English, EVS" },
    grade: { type: "string", description: "class/grade if it can be told from the page or the content, e.g. 'Class 4'; else 'unknown'" },
    text: { type: "string", description: "the passage text exactly as printed, main body only" },
  },
  required: ["is_passage", "title", "subject", "text"],
};

export const OCR_SYSTEM = `You read photos of school textbook pages of any class (1-12) and any subject (India: NCERT, state boards).
Return the main passage text exactly as printed: keep the original language and wording, join broken lines,
skip page numbers, headers, footers, figure numbers and activity boxes unless they are the main text.
If there are several paragraphs, keep the ones that belong together as one topic (max ~250 words).
If the photo is not a study text, set is_passage=false and leave text empty.`;

/* ---------------- 2. Scene plan ---------------- */

const num = { type: "number" };
const s = { type: "string" };
// Kept deliberately small: Gemini rejects schemas with too many optional fields / limits.
// All limits (scene count, sizes, colours, ids) are enforced afterwards by sanitize().
export const PLAN_SCHEMA = {
  type: "object",
  properties: {
    title: s,
    scenes: {
      type: "array",
      items: {
        type: "object",
        properties: {
          caption: s,
          narration: s,
          bg: s,
          elements: {
            type: "array",
            items: {
              type: "object",
              properties: {
                id: s, kind: s, x: num, y: num, r: num, w: num, h: num, x2: num, y2: num,
                points: { type: "array", items: num },
                fill: s, stroke: s, opacity: num, text: s, size: num, parts: num, filled: num,
                hidden: { type: "boolean" },
              },
              required: ["id", "kind", "x", "y"],
            },
          },
          steps: {
            type: "array",
            items: {
              type: "object",
              properties: { at: num, dur: num, target: s, action: s, x: num, y: num, cx: num, cy: num, angle: num },
              required: ["at", "dur", "target", "action"],
            },
          },
        },
        required: ["caption", "narration", "bg", "elements", "steps"],
      },
    },
  },
  required: ["title", "scenes"],
};

export function planSystem(lang: Lang): string {
  const L = LANG_NAME[lang];
  return `You are an animator and a kind teacher. You turn ONE textbook passage – any class, any subject – into a short
animated explainer for a school student in India (match the student's class: simpler for small classes).
You do not write code. You write a JSON scene plan in a small scene language.

CANVAS: ${W} x ${H}. Origin top-left, x to the right, y down. Keep everything inside 20..${W - 20} and 20..${H - 40}
(the bottom 40 px is for subtitles). Use big, simple shapes.

ELEMENT KINDS (x,y is always the centre unless said):
- sun, earth, moon: ready-made drawings. r = radius.
- emoji: one or two emoji as a picture (size 30-120). Your main tool for real-world things:
  people 👧👨‍🌾👩‍🏫🤴, animals 🐄🐟🐦, plants 🌱🌳🌾🌸, nature ☁️🌧️💧🔥⛰️🌊, things 🏠🏰🚜⚖️🧲💡🔋🪙📜, body 🫁❤️🦷👀.
- circle (r), ellipse (w,h = full width/height), rect (w,h; x,y = centre) – also for bars of a bar chart, boxes, land.
- line, arrow: from (x,y) to (x2,y2). Arrows for flow, cause → effect, movement, forces, time.
- polygon: points = [x1,y1,x2,y2,...] absolute. For shapes in geometry, shadows, beams, rivers, maps, mountains.
- pie: a circle cut into equal slices for fractions/shares. r, parts (2-12), filled (coloured slices), fill.
- text: plain words or numbers (size 16-48), e.g. equations "3/4 + 1/4 = 1", years "1857".
- label: words in a white pill (size 14-26) to name a part.
Colours: hex only. fill for inside, stroke for lines. opacity 0..1.

STEPS (animation, seconds from scene start; keep each scene 8-14 s in total):
- fade_in / fade_out (set hidden:true on the element to start invisible), grow (pop in from size 0),
- move_to (x,y), orbit (cx,cy = centre, angle = degrees to travel), rotate (angle), pulse (attention),
- draw (line/arrow/polygon drawn progressively), highlight (glow ring).

HOW TO SHOW DIFFERENT SUBJECTS (ideas, not rules):
- Science: the process step by step (things move, change, flow), cause → effect with arrows, label the parts.
- Maths: show the idea with objects first (🍎 counted, pie slices, bars, shapes), then the numbers/equation as text.
- History / Civics: a left-to-right timeline (line + year labels), people as emoji, one event per scene.
- Geography: simple map-like shapes (polygon land, blue polygon/line rivers, ⛰️), arrows for wind/water/trade.
- Languages / stories: characters as emoji acting out the story, key words as labels.

BE CORRECT. Facts, numbers, dates, order, positions and directions must match the passage and the real world
(e.g. light travels in straight lines away from its source, water flows downhill, 3/4 shows 3 of 4 equal parts,
events in time order). Never invent facts the passage does not support. If unsure, show less, not something wrong.

STORY: 3-6 scenes. Scene 1 sets up an everyday picture the child knows, the middle scenes show the idea step by step,
the last scene sums up in one line. One idea per scene.

LANGUAGE: captions, labels and narration in ${L}${lang === "en" ? "" : ` (${L} script)`}, whatever the passage's own
language is. Use simple everyday words a village child speaks at home. Use the textbook's key term once, explained
in simple words. Narration: 2-3 short sentences per scene, friendly, like a teacher talking ("देखो…", "Look…").`;
}

export function planUser(passage: { title: string; subject: string; text: string; grade?: string }): string {
  return `Class: ${passage.grade || "unknown"}\nSubject: ${passage.subject}\nTopic: ${passage.title}\n\nPASSAGE:\n"""\n${passage.text}\n"""\n\nMake the scene plan.`;
}

/* ---------------- 3. Sanitize + automatic rule checks ---------------- */

const HEX = /^#([0-9a-f]{3}|[0-9a-f]{6})$/i;
const clamp = (v: unknown, lo: number, hi: number, d: number) => {
  const n = typeof v === "number" && Number.isFinite(v) ? v : d;
  return Math.min(hi, Math.max(lo, n));
};
const str = (v: unknown, max: number) => (typeof v === "string" ? v.replace(/[<>]/g, "").slice(0, max) : "");
const col = (v: unknown) => (typeof v === "string" && HEX.test(v) ? v : undefined);

export interface CheckReport {
  ok: boolean;
  errors: string[];
  warnings: string[];
  ai?: { verdict: string; issues: string[]; model?: string };
}

/** Make the AI's plan safe and well-formed. Everything not in the scene language is removed. */
export function sanitize(raw: any): { plan: Plan; report: CheckReport } {
  const errors: string[] = [];
  const warnings: string[] = [];
  const scenesIn: any[] = Array.isArray(raw?.scenes) ? raw.scenes.slice(0, 6) : [];
  if (scenesIn.length < 2) errors.push("Too few scenes");

  const scenes: Scene[] = scenesIn.map((s, si) => {
    const tag = `Scene ${si + 1}`;
    const ids = new Set<string>();
    const elements: El[] = (Array.isArray(s?.elements) ? s.elements.slice(0, 20) : [])
      .filter((e: any) => KINDS.includes(e?.kind))
      .map((e: any, i: number) => {
        let id = str(e.id, 24) || `e${i}`;
        while (ids.has(id)) id += "_";
        ids.add(id);
        const x = clamp(e.x, -50, W + 50, W / 2);
        const y = clamp(e.y, -50, H + 50, H / 2);
        if (x < 0 || x > W || y < 0 || y > H) warnings.push(`${tag}: "${id}" starts off-screen`);
        const el: El = { id, kind: e.kind, x, y };
        if (e.r !== undefined) el.r = clamp(e.r, 2, 300, 40);
        if (e.w !== undefined) el.w = clamp(e.w, 2, W * 1.2, 100);
        if (e.h !== undefined) el.h = clamp(e.h, 2, H * 1.2, 60);
        if (e.x2 !== undefined) el.x2 = clamp(e.x2, -50, W + 50, x + 100);
        if (e.y2 !== undefined) el.y2 = clamp(e.y2, -50, H + 50, y);
        if (Array.isArray(e.points))
          el.points = e.points.slice(0, 40).map((p: unknown, k: number) => clamp(p, -50, (k % 2 ? H : W) + 50, 0));
        if (col(e.fill)) el.fill = col(e.fill);
        if (col(e.stroke)) el.stroke = col(e.stroke);
        if (e.opacity !== undefined) el.opacity = clamp(e.opacity, 0, 1, 1);
        if (e.text !== undefined) el.text = str(e.text, e.kind === "emoji" ? 16 : 60);
        if (e.size !== undefined) el.size = clamp(e.size, 10, 140, 24);
        if (e.parts !== undefined) el.parts = Math.round(clamp(e.parts, 1, 12, 4));
        if (e.filled !== undefined) el.filled = Math.round(clamp(e.filled, 0, 12, 1));
        if (e.hidden) el.hidden = true;
        if ((el.kind === "line" || el.kind === "arrow") && (el.x2 === undefined || el.y2 === undefined))
          warnings.push(`${tag}: line "${id}" has no end point`);
        if (el.kind === "polygon" && (!el.points || el.points.length < 6)) {
          warnings.push(`${tag}: polygon "${id}" has too few points – removed`);
          return null;
        }
        if ((el.kind === "text" || el.kind === "label") && !el.text) return null;
        return el;
      })
      .filter(Boolean) as El[];

    const known = new Set(elements.map((e) => e.id));
    const steps: Step[] = (Array.isArray(s?.steps) ? s.steps.slice(0, 24) : [])
      .filter((t: any) => {
        if (!ACTIONS.includes(t?.action)) return false;
        if (!known.has(t?.target)) {
          warnings.push(`${tag}: step targets unknown element "${str(t?.target, 24)}" – removed`);
          return false;
        }
        return true;
      })
      .map((t: any) => {
        const st: Step = { at: clamp(t.at, 0, 30, 0), dur: clamp(t.dur, 0.1, 20, 1), target: t.target, action: t.action };
        for (const k of ["x", "y", "cx", "cy"] as const) if (t[k] !== undefined) st[k] = clamp(t[k], -50, (k.includes("x") ? W : H) + 50, 0);
        if (t.angle !== undefined) st.angle = clamp(t.angle, -1080, 1080, 90);
        if (st.action === "move_to" && (st.x === undefined || st.y === undefined)) warnings.push(`${tag}: move_to without x,y`);
        return st;
      });

    // hidden elements that never appear
    for (const e of elements)
      if (e.hidden && !steps.some((t) => t.target === e.id && ["fade_in", "grow"].includes(t.action)))
        warnings.push(`${tag}: "${e.id}" is hidden and never shown`);

    const narration = str(s?.narration, 600);
    if (!narration) errors.push(`${tag}: no narration`);
    if (!elements.length) errors.push(`${tag}: nothing to draw`);
    const end = Math.max(0, ...steps.map((t) => t.at + t.dur));
    if (end > 20) warnings.push(`${tag}: animation runs ${end.toFixed(0)} s (long)`);

    return {
      caption: str(s?.caption, 60),
      narration,
      bg: BGS.includes(s?.bg) ? s.bg : "plain",
      elements,
      steps,
    };
  });

  return {
    plan: { title: str(raw?.title, 80) || "Explainer", scenes },
    report: { ok: errors.length === 0, errors, warnings },
  };
}

/* ---------------- 4. AI second opinion (runs in the background) ---------------- */

export const REVIEW_SCHEMA = {
  type: "object",
  properties: {
    verdict: { type: "string", enum: ["looks_correct", "minor_issues", "wrong"] },
    issues: { type: "array", items: { type: "string" } },
  },
  required: ["verdict", "issues"],
};

export const REVIEW_SYSTEM = `You check animated explainers (any subject) for school children before a teacher approves them.
You get the textbook passage and the scene plan (shapes with x,y positions on a 960x540 canvas, and the narration).
Check: (1) is any narration factually wrong or not supported by the passage, (2) is anything shown wrong: positions, order, directions, numbers, dates,
fractions, labels on the wrong part (e.g. wrong body in the middle of an eclipse, 2 of 3 slices shown for 3/4, wrong year),
(3) is the language too hard for a 12-year-old. Be strict about facts, relaxed about style.
List each concrete issue in one short English sentence with the scene number. Empty list if none.`;

/** Short text version of the plan for the reviewer model (cheaper than images). */
export function describePlan(plan: Plan): string {
  return plan.scenes
    .map((s, i) => {
      const els = s.elements
        .map((e) => `${e.id}:${e.kind}@(${Math.round(e.x)},${Math.round(e.y)})${e.r ? ` r${e.r}` : ""}${e.text ? ` "${e.text}"` : ""}`)
        .join("; ");
      const st = s.steps.map((t) => `${t.at}s ${t.action} ${t.target}${t.x !== undefined ? `→(${t.x},${t.y})` : ""}`).join("; ");
      return `Scene ${i + 1} "${s.caption}"\n  shapes: ${els}\n  motion: ${st}\n  narration: ${s.narration}`;
    })
    .join("\n");
}
