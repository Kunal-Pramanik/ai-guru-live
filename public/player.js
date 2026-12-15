/* Plays a scene plan: one scene at a time, the scene lasts as long as its narration
   (or its animation, whichever is longer). Narration comes from the saved audio if there is one,
   otherwise from the browser's own voice. Subtitles highlight the current sentence. */

import { buildScene } from "./renderer.js";

const BCP = { hi: "hi-IN", en: "en-IN", gu: "gu-IN", bn: "bn-IN", mr: "mr-IN" };
const CPS = { hi: 13, en: 15, gu: 13, bn: 13, mr: 13 }; // speaking speed estimate (characters / second)

export function splitSentences(s) {
  return (s.match(/[^।.!?]+[।.!?]*/g) || [s]).map((x) => x.trim()).filter(Boolean);
}

export class Player {
  constructor({ svg, subs, onScene, onState }) {
    Object.assign(this, { svg, subs, onScene, onState });
    this.i = 0;
    this.playing = false;
    this.raf = 0;
  }

  load(video) {
    this.stop();
    this.video = video;
    this.plan = video.plan;
    this.lang = video.lang;
    this.show(0);
  }

  setAudio(audio) {
    this.video.audio = audio;
  }

  show(i) {
    this.i = Math.max(0, Math.min(this.plan.scenes.length - 1, i));
    const scene = this.plan.scenes[this.i];
    this.scene = buildScene(this.svg, scene);
    this.sentences = splitSentences(scene.narration);
    this.subK = 0;
    this.renderSubs(0);
    this.onScene?.(this.i);
  }

  renderSubs(k) {
    this.subs.replaceChildren(
      ...this.sentences.map((s, j) => {
        const span = document.createElement("span");
        span.textContent = s + " ";
        if (j === k) span.className = "on";
        return span;
      }),
    );
  }

  async play(from = this.i) {
    this.stop();
    this.playing = true;
    this.onState?.(true);
    for (let i = from; i < this.plan.scenes.length && this.playing; i++) {
      this.show(i);
      await this.playScene();
      if (this.playing) await new Promise((r) => setTimeout(r, 350));
    }
    if (this.playing) {
      this.playing = false;
      this.onState?.(false);
    }
  }

  playScene() {
    const scene = this.plan.scenes[this.i];
    const key = this.video.audio?.[this.i];
    const text = scene.narration;
    let speechDone = false;
    let speechLen = text.length / (CPS[this.lang] || 13);
    let audioEl = null;
    const t0 = performance.now();

    const speak = () => {
      if (key) {
        audioEl = new Audio("/audio/" + encodeURIComponent(key).replace(/%2F/g, "/"));
        this.audioEl = audioEl;
        audioEl.addEventListener("loadedmetadata", () => (speechLen = audioEl.duration || speechLen));
        audioEl.addEventListener("ended", () => (speechDone = true));
        audioEl.addEventListener("error", () => browserVoice());
        audioEl.play().catch(() => browserVoice());
      } else browserVoice();
    };
    const browserVoice = () => {
      if (!("speechSynthesis" in window)) return setTimeout(() => (speechDone = true), speechLen * 1000);
      const u = new SpeechSynthesisUtterance(text);
      u.lang = BCP[this.lang] || "hi-IN";
      const v = speechSynthesis.getVoices().find((x) => x.lang?.toLowerCase().startsWith(u.lang.slice(0, 2)));
      if (v) u.voice = v;
      u.rate = 0.92;
      u.onend = () => (speechDone = true);
      u.onerror = () => setTimeout(() => (speechDone = true), 500);
      speechSynthesis.cancel();
      speechSynthesis.speak(u);
    };
    speak();

    return new Promise((resolve) => {
      this.resolveScene = resolve;
      const tick = () => {
        if (!this.playing) return resolve();
        const t = (performance.now() - t0) / 1000;
        this.scene.render(t);
        // subtitles: share of the narration time ~ share of characters
        const frac = Math.min(0.999, t / Math.max(0.5, speechLen));
        let acc = 0, k = 0;
        const total = this.sentences.reduce((s, x) => s + x.length, 0);
        for (; k < this.sentences.length; k++) {
          acc += this.sentences[k].length;
          if (acc / total > frac) break;
        }
        if (k !== this.subK) this.renderSubs((this.subK = k));
        const done = (speechDone || t > speechLen + 1.5) && t > this.scene.end + 0.6;
        if (done) return resolve();
        this.raf = requestAnimationFrame(tick);
      };
      this.raf = requestAnimationFrame(tick);
    });
  }

  stop() {
    this.playing = false;
    cancelAnimationFrame(this.raf);
    if (this.audioEl) {
      this.audioEl.pause();
      this.audioEl = null;
    }
    if ("speechSynthesis" in window) speechSynthesis.cancel();
    this.resolveScene?.();
    this.onState?.(false);
  }
}
