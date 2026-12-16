import { buildScene } from "./renderer.js";

const $ = (id) => document.getElementById(id);
let token = sessionStorage.getItem("rt") || "";
let filter = "pending,flagged";

const el = (tag, cls, text) => {
  const n = document.createElement(tag);
  if (cls) n.className = cls;
  if (text !== undefined) n.textContent = text;
  return n;
};

async function load() {
  const r = await fetch("/api/review?status=" + filter, { headers: { "x-review-token": token } });
  if (r.status === 401) {
    $("login").hidden = false;
    $("queue").hidden = true;
    $("loginerr").textContent = token ? "Wrong token." : "";
    $("loginerr").hidden = !token;
    return;
  }
  $("login").hidden = true;
  $("queue").hidden = false;
  const { videos } = await r.json();
  const list = $("list");
  list.replaceChildren();
  if (!videos.length) list.append(el("p", "card muted", "Nothing here."));
  for (const v of videos) {
    const c = card(v);
    list.append(c); // attach first so text can be measured
    c._builds.forEach((f) => f());
  }
}

function card(v) {
  const c = el("section", "card rv");
  c._builds = [];
  const head = el("div", "rv-head");
  const left = el("div");
  left.append(el("h2", "", v.plan.title));
  const meta = el("div", "meta");
  meta.append(el("span", "chip mono", `${v.passageId} · ${v.lang} · v${v.version}${v.engine === "manim" ? " · Manim" : ""}`), el("span", "badge " + v.status, v.status));
  if (v.note) meta.append(el("span", "muted", v.note));
  left.append(meta);
  head.append(left);
  const play = el("a", "btn", "▶ Play full video");
  play.href = `/?v=${encodeURIComponent(v.id)}&dev=1`;
  play.target = "_blank";
  head.append(play);
  c.append(head);

  // what to look at: the rendered MP4 (Manim engine) or key frames of the in-browser scenes
  const frames = el("div", "frames");
  if (v.engine === "manim") {
    frames.className = "";
    if (v.videoUrl) {
      const vid = document.createElement("video");
      vid.className = "rv-video";
      vid.controls = true;
      vid.preload = "metadata";
      vid.src = v.videoUrl + "#t=3";
      if (v.vttUrl) {
        const t = document.createElement("track");
        Object.assign(t, { kind: "subtitles", src: v.vttUrl, srclang: v.lang, label: "Subtitles", default: true });
        vid.append(t);
      }
      frames.append(vid);
    } else {
      frames.append(el("p", "muted", `Render ${v.job?.stage || "not started"}${v.job?.error ? ": " + v.job.error : ""}`));
    }
    const ol = el("ol", "scenelist");
    (v.plan.scenes || []).forEach((s) => {
      const item = el("li");
      item.append(el("b", "", s.caption + ": "), el("span", "", s.narration));
      ol.append(item);
    });
    frames.append(ol);
    if (v.code) {
      const d = el("details");
      d.append(el("summary", "", "Manim code written by the AI"), el("pre", "code", v.code));
      frames.append(d);
    }
  } else {
    v.plan.scenes.forEach((s, i) => {
      const f = el("figure", "frame");
      const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
      f.append(svg);
      frames.append(f);
      c._builds.push(() => {
        const sc = buildScene(svg, s);
        sc.render(sc.end + 0.1);
      });
      const cap = el("figcaption");
      cap.append(el("b", "", `${i + 1}. ${s.caption}`), el("span", "", s.narration));
      f.append(cap);
    });
  }

  const side = el("div", "rv-side");
  const pt = el("details");
  pt.open = true;
  pt.append(el("summary", "", "Passage"), el("p", "ptext", v.passageText));
  side.append(pt);

  const ch = v.checks || {};
  const box = el("div", "checks");
  box.append(el("b", "", "Automatic checks"));
  const ul = el("ul");
  (ch.errors || []).forEach((x) => ul.append(el("li", "bad", x)));
  (ch.warnings || []).forEach((x) => ul.append(el("li", "warn", x)));
  if (!(ch.errors || []).length && !(ch.warnings || []).length) ul.append(el("li", "good", v.engine === "manim" ? "Code passed the safety check and rendered" : "Scene plan passed all rule checks"));
  if (ch.attempts && ch.attempts.length > 1)
    ul.append(el("li", "warn", `Code needed ${ch.attempts.length} attempts (${ch.attempts.filter((a) => a.result !== "ok").map((a) => a.result).join(", ")} before success)`));
  if (ch.ai) {
    ul.append(el("li", ch.ai.verdict === "looks_correct" ? "good" : ch.ai.verdict === "wrong" ? "bad" : "warn", `AI second opinion: ${ch.ai.verdict.replace("_", " ")}`));
    (ch.ai.issues || []).forEach((x) => ul.append(el("li", "warn", "AI: " + x)));
  } else ul.append(el("li", "muted", "AI second opinion: not ready yet (refresh in a few seconds)"));
  box.append(ul);
  side.append(box);

  const actions = el("div", "actions");
  const note = el("input");
  note.placeholder = "Note (optional)";
  const btn = (label, status, cls) => {
    const b = el("button", "btn " + cls, label);
    b.onclick = async () => {
      b.disabled = true;
      await fetch("/api/status", {
        method: "POST",
        headers: { "content-type": "application/json", "x-review-token": token },
        body: JSON.stringify({ videoId: v.id, status, note: note.value }),
      });
      load();
    };
    return b;
  };
  if (v.status !== "verified") actions.append(btn("✓ Approve", "verified", "primary"));
  if (v.status !== "rejected") actions.append(btn("✗ Reject (make a new one next time)", "rejected", "danger"));
  if (v.status !== "pending") actions.append(btn("↺ Back to pending", "pending", ""));
  side.append(note, actions);

  const body = el("div", "rv-body");
  body.append(frames, side);
  c.append(body);
  return c;
}

$("loginform").onsubmit = (e) => {
  e.preventDefault();
  token = $("token").value.trim();
  sessionStorage.setItem("rt", token);
  load();
};
$("tabs").onclick = (e) => {
  const b = e.target.closest("button");
  if (!b) return;
  filter = b.dataset.s;
  [...$("tabs").children].forEach((x) => x.classList.toggle("on", x === b));
  load();
};
load();
