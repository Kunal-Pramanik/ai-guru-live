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

const STEPS = [
  ["read", "Reading the page (OCR)"],
  ["match", "Finding the passage ID"],
  ["plan", "Writing the scene plan (AI generates the animation)"],
  ["voice", "Recording the narration"],
  ["save", "Saved to the library"],
];
let t0 = 0, timer = 0;

function resetSteps() {
  $("steps").replaceChildren(
    ...STEPS.map(([id, label]) => {
      const li = document.createElement("li");
      li.id = "st-" + id;
      li.innerHTML = `<span class="ic"></span><span class="lb"></span><span class="info mono"></span>`;
      li.querySelector(".lb").textContent = label;
      return li;
    }),
  );
  $("error").hidden = true;
  t0 = performance.now();
  clearInterval(timer);
  timer = setInterval(() => ($("total").textContent = ((performance.now() - t0) / 1000).toFixed(1) + " s"), 100);
}
function step(id, state, info = "") {
  const li = $("st-" + id);
  li.className = state;
  li.querySelector(".info").textContent = info;
}
const tok = (u) => (u && u.total ? ` · ${u.total.toLocaleString()} tokens` : u?.model === "mock" ? " · mock" : "");
const sec = (ms) => (ms / 1000).toFixed(1) + " s";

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
    if (video) {
      step("plan", "skip", "found in library – no tokens spent");
      step("voice", "skip", "already recorded");
      step("save", "done", `${video.id} · ${video.status}`);
      stats.cached = true;
    } else {
      step("plan", "run");
      const p = await api("/api/plan", { passageId: r.passage.id, lang });
      video = p.video;
      const ps = video.stats?.plan;
      step("plan", "done", `${video.plan.scenes.length} scenes · ${sec(ps?.ms ?? 0)}${tok(ps?.usage)}`);

      step("voice", "run");
      const tv = performance.now();
      const voices = await Promise.all(video.plan.scenes.map((_, i) => api("/api/voice", { videoId: video.id, scene: i }).catch(() => ({ ok: false }))));
      const got = voices.filter((v) => v.ok).length;
      const vtok = voices.reduce((s, v) => s + (v.usage?.total || 0), 0);
      video.audio = voices.map((v) => (v.ok ? v.key : null));
      step("voice", got ? "done" : "skip", got ? `${got}/${voices.length} scenes · ${sec(performance.now() - tv)}${vtok ? ` · ${vtok.toLocaleString()} tokens` : ""}` : "using the device's voice");
      step("save", "done", `${video.id} · pending check`);
    }
    clearInterval(timer);
    $("total").textContent = ((performance.now() - t0) / 1000).toFixed(1) + " s";
    show(video, r.passage, stats);
  } catch (e) {
    clearInterval(timer);
    const run = $("steps").querySelector(".run");
    if (run) run.className = "fail";
    $("error").textContent = e.message;
    $("error").hidden = false;
  }
}

/* ---------------- player UI ---------------- */

function show(video, passage, stats) {
  current = video;
  $("player").hidden = false;
  $("vtitle").textContent = video.plan.title;
  $("pid").textContent = video.passageId + " · " + video.lang + " · v" + video.version;
  const b = BADGE[video.status] || BADGE.pending;
  $("badge").textContent = video.lang === "hi" ? b.hi : b.en;
  $("badge").className = "badge " + video.status;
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
  $("reportform").hidden = true;
  $("reportdone").hidden = true;
  $("reportbtn").hidden = false;
  player.load(video);
  $("player").scrollIntoView({ behavior: "smooth", block: "start" });

  if (DEV) {
    $("dev").hidden = false;
    const s = video.stats?.plan;
    const cards = [
      ["Passage ID", video.passageId],
      ["Status", video.status],
      ["OCR", stats?.read ? sec(stats.read.ocr.ms) + tok(stats.read.ocr.usage) : "–"],
      ["Scene plan", stats?.cached ? "from library (0 tokens)" : s ? sec(s.ms) + tok(s.usage) : "–"],
      ["Model", s?.usage?.model || "–"],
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
    $("plan").textContent = JSON.stringify(video.plan, null, 2);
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
