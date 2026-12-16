import { Player } from "./player.js";

const $ = (id) => document.getElementById(id);
const DEV = new URLSearchParams(location.search).has("dev");
const BADGE = {
  pending: { hi: "नया वीडियो – जाँच हो रही है", en: "New video – being checked" },
  verified: { hi: "✓ टीचर ने जाँचा", en: "✓ Checked by a teacher" },
  flagged: { hi: "रिपोर्ट हुआ – जाँच चल रही है", en: "Reported – under review" },
};

const player = new Player({
  svg: $("stage"),
  subs: $("subs"),
  onScene: (i) => [...$("dots").children].forEach((d, j) => d.classList.toggle("on", j === i)),
  onState: (on) => {
    $("play").textContent = on ? "⏸ Pause" : "▶ Play";
    $("bigplay").hidden = on;
  },
});
let current = null;

/* ---------------- progress steps ---------------- */

const COMMON = [
  ["read", "Reading the page (OCR)"],
  ["match", "Finding the passage ID"],
];
const SCENE_STEPS = [
  ["plan", "Writing the scene plan (AI generates the animation)"],
  ["voice", "Recording the narration"],
  ["save", "Saved to the library"],
];
const MANIM_STEPS = [
  ["planning", "Understanding the passage and planning scenes"],
  ["voicing", "Recording the narration"],
  ["coding", "Writing the Manim animation code"],
  ["rendering", "Rendering the video"],
  ["mixing", "Adding voice and subtitles"],
  ["save", "Saved to the library"],
];
const MANIM_ORDER = ["queued", "planning", "voicing", "coding", "rendering", "mixing", "uploading", "done"];
let t0 = 0, timer = 0;

function li(id, label) {
  const el = document.createElement("li");
  el.id = "st-" + id;
  el.innerHTML = `<span class="ic"></span><span class="lb"></span><span class="info mono"></span>`;
  el.querySelector(".lb").textContent = label;
  return el;
}
function setSteps(list) {
  $("steps").replaceChildren(...list.map(([id, label]) => li(id, label)));
}
function appendSteps(list) {
  $("steps").append(...list.map(([id, label]) => li(id, label)));
}
function resetSteps() {
  setSteps(COMMON);
  $("error").hidden = true;
  t0 = performance.now();
  clearInterval(timer);
  timer = setInterval(() => ($("total").textContent = elapsed()), 100);
}
const elapsed = () => ((performance.now() - t0) / 1000).toFixed(1) + " s";
function step(id, state, info = "") {
  const el = $("st-" + id);
  if (!el) return;
  el.className = state;
  el.querySelector(".info").textContent = info;
}
const tok = (u) => (u && u.total ? ` · ${u.total.toLocaleString()} tokens` : u?.model === "mock" ? " · mock" : "");
const sec = (ms) => (ms / 1000).toFixed(1) + " s";
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/* ---------------- photo → video ---------------- */

async function resize(file) {
  const img = await createImageBitmap(file);
  const s = Math.min(1, 1600 / Math.max(img.width, img.height));
  const c = document.createElement("canvas");
  c.width = Math.round(img.width * s);
  c.height = Math.round(img.height * s);
  c.getContext("2d").drawImage(img, 0, 0, c.width, c.height);
  return c.toDataURL("image/jpeg", 0.82);
}

async function api(path, body) {
  const r = await fetch(path, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
  const j = await r.json().catch(() => ({ error: "Bad response from server" }));
  if (!r.ok) throw new Error(j.error || "Request failed");
  return j;
}

const manimDone = (v) => v.engine === "manim" && v.job?.stage === "done";
const manimRunning = (v) => v.engine === "manim" && v.job && !["done", "failed"].includes(v.job.stage);

async function run(file) {
  const lang = $("lang").value;
  player.stop();
  $("player").hidden = true;
  $("dev").hidden = true;
  $("progress").hidden = false;
  resetSteps();
  const stats = {};
  try {
    const image = await resize(file);
    $("preview").src = image;
    $("preview").hidden = false;

    step("read", "run");
    const r = await api("/api/read", { image, lang, mockHint: file.name }); // mockHint is only used in offline test mode
    if (!r.ok) throw new Error(r.message);
    stats.read = r.stats;
    step("read", "done", sec(r.stats.ocr.ms) + tok(r.stats.ocr.usage));
    const m = r.passage.match;
    step("match", "done", r.passage.isNew ? `new passage → ${r.passage.id}` : `matched ${r.passage.id} (similarity ${m.score.toFixed(3)})`);

    let video = r.video;
    if (video && !manimRunning(video)) {
      appendSteps([["lib", "Found in the library"]]);
      step("lib", "skip", `${video.id} · ${video.status} – no generation tokens spent`);
      stats.cached = true;
    } else {
      if (!video) video = (await api("/api/plan", { passageId: r.passage.id, lang })).video;
      if (video.engine === "manim") {
        video = await followManim(video);
        if (!video) {
          // the render failed after all repair attempts: make the quick in-browser animation instead
          appendSteps([["fallback", "Render failed – making a quick animation instead"]]);
          step("fallback", "run");
          video = await sceneEngine(r.passage.id, lang, true);
          step("fallback", "done");
        }
      } else {
        video = await sceneEngine(r.passage.id, lang, false, video);
      }
    }
    clearInterval(timer);
    $("total").textContent = elapsed();
    show(video, r.passage, stats);
  } catch (e) {
    clearInterval(timer);
    const running = $("steps").querySelector(".run");
    if (running) running.className = "fail";
    $("error").textContent = e.message;
    $("error").hidden = false;
  }
}

/** Old engine: JSON scene plan drawn in the browser. */
async function sceneEngine(passageId, lang, force, existing) {
  appendSteps(SCENE_STEPS);
  let video = existing;
  if (!video) {
    step("plan", "run");
    video = (await api("/api/plan", { passageId, lang, engine: force ? "scene" : undefined })).video;
  }
  const ps = video.stats?.plan;
  step("plan", "done", `${video.plan.scenes.length} scenes · ${sec(ps?.ms ?? 0)}${tok(ps?.usage)}`);
  step("voice", "run");
  const tv = performance.now();
  const voices = await Promise.all(video.plan.scenes.map((_, i) => api("/api/voice", { videoId: video.id, scene: i }).catch(() => ({ ok: false }))));
  const got = voices.filter((v) => v.ok).length;
  video.audio = voices.map((v) => (v.ok ? v.key : null));
  step("voice", got ? "done" : "skip", got ? `${got}/${voices.length} scenes · ${sec(performance.now() - tv)}` : "using the device's voice");
  step("save", "done", `${video.id} · pending check`);
  return video;
}

/** New engine: the render service plans, voices, writes Manim code, renders and repairs. We follow its progress. */
async function followManim(video) {
  appendSteps(MANIM_STEPS);
  const started = performance.now();
  while (performance.now() - started < 12 * 60 * 1000) {
    const j = video.job || {};
    const idx = MANIM_ORDER.indexOf(j.stage);
    MANIM_STEPS.forEach(([id], k) => {
      const pos = MANIM_ORDER.indexOf(id === "save" ? "done" : id);
      if (j.stage === "done" || pos < idx) step(id, "done", $("st-" + id).querySelector(".info").textContent);
      else if (pos === idx) step(id, "run", j.detail || "");
      else if (j.stage === "queued" && k === 0) step(id, "run", j.detail || "waiting for the render service");
      else if (j.stage === "uploading" && id === "save") step(id, "run", "saving");
    });
    if (j.stage === "done") {
      const s = video.stats || {};
      step("planning", "done", `${(s.plan?.ms / 1000 || 0).toFixed(1)} s${tok(s.plan?.usage)}`);
      step("voicing", "done", `${s.voice?.seconds ?? "?"} s of speech · ${(s.voice?.engine || []).join(", ")}`);
      step("coding", "done", `${s.code?.attempts ?? 1} attempt(s)${tok(s.code?.usage)}`);
      step("rendering", "done", `${sec(s.render?.ms ?? 0)} · ${s.video_seconds ?? "?"} s video`);
      step("mixing", "done");
      step("save", "done", `${video.id} · pending check`);
      return video;
    }
    if (j.stage === "failed") {
      const running = $("steps").querySelector(".run");
      if (running) running.className = "fail";
      const err = document.createElement("li");
      err.className = "fail";
      err.innerHTML = `<span class="ic"></span><span class="lb"></span><span class="info"></span>`;
      err.querySelector(".lb").textContent = j.error || "Render failed";
      $("steps").append(err);
      return null;
    }
    await sleep(2500);
    const r = await fetch("/api/video/" + encodeURIComponent(video.id)).then((x) => x.json());
    if (r.video) video = r.video;
  }
  throw new Error("The render is taking too long. Try again later – it may still finish and appear in the library.");
}

/* ---------------- player UI ---------------- */

function show(video, passage, stats) {
  current = video;
  $("player").hidden = false;
  $("vtitle").textContent = video.plan.title || passage?.title || "Explainer";
  $("pid").textContent = video.passageId + " · " + video.lang + " · v" + video.version + (video.engine === "manim" ? " · Manim" : "");
  const b = BADGE[video.status] || BADGE.pending;
  $("badge").textContent = video.lang === "hi" ? b.hi : b.en;
  $("badge").className = "badge " + video.status;
  $("reportform").hidden = true;
  $("reportdone").hidden = true;
  $("reportbtn").hidden = false;

  const isMp4 = manimDone(video);
  $("mp4").hidden = !isMp4;
  $("svgwrap").hidden = isMp4;
  if (isMp4) {
    player.stop();
    const v = $("mp4");
    v.replaceChildren();
    v.src = video.videoUrl + "#t=3"; // preview frame from inside scene 1, not the empty first frame
    if (video.vttUrl) {
      const t = document.createElement("track");
      Object.assign(t, { kind: "subtitles", src: video.vttUrl, srclang: video.lang, label: "Subtitles", default: true });
      v.append(t);
    }
  } else {
    $("dots").replaceChildren(
      ...video.plan.scenes.map((s, i) => {
        const d = document.createElement("button");
        d.className = "dot";
        d.title = s.caption;
        d.onclick = () => player.play(i);
        return d;
      }),
    );
    $("voiceinfo").textContent = video.audio?.some(Boolean) ? "AI voice" : "device voice";
    player.load(video);
  }
  $("player").scrollIntoView({ behavior: "smooth", block: "start" });

  if (DEV) {
    $("dev").hidden = false;
    const s = video.stats || {};
    const cards = isMp4
      ? [
          ["Passage ID", video.passageId],
          ["Status", video.status],
          ["OCR", stats?.read ? sec(stats.read.ocr.ms) + tok(stats.read.ocr.usage) : "–"],
          ["Plan", stats?.cached ? "from library (0 tokens)" : s.plan ? sec(s.plan.ms) + tok(s.plan.usage) : "–"],
          ["Code", stats?.cached ? "from library (0 tokens)" : s.code ? `${s.code.attempts} attempt(s)${tok(s.code.usage)}` : "–"],
          ["Code model", s.code?.usage?.model || "–"],
          ["Render", s.render ? sec(s.render.ms) + ` · ${s.quality || ""}` : "–"],
          ["Video", s.video_seconds ? `${s.video_seconds} s · ${((s.bytes || 0) / 1e6).toFixed(1)} MB` : "–"],
          ["Total time", $("total").textContent || "–"],
        ]
      : [
          ["Passage ID", video.passageId],
          ["Status", video.status],
          ["OCR", stats?.read ? sec(stats.read.ocr.ms) + tok(stats.read.ocr.usage) : "–"],
          ["Scene plan", stats?.cached ? "from library (0 tokens)" : s.plan ? sec(s.plan.ms) + tok(s.plan.usage) : "–"],
          ["Model", s.plan?.usage?.model || "–"],
          ["Total time", $("total").textContent || "–"],
        ];
    $("statgrid").replaceChildren(
      ...cards.map(([k, v]) => {
        const d = document.createElement("div");
        d.innerHTML = `<span class="k"></span><span class="v"></span>`;
        d.querySelector(".k").textContent = k;
        d.querySelector(".v").textContent = v;
        return d;
      }),
    );
    $("ptext").textContent = passage?.text || "";
    $("checks").textContent = JSON.stringify(video.checks, null, 2);
    $("codebox").hidden = !isMp4;
    $("code").textContent = video.code || "";
    $("plansum").textContent = isMp4 ? "Scene plan (step 1: the AI's understanding of the passage)" : "Scene plan generated by the AI (drawn in the browser)";
    $("plan").textContent = JSON.stringify(video.plan, null, 2);
    $("planbox").open = !isMp4;
  }
}

$("photo").addEventListener("change", (e) => {
  const f = e.target.files?.[0];
  if (f) run(f);
  e.target.value = "";
});
$("play").onclick = () => (player.playing ? player.stop() : player.play(player.i));
$("bigplay").onclick = () => player.play(player.i);
$("prev").onclick = () => player.play(player.i - 1);
$("next").onclick = () => player.play(player.i + 1);
$("again").onclick = () => {
  player.stop();
  $("mp4").pause();
  window.scrollTo({ top: 0, behavior: "smooth" });
  $("photo").click();
};
$("reportbtn").onclick = () => {
  $("reportform").hidden = false;
  $("reportbtn").hidden = true;
};
$("reportform").onsubmit = async (e) => {
  e.preventDefault();
  if (!current) return;
  await api("/api/report", { videoId: current.id, note: $("reportnote").value }).catch(() => {});
  $("reportform").hidden = true;
  $("reportdone").hidden = false;
};

// open a saved video directly: /?v=VIDEO_ID
const vid = new URLSearchParams(location.search).get("v");
if (vid)
  fetch("/api/video/" + encodeURIComponent(vid))
    .then((r) => r.json())
    .then((j) => j.video && (($("lang").value = j.video.lang), show(j.video, null, null)));
if ("speechSynthesis" in window) speechSynthesis.getVoices();
