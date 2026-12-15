/* MOCK=1: offline mode for testing without a Gemini key.
   Returns a fixed passage (with small random OCR-like differences), a word-hash embedding
   and a hand-made scene plan. Never used when MOCK is not "1". */

import { normalize } from "./gemini";
import type { Lang, Plan } from "./types";

const SOLAR =
  "When the Moon comes between the Sun and the Earth, all three are in one straight line. The Moon blocks the sunlight and its shadow falls on a part of the Earth. People in that part see the Sun partly or fully covered for a few minutes. This is called a solar eclipse. Never look at the Sun directly during an eclipse, because it can harm the eyes.";
const FRACTION =
  "Riya cut a roti into 4 equal parts and ate 1 part. She ate one-fourth of the roti, written as 1/4. Her brother ate 2 parts, that is 2/4 of the roti. Together they ate 3/4 of the roti, and 1/4 was left.";
const LUNAR =
  "When the Earth comes between the Sun and the Moon, the shadow of the Earth falls on the Moon. The Moon looks dark or reddish for some time. This is called a lunar eclipse. It can happen only on a full moon night.";

export function mockOcr(hint?: string) {
  const lunar = /lunar/i.test(hint || "");
  const frac = /fraction/i.test(hint || "");
  let text = frac ? FRACTION : lunar ? LUNAR : SOLAR;
  // imitate a different photo: drop or change one random word
  const words = text.split(" ");
  const i = Math.floor(Math.random() * words.length);
  if (Math.random() < 0.5) words.splice(i, 1);
  else words[i] = words[i].toLowerCase();
  text = words.join(" ");
  return {
    data: frac
      ? { is_passage: true, title: "Fractions", subject: "Mathematics", grade: "Class 3", text }
      : { is_passage: true, title: lunar ? "Lunar eclipse" : "Solar eclipse", subject: "Science", grade: "Class 7", text },
    usage: { model: "mock", input: 0, output: 0, total: 0 },
  };
}

export function mockEmbed(text: string) {
  const v = new Array(768).fill(0);
  for (const w of text.toLowerCase().match(/[a-zऀ-෿]+/g) || []) {
    let h = 2166136261;
    for (const c of w) h = Math.imul(h ^ c.charCodeAt(0), 16777619);
    v[Math.abs(h) % 768] += 1;
  }
  return { vector: normalize(v), model: "mock" };
}

const T = (lang: Lang, hi: string, en: string) => (lang === "hi" ? hi : en);

export function mockPlan(lang: Lang, title = ""): { data: Plan; usage: any } {
  if (/fraction/i.test(title)) return fractionPlan(lang);
  const Y = 250;
  const plan: Plan = {
    title: T(lang, "सूर्य ग्रहण", "Solar eclipse"),
    scenes: [
      {
        caption: T(lang, "सूरज, धरती और चाँद", "Sun, Earth and Moon"),
        narration: T(
          lang,
          "देखो, यह है सूरज, यह हमारी धरती और यह छोटा सा चाँद। चाँद धरती के चारों ओर घूमता रहता है।",
          "Look, this is the Sun, this is our Earth, and this small one is the Moon. The Moon keeps going around the Earth.",
        ),
        bg: "space",
        elements: [
          { id: "sun", kind: "sun", x: 150, y: Y, r: 95 },
          { id: "earth", kind: "earth", x: 700, y: Y, r: 70 },
          { id: "orbit", kind: "ellipse", x: 700, y: Y, w: 330, h: 330, stroke: "#8fa3c7", opacity: 0.5 },
          { id: "moon", kind: "moon", x: 700, y: Y - 165, r: 22 },
          { id: "l1", kind: "label", x: 150, y: 390, text: T(lang, "सूरज", "Sun"), size: 20, hidden: true },
          { id: "l2", kind: "label", x: 700, y: 352, text: T(lang, "धरती", "Earth"), size: 20, hidden: true },
          { id: "l3", kind: "label", x: 800, y: 70, text: T(lang, "चाँद", "Moon"), size: 20, hidden: true },
        ],
        steps: [
          { at: 0.3, dur: 0.6, target: "l1", action: "fade_in" },
          { at: 0.5, dur: 1.5, target: "sun", action: "pulse" },
          { at: 1.6, dur: 0.6, target: "l2", action: "fade_in" },
          { at: 2.8, dur: 0.6, target: "l3", action: "fade_in" },
          { at: 2.5, dur: 7, target: "moon", action: "orbit", cx: 700, cy: Y, angle: -360 },
        ],
      },
      {
        caption: T(lang, "चाँद बीच में आया", "The Moon comes in between"),
        narration: T(
          lang,
          "घूमते-घूमते कभी चाँद ठीक सूरज और धरती के बीच में आ जाता है। तीनों एक सीधी लाइन में होते हैं।",
          "Sometimes, while going around, the Moon comes exactly between the Sun and the Earth. All three are in one straight line.",
        ),
        bg: "space",
        elements: [
          { id: "sun", kind: "sun", x: 130, y: Y, r: 90 },
          { id: "earth", kind: "earth", x: 810, y: Y, r: 70 },
          { id: "moon", kind: "moon", x: 520, y: 90, r: 22 },
          { id: "line", kind: "line", x: 130, y: Y, x2: 810, y2: Y, stroke: "#ffffff", opacity: 0.6, hidden: true },
          { id: "lbl", kind: "label", x: 480, y: 440, text: T(lang, "सूरज → चाँद → धरती", "Sun → Moon → Earth"), size: 22, hidden: true },
        ],
        steps: [
          { at: 0.5, dur: 3.5, target: "moon", action: "move_to", x: 520, y: Y },
          { at: 4.2, dur: 1.8, target: "line", action: "draw" },
          { at: 4.2, dur: 0.1, target: "line", action: "fade_in" },
          { at: 6, dur: 0.6, target: "lbl", action: "grow" },
          { at: 6.6, dur: 1.5, target: "moon", action: "highlight" },
        ],
      },
      {
        caption: T(lang, "चाँद की परछाई", "The Moon's shadow"),
        narration: T(
          lang,
          "चाँद सूरज की रोशनी को रोक देता है, और उसकी परछाई धरती पर पड़ती है। इसे सूर्य ग्रहण कहते हैं।",
          "The Moon blocks the sunlight, and its shadow falls on the Earth. This is called a solar eclipse.",
        ),
        bg: "space",
        elements: [
          { id: "beam", kind: "polygon", x: 300, y: Y, points: [130, 160, 520, 228, 520, 272, 130, 340], fill: "#ffe27a", opacity: 0.35, hidden: true },
          { id: "sun", kind: "sun", x: 130, y: Y, r: 90 },
          { id: "pen", kind: "polygon", x: 650, y: Y, points: [520, 228, 760, 185, 760, 315, 520, 272], fill: "#3a4566", opacity: 0.55, hidden: true },
          { id: "umb", kind: "polygon", x: 640, y: Y, points: [520, 228, 745, 243, 745, 257, 520, 272], fill: "#05070f", opacity: 0.9, hidden: true },
          { id: "earth", kind: "earth", x: 810, y: Y, r: 70 },
          { id: "spot", kind: "circle", x: 744, y: Y, r: 12, fill: "#000000", opacity: 0.8, hidden: true },
          { id: "moon", kind: "moon", x: 520, y: Y, r: 22 },
          { id: "lbl", kind: "label", x: 640, y: 420, text: T(lang, "सूर्य ग्रहण", "Solar eclipse"), size: 26, hidden: true },
        ],
        steps: [
          { at: 0.3, dur: 0.4, target: "beam", action: "fade_in" },
          { at: 0.3, dur: 1.8, target: "beam", action: "draw" },
          { at: 2.3, dur: 1.2, target: "pen", action: "fade_in" },
          { at: 2.6, dur: 1.2, target: "umb", action: "fade_in" },
          { at: 3.8, dur: 0.6, target: "spot", action: "grow" },
          { at: 4.4, dur: 1.6, target: "spot", action: "pulse" },
          { at: 5.6, dur: 0.7, target: "lbl", action: "grow" },
        ],
      },
      {
        caption: T(lang, "धरती से कैसा दिखता है", "What we see from Earth"),
        narration: T(
          lang,
          "जहाँ परछाई पड़ती है, वहाँ लोगों को सूरज ढका हुआ दिखता है। कुछ मिनट के लिए दिन में भी अंधेरा सा हो जाता है।",
          "Where the shadow falls, people see the Sun covered. For a few minutes it gets dark even in the daytime.",
        ),
        bg: "sky",
        elements: [
          { id: "dark", kind: "rect", x: 480, y: 270, w: 960, h: 540, fill: "#0b1030", opacity: 0.6, hidden: true },
          { id: "sun", kind: "sun", x: 480, y: 210, r: 110 },
          { id: "disc", kind: "circle", x: 760, y: 210, r: 112, fill: "#1b1f2e" },
          { id: "kid", kind: "emoji", x: 160, y: 430, text: "🧒", size: 70 },
          { id: "lbl", kind: "label", x: 480, y: 395, text: T(lang, "सूरज ढक गया!", "The Sun is covered!"), size: 24, hidden: true },
        ],
        steps: [
          { at: 0.5, dur: 5, target: "disc", action: "move_to", x: 480, y: 210 },
          { at: 3.5, dur: 2, target: "dark", action: "fade_in" },
          { at: 5.6, dur: 0.6, target: "lbl", action: "grow" },
          { at: 6.2, dur: 1.5, target: "kid", action: "pulse" },
        ],
      },
      {
        caption: T(lang, "याद रखो", "Remember"),
        narration: T(
          lang,
          "याद रखो, सूर्य ग्रहण में चाँद बीच में होता है। और ग्रहण के समय सूरज को कभी सीधे आँखों से मत देखना।",
          "Remember, in a solar eclipse the Moon is in the middle. And never look at the Sun directly during an eclipse.",
        ),
        bg: "plain",
        elements: [
          { id: "sun", kind: "sun", x: 210, y: 180, r: 55 },
          { id: "moon", kind: "moon", x: 480, y: 180, r: 22 },
          { id: "earth", kind: "earth", x: 720, y: 180, r: 50 },
          { id: "a1", kind: "arrow", x: 285, y: 180, x2: 440, y2: 180, stroke: "#f59e0b", hidden: true },
          { id: "a2", kind: "arrow", x: 520, y: 180, x2: 655, y2: 180, stroke: "#f59e0b", hidden: true },
          { id: "eye", kind: "emoji", x: 300, y: 380, text: "🚫👀", size: 60, hidden: true },
          { id: "warn", kind: "text", x: 600, y: 385, text: T(lang, "सूरज को सीधे मत देखो", "Don't look at the Sun"), size: 30, fill: "#b91c1c", hidden: true },
        ],
        steps: [
          { at: 0.5, dur: 0.1, target: "a1", action: "fade_in" },
          { at: 0.5, dur: 1.2, target: "a1", action: "draw" },
          { at: 1.8, dur: 0.1, target: "a2", action: "fade_in" },
          { at: 1.8, dur: 1.2, target: "a2", action: "draw" },
          { at: 3.2, dur: 1.5, target: "moon", action: "highlight" },
          { at: 5, dur: 0.6, target: "eye", action: "grow" },
          { at: 5.4, dur: 0.8, target: "warn", action: "fade_in" },
        ],
      },
    ],
  };
  return { data: plan, usage: { model: "mock", input: 0, output: 0, total: 0 } };
}

function fractionPlan(lang: Lang): { data: Plan; usage: any } {
  const plan: Plan = {
    title: T(lang, "भिन्न: रोटी के हिस्से", "Fractions: parts of a roti"),
    scenes: [
      {
        caption: T(lang, "एक पूरी रोटी", "One whole roti"),
        narration: T(lang, "देखो, यह रिया है और यह एक पूरी रोटी। रिया इसे चार बराबर हिस्सों में काटती है।", "Look, this is Riya and this is one whole roti. Riya cuts it into four equal parts."),
        bg: "plain",
        elements: [
          { id: "riya", kind: "emoji", x: 200, y: 270, text: "👧", size: 110 },
          { id: "whole", kind: "pie", x: 560, y: 260, r: 150, parts: 1, filled: 1, fill: "#f4c27a" },
          { id: "cut", kind: "pie", x: 560, y: 260, r: 150, parts: 4, filled: 4, fill: "#f4c27a", hidden: true },
          { id: "l", kind: "label", x: 560, y: 450, text: T(lang, "4 बराबर हिस्से", "4 equal parts"), size: 22, hidden: true },
        ],
        steps: [
          { at: 0.5, dur: 1.2, target: "riya", action: "pulse" },
          { at: 3, dur: 0.8, target: "whole", action: "fade_out" },
          { at: 3, dur: 0.8, target: "cut", action: "fade_in" },
          { at: 4.2, dur: 0.6, target: "l", action: "grow" },
        ],
      },
      {
        caption: T(lang, "एक हिस्सा = 1/4", "One part = 1/4"),
        narration: T(lang, "रिया ने एक हिस्सा खाया। चार में से एक हिस्सा, इसे एक-चौथाई कहते हैं और 1/4 लिखते हैं।", "Riya ate one part. One part out of four is called one-fourth, written 1/4."),
        bg: "plain",
        elements: [
          { id: "pie", kind: "pie", x: 330, y: 260, r: 150, parts: 4, filled: 1, fill: "#ff8a3d" },
          { id: "eq", kind: "text", x: 720, y: 240, text: "1/4", size: 96, fill: "#7c5cff", hidden: true },
          { id: "w", kind: "label", x: 720, y: 340, text: T(lang, "एक-चौथाई", "one-fourth"), size: 24, hidden: true },
        ],
        steps: [
          { at: 0.6, dur: 1.4, target: "pie", action: "highlight" },
          { at: 2.5, dur: 0.7, target: "eq", action: "grow" },
          { at: 3.4, dur: 0.6, target: "w", action: "fade_in" },
        ],
      },
      {
        caption: T(lang, "भाई ने 2/4 खाया", "Brother ate 2/4"),
        narration: T(lang, "उसके भाई ने दो हिस्से खाए, यानी 2/4। दोनों ने मिलकर तीन हिस्से खाए, यानी 3/4।", "Her brother ate two parts, that is 2/4. Together they ate three parts, that is 3/4."),
        bg: "plain",
        elements: [
          { id: "p1", kind: "pie", x: 230, y: 230, r: 110, parts: 4, filled: 1, fill: "#ff8a3d" },
          { id: "plus", kind: "text", x: 400, y: 230, text: "+", size: 64 },
          { id: "p2", kind: "pie", x: 570, y: 230, r: 110, parts: 4, filled: 2, fill: "#34c38f" },
          { id: "eq", kind: "text", x: 480, y: 420, text: "1/4 + 2/4 = 3/4", size: 50, fill: "#2b2350", hidden: true },
          { id: "boy", kind: "emoji", x: 800, y: 230, text: "👦", size: 100 },
        ],
        steps: [
          { at: 0.5, dur: 1.2, target: "p2", action: "pulse" },
          { at: 3, dur: 0.8, target: "eq", action: "fade_in" },
          { at: 4, dur: 1.4, target: "eq", action: "highlight" },
        ],
      },
      {
        caption: T(lang, "कितना बचा?", "How much is left?"),
        narration: T(lang, "चार में से तीन हिस्से खा लिए, तो एक हिस्सा बचा। यानी 1/4 रोटी बची है।", "Three of the four parts are eaten, so one part is left. So 1/4 of the roti is left."),
        bg: "plain",
        elements: [
          { id: "pie", kind: "pie", x: 380, y: 260, r: 150, parts: 4, filled: 3, fill: "#c7c2db" },
          { id: "left", kind: "label", x: 110, y: 130, text: T(lang, "बचा: 1/4", "Left: 1/4"), size: 26, hidden: true },
          { id: "a", kind: "arrow", x: 150, y: 160, x2: 285, y2: 200, stroke: "#ff5c8a", hidden: true },
        ],
        steps: [
          { at: 1, dur: 0.1, target: "a", action: "fade_in" },
          { at: 1, dur: 1.2, target: "a", action: "draw" },
          { at: 2.6, dur: 0.6, target: "left", action: "grow" },
        ],
      },
    ],
  };
  return { data: plan, usage: { model: "mock", input: 0, output: 0, total: 0 } };
}
