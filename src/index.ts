/* AI Guru Live – Cloudflare Worker
   POST /api/read    photo → OCR → passage ID (match or new) → cached video if one exists
   POST /api/plan    passage ID + language → AI scene plan (JSON) → safety + rule checks → saved as "pending"
   POST /api/voice   one scene's narration → audio in R2
   GET  /api/video/:id
   POST /api/report  anyone: mark a video "flagged"
   GET  /api/review  reviewer: list pending / flagged         (needs REVIEW_TOKEN)
   POST /api/status  reviewer: verified / rejected / pending   (needs REVIEW_TOKEN)
   GET  /audio/:key  narration audio from R2 */

import { embed, generateJson, speak, type Usage } from "./gemini";
import { mockEmbed, mockOcr, mockPlan } from "./mock";
import {
  OCR_SCHEMA, OCR_SYSTEM, PLAN_SCHEMA, REVIEW_SCHEMA, REVIEW_SYSTEM,
  describePlan, planSystem, planUser, sanitize, type CheckReport,
} from "./plan";
import { LANGS, type Env, type Lang, type Status } from "./types";

const json = (data: unknown, status = 200) =>
  new Response(JSON.stringify(data), { status, headers: { "content-type": "application/json; charset=utf-8" } });
const fail = (status: number, message: string) => json({ error: message }, status);
const now = () => Date.now();
const mock = (env: Env) => env.MOCK === "1";

function newId(prefix: string) {
  const a = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
  const b = crypto.getRandomValues(new Uint8Array(6));
  return prefix + "-" + [...b].map((x) => a[x % a.length]).join("");
}

function langOf(v: unknown): Lang {
  return (LANGS as readonly string[]).includes(v as string) ? (v as Lang) : "hi";
}

/* ---------------- passage matching ---------------- */

const cosine = (a: number[], b: number[]) => a.reduce((s, x, i) => s + x * (b[i] ?? 0), 0);

async function findPassage(env: Env, vector: number[]): Promise<{ id: string; score: number; via: string } | null> {
  const threshold = Number(env.MATCH_THRESHOLD || "0.92");
  let best: { id: string; score: number; via: string } | null = null;

  // 1) Vectorize (fast, scales to every passage in the syllabus)
  if (env.VEC && !mock(env)) {
    try {
      const r = await env.VEC.query(vector, { topK: 1 });
      const m = r.matches?.[0];
      if (m && m.score >= threshold) best = { id: m.id, score: m.score, via: "vectorize" };
    } catch (e) {
      console.warn("vectorize query failed", e);
    }
  }
  // 2) Backup: scan recent passages in D1. Vectorize needs a few seconds to index a new vector,
  //    so a second photo taken right after the first is still matched.
  if (!best) {
    const rows = await env.DB.prepare("SELECT id, embedding FROM passages ORDER BY created_at DESC LIMIT 300").all<{ id: string; embedding: string }>();
    for (const r of rows.results) {
      const s = cosine(vector, JSON.parse(r.embedding));
      if (s >= threshold && (!best || s > best.score)) best = { id: r.id, score: s, via: "d1-scan" };
    }
  }
  return best;
}

async function liveVideo(env: Env, passageId: string, lang: Lang) {
  return env.DB.prepare(
    `SELECT * FROM videos WHERE passage_id = ? AND lang = ? AND status != 'rejected'
       AND (job IS NULL OR json_extract(job, '$.stage') != 'failed') ORDER BY version DESC LIMIT 1`,
  )
    .bind(passageId, lang)
    .first<any>();
}

function videoOut(row: any) {
  if (!row) return null;
  return {
    id: row.id,
    passageId: row.passage_id,
    lang: row.lang,
    version: row.version,
    status: row.status as Status,
    plan: JSON.parse(row.plan),
    audio: row.audio ? JSON.parse(row.audio) : null,
    checks: row.checks ? JSON.parse(row.checks) : null,
    stats: row.stats ? JSON.parse(row.stats) : null,
    note: row.note,
    engine: row.engine || "scene",
    code: row.code ?? null,
    job: row.job ? JSON.parse(row.job) : null,
    videoUrl: row.video_key ? "/media/" + row.video_key : null,
    vttUrl: row.vtt ? "/api/vtt/" + encodeURIComponent(row.id) : null,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

/* ---------------- steps ---------------- */

async function read(req: Request, env: Env) {
  const body = (await req.json().catch(() => null)) as any;
  const lang = langOf(body?.lang);
  const m = /^data:(image\/(?:jpeg|png|webp));base64,(.+)$/.exec(String(body?.image || ""));
  if (!m) return fail(400, "Send a photo (JPEG/PNG/WebP) as a data URL.");
  if (m[2].length > 6_000_000) return fail(413, "Photo too large – please retake it.");

  const t0 = now();
  const ocr = mock(env)
    ? mockOcr(body?.mockHint)
    : await generateJson(env, "lite", {
        system: OCR_SYSTEM,
        schema: OCR_SCHEMA,
        temperature: 0,
        parts: [{ inlineData: { mimeType: m[1], data: m[2] } }, { text: "Read this page." }],
      });
  const t1 = now();
  const p = ocr.data;
  if (!p?.is_passage || !String(p.text || "").trim())
    return json({ ok: false, reason: "not_passage", message: "This doesn't look like a textbook page. Try again with the text in focus." });

  const text = String(p.text).trim().slice(0, 4000);
  const emb = mock(env) ? mockEmbed(text) : await embed(env, text);
  const match = await findPassage(env, emb.vector);
  const t2 = now();

  let passageId: string;
  let isNew = false;
  if (match) passageId = match.id;
  else {
    passageId = newId("AG");
    isNew = true;
    await env.DB.prepare("INSERT INTO passages (id, title, subject, grade, text, embedding, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)")
      .bind(passageId, String(p.title || "").slice(0, 120), String(p.subject || "").slice(0, 60), String(p.grade || "").slice(0, 30), text, JSON.stringify(emb.vector), now())
      .run();
    if (env.VEC && !mock(env)) {
      try {
        await env.VEC.upsert([{ id: passageId, values: emb.vector }]);
      } catch (e) {
        console.warn("vectorize upsert failed", e);
      }
    }
  }

  const video = videoOut(await liveVideo(env, passageId, lang));
  return json({
    ok: true,
    passage: { id: passageId, title: p.title, subject: p.subject, grade: p.grade, text, isNew, match },
    video, // non-null = cache hit, no generation needed
    stats: { ocr: { ms: t1 - t0, usage: ocr.usage }, match: { ms: t2 - t1, model: emb.model, via: match?.via ?? "new" } },
  });
}

async function plan(req: Request, env: Env, ctx: ExecutionContext) {
  const body = (await req.json().catch(() => null)) as any;
  const lang = langOf(body?.lang);
  const passage = await env.DB.prepare("SELECT * FROM passages WHERE id = ?").bind(String(body?.passageId || "")).first<any>();
  if (!passage) return fail(404, "Unknown passage");

  const existing = await liveVideo(env, passage.id, lang);
  if (existing) return json({ ok: true, video: videoOut(existing), cached: true });

  const engine = body?.engine === "scene" ? "scene" : body?.engine === "manim" ? "manim" : env.ENGINE === "manim" ? "manim" : "scene";
  const renderer = env.SPACE_TOKEN && ((env.GITHUB_REPO && env.GITHUB_TOKEN) || env.SPACE_URL);
  if (engine === "manim" && renderer) {
    const started = await startManim(env, passage, lang);
    if (started) return json({ ok: true, video: videoOut(started), cached: false });
    // render service not reachable: fall through to the in-browser scene engine
  }

  const t0 = now();
  const generate = () =>
    mock(env)
      ? Promise.resolve(mockPlan(lang, passage.title))
      : generateJson(env, "text", {
          system: planSystem(lang),
          schema: PLAN_SCHEMA,
          temperature: 0.5,
          parts: [{ text: planUser(passage) }],
        });
  let gen = await generate();
  let { plan, report } = sanitize(gen.data);
  if (!report.ok && !mock(env)) {
    // one more try if the plan broke the hard rules (e.g. a scene with nothing to draw)
    const first = gen.usage;
    gen = await generate();
    ({ plan, report } = sanitize(gen.data));
    gen.usage = { ...gen.usage, input: gen.usage.input + first.input, output: gen.usage.output + first.output, total: gen.usage.total + first.total };
  }
  const ms = now() - t0;
  if (!report.ok) return fail(502, "The AI's scene plan failed the checks: " + report.errors.join("; "));

  const prev = await env.DB.prepare("SELECT MAX(version) v FROM videos WHERE passage_id = ? AND lang = ?").bind(passage.id, lang).first<{ v: number | null }>();
  const version = (prev?.v ?? 0) + 1;
  const id = `V-${passage.id}-${lang}-${version}`;
  const stats = { plan: { ms, usage: gen.usage } };
  await env.DB.prepare(
    "INSERT INTO videos (id, passage_id, lang, version, plan, status, checks, stats, created_at, updated_at) VALUES (?, ?, ?, ?, ?, 'pending', ?, ?, ?, ?)",
  )
    .bind(id, passage.id, lang, version, JSON.stringify(plan), JSON.stringify(report), JSON.stringify(stats), now(), now())
    .run();

  // AI second opinion runs after the response is sent – the student does not wait for it.
  ctx.waitUntil(aiReview(env, id, passage, plan, report));

  const row = await env.DB.prepare("SELECT * FROM videos WHERE id = ?").bind(id).first<any>();
  return json({ ok: true, video: videoOut(row), cached: false });
}

async function aiReview(env: Env, id: string, passage: any, plan: any, report: CheckReport) {
  try {
    const r = mock(env)
      ? { data: { verdict: "looks_correct", issues: [] }, usage: { model: "mock" } as Usage }
      : await generateJson(env, "lite", {
          system: REVIEW_SYSTEM,
          schema: REVIEW_SCHEMA,
          temperature: 0,
          parts: [{ text: `PASSAGE:\n${passage.text}\n\nSCENE PLAN:\n${describePlan(plan)}` }],
        });
    report.ai = { verdict: r.data.verdict, issues: (r.data.issues || []).slice(0, 10), model: r.usage.model };
    await env.DB.prepare("UPDATE videos SET checks = ? WHERE id = ?").bind(JSON.stringify(report), id).run();
  } catch (e) {
    console.warn("AI review failed", e);
  }
}

async function voice(req: Request, env: Env) {
  const body = (await req.json().catch(() => null)) as any;
  const row = await env.DB.prepare("SELECT * FROM videos WHERE id = ?").bind(String(body?.videoId || "")).first<any>();
  if (!row) return fail(404, "Unknown video");
  const scene = Number(body?.scene);
  const plan = JSON.parse(row.plan);
  if (!Number.isInteger(scene) || scene < 0 || scene >= plan.scenes.length) return fail(400, "Bad scene");

  const audio: (string | null)[] = row.audio ? JSON.parse(row.audio) : new Array(plan.scenes.length).fill(null);
  if (audio[scene]) return json({ ok: true, key: audio[scene], cached: true });
  if (mock(env) || (!env.AUDIO && !env.AUDIO_KV)) return json({ ok: false, reason: "browser_voice" });

  const t0 = now();
  try {
    const { wav, usage } = await speak(env, plan.scenes[scene].narration, row.lang);
    const key = `${row.id}/${scene}.wav`;
    if (env.AUDIO) await env.AUDIO.put(key, wav, { httpMetadata: { contentType: "audio/wav", cacheControl: "public, max-age=31536000, immutable" } });
    else await env.AUDIO_KV!.put(key, wav);
    // re-read and merge, because the other scenes are voiced in parallel
    const fresh = await env.DB.prepare("SELECT audio FROM videos WHERE id = ?").bind(row.id).first<{ audio: string | null }>();
    const merged: (string | null)[] = fresh?.audio ? JSON.parse(fresh.audio) : new Array(plan.scenes.length).fill(null);
    merged[scene] = key;
    await env.DB.prepare("UPDATE videos SET audio = ?, updated_at = ? WHERE id = ?").bind(JSON.stringify(merged), now(), row.id).run();
    return json({ ok: true, key, ms: now() - t0, usage });
  } catch (e) {
    console.warn("TTS failed – browser voice will be used", e);
    return json({ ok: false, reason: "browser_voice" });
  }
}

/* ---------------- manim engine (rendered on GitHub Actions, or on a render server) ---------------- */

async function nextVersion(env: Env, passageId: string, lang: string) {
  const prev = await env.DB.prepare("SELECT MAX(version) v FROM videos WHERE passage_id = ? AND lang = ?").bind(passageId, lang).first<{ v: number | null }>();
  return (prev?.v ?? 0) + 1;
}

async function startManim(env: Env, passage: any, lang: Lang) {
  const version = await nextVersion(env, passage.id, lang);
  const id = `V-${passage.id}-${lang}-${version}`;
  const job = { stage: "queued", detail: "Waiting for the render service", at: now() };
  await env.DB.prepare(
    "INSERT INTO videos (id, passage_id, lang, version, engine, plan, status, job, stats, created_at, updated_at) VALUES (?, ?, ?, ?, 'manim', ?, 'pending', ?, '{}', ?, ?)",
  )
    .bind(id, passage.id, lang, version, JSON.stringify({ title: passage.title || "", scenes: [] }), JSON.stringify(job), now(), now())
    .run();
  const payload = { videoId: id, lang, passage: { text: passage.text, title: passage.title, subject: passage.subject, grade: passage.grade } };
  try {
    if (env.GITHUB_REPO && env.GITHUB_TOKEN) {
      // GitHub Actions: start the "Render video" workflow in the render repo
      const r = await fetch(`https://api.github.com/repos/${env.GITHUB_REPO}/dispatches`, {
        method: "POST",
        headers: {
          authorization: `Bearer ${env.GITHUB_TOKEN}`,
          accept: "application/vnd.github+json",
          "x-github-api-version": "2022-11-28",
          "user-agent": "ai-guru-live",
          "content-type": "application/json",
        },
        body: JSON.stringify({ event_type: "render", client_payload: payload }),
        signal: AbortSignal.timeout(20_000),
      });
      if (r.status !== 204) throw new Error(`GitHub answered ${r.status}: ${(await r.text()).slice(0, 200)}`);
      await setJob(env, id, { stage: "queued", detail: "Starting a render machine on GitHub (about a minute)", at: now() });
    } else {
      // render service running as a server (your own computer, a tunnel, or any host)
      const r = await fetch(env.SPACE_URL!.replace(/\/$/, "") + "/jobs", {
        method: "POST",
        headers: { "content-type": "application/json", "x-space-token": env.SPACE_TOKEN! },
        body: JSON.stringify(payload),
        signal: AbortSignal.timeout(90_000),
      });
      if (!r.ok) throw new Error(`render service answered ${r.status}`);
      const q = (await r.json().catch(() => ({}))) as any;
      if (q.ahead > 0) await setJob(env, id, { stage: "queued", detail: `${q.ahead} video(s) ahead in the queue`, at: now() });
    }
  } catch (e) {
    console.warn("render service unreachable", e);
    await setJob(env, id, { stage: "failed", error: "Render service unreachable: " + String((e as any)?.message || e).slice(0, 200), at: now() });
    return null;
  }
  return env.DB.prepare("SELECT * FROM videos WHERE id = ?").bind(id).first<any>();
}

async function setJob(env: Env, id: string, job: any) {
  await env.DB.prepare("UPDATE videos SET job = ?, updated_at = ? WHERE id = ?").bind(JSON.stringify(job), now(), id).run();
}

const fromSpace = (req: Request, env: Env) => !!env.SPACE_TOKEN && req.headers.get("x-space-token") === env.SPACE_TOKEN;

async function jobProgress(req: Request, env: Env) {
  if (!fromSpace(req, env)) return fail(401, "bad token");
  const b = (await req.json().catch(() => null)) as any;
  const row = await env.DB.prepare("SELECT job FROM videos WHERE id = ?").bind(String(b?.videoId || "")).first<any>();
  if (!row) return fail(404, "Unknown video");
  const cur = row.job ? JSON.parse(row.job) : {};
  if (cur.stage === "done" || cur.stage === "failed") return json({ ok: true, ignored: true });
  await setJob(env, b.videoId, { stage: String(b.stage || ""), detail: String(b.detail || "").slice(0, 200), attempt: b.attempt ?? null, at: now() });
  return json({ ok: true });
}

/** The Space streams the finished MP4 here first (raw body, no form parsing: cheap on CPU). */
async function jobVideo(req: Request, env: Env) {
  if (!fromSpace(req, env)) return fail(401, "bad token");
  const id = new URL(req.url).searchParams.get("videoId") || "";
  const row = await env.DB.prepare("SELECT id FROM videos WHERE id = ?").bind(id).first<any>();
  if (!row || !req.body) return fail(404, "Unknown video");
  const size = Number(req.headers.get("content-length") || 0);
  if (size > 24 * 1024 * 1024) return fail(413, "Video larger than 24 MB");
  const key = `mp4/${id}.mp4`;
  if (env.AUDIO) await env.AUDIO.put(key, req.body, { httpMetadata: { contentType: "video/mp4", cacheControl: "public, max-age=31536000, immutable" } });
  else if (env.AUDIO_KV) await env.AUDIO_KV.put(key, req.body);
  else return fail(500, "No media storage bound (AUDIO or AUDIO_KV)");
  return json({ ok: true, key });
}

/** Then it sends the plan, code, subtitles, stats and checks as JSON. */
async function jobComplete(req: Request, env: Env, ctx: ExecutionContext) {
  if (!fromSpace(req, env)) return fail(401, "bad token");
  const b = (await req.json().catch(() => null)) as any;
  const id = String(b?.videoId || "");
  const row = await env.DB.prepare("SELECT v.*, p.text AS passage_text FROM videos v JOIN passages p ON p.id = v.passage_id WHERE v.id = ?").bind(id).first<any>();
  if (!row) return fail(404, "Unknown video");
  const meta = b.meta || {};
  const key = `mp4/${id}.mp4`;
  const stats = { ...(row.stats ? JSON.parse(row.stats) : {}), ...(meta.stats || {}), bytes: Number(b.bytes || 0) };
  const checks = meta.checks || { ok: true, errors: [], warnings: [] };
  await env.DB.prepare("UPDATE videos SET plan = ?, code = ?, vtt = ?, video_key = ?, stats = ?, checks = ?, job = ?, updated_at = ? WHERE id = ?")
    .bind(
      JSON.stringify(meta.plan || {}), String(meta.code || "").slice(0, 200_000), String(meta.vtt || "").slice(0, 100_000), key,
      JSON.stringify(stats), JSON.stringify(checks), JSON.stringify({ stage: "done", at: now() }), now(), id,
    )
    .run();
  ctx.waitUntil(aiReviewManim(env, id, row.passage_text, meta.plan, String(meta.code || ""), checks));
  return json({ ok: true, key });
}

async function jobFailed(req: Request, env: Env) {
  if (!fromSpace(req, env)) return fail(401, "bad token");
  const b = (await req.json().catch(() => null)) as any;
  await setJob(env, String(b?.videoId || ""), { stage: "failed", error: String(b?.error || "Render failed").slice(0, 600), at: now() });
  return json({ ok: true });
}

async function aiReviewManim(env: Env, id: string, passageText: string, plan: any, code: string, report: any) {
  if (mock(env)) {
    report.ai = { verdict: "looks_correct", issues: [], model: "mock" };
  } else {
    try {
      const scenes = (plan?.scenes || []).map((s: any, i: number) => `Scene ${i + 1} "${s.caption}"\n  shows: ${s.visual}\n  narration: ${s.narration}`).join("\n");
      const r = await generateJson(env, "lite", {
        system: REVIEW_SYSTEM + "\nYou also get the Manim code that draws it: check positions, order, labels and numbers in the code.",
        schema: REVIEW_SCHEMA,
        temperature: 0,
        parts: [{ text: `PASSAGE:\n${passageText}\n\nSCENE PLAN:\n${scenes}\n\nMANIM CODE:\n${code.slice(0, 14000)}` }],
      });
      report.ai = { verdict: r.data.verdict, issues: (r.data.issues || []).slice(0, 10), model: r.usage.model };
    } catch (e) {
      console.warn("AI review failed", e);
      return;
    }
  }
  await env.DB.prepare("UPDATE videos SET checks = ? WHERE id = ?").bind(JSON.stringify(report), id).run();
}

/** Serve an MP4 (or audio) from R2 or KV, with HTTP Range support so the player can seek. */
async function media(req: Request, env: Env, key: string) {
  let buf: ArrayBuffer | null = null;
  let type = key.endsWith(".mp4") ? "video/mp4" : "audio/wav";
  if (env.AUDIO) {
    const obj = await env.AUDIO.get(key);
    if (obj) buf = await obj.arrayBuffer();
  } else if (env.AUDIO_KV) {
    buf = await env.AUDIO_KV.get(key, "arrayBuffer");
  }
  if (!buf) return fail(404, "Not found");
  const size = buf.byteLength;
  const h = new Headers({ "content-type": type, "accept-ranges": "bytes", "cache-control": "public, max-age=31536000, immutable" });
  const m = /bytes=(\d*)-(\d*)/.exec(req.headers.get("range") || "");
  if (m) {
    let start = m[1] ? Number(m[1]) : size - Number(m[2] || 0);
    let end = m[1] && m[2] ? Number(m[2]) : size - 1;
    if (!m[1]) end = size - 1;
    start = Math.max(0, start);
    end = Math.min(size - 1, end);
    if (start > end) return new Response(null, { status: 416, headers: { "content-range": `bytes */${size}` } });
    h.set("content-range", `bytes ${start}-${end}/${size}`);
    h.set("content-length", String(end - start + 1));
    return new Response(buf.slice(start, end + 1), { status: 206, headers: h });
  }
  h.set("content-length", String(size));
  return new Response(buf, { headers: h });
}

/* ---------------- status ---------------- */

const authed = (req: Request, env: Env) => !!env.REVIEW_TOKEN && req.headers.get("x-review-token") === env.REVIEW_TOKEN;

async function setStatus(env: Env, id: string, status: Status, note: string) {
  const r = await env.DB.prepare("UPDATE videos SET status = ?, note = ?, updated_at = ? WHERE id = ?").bind(status, note.slice(0, 500), now(), id).run();
  return r.meta.changes > 0;
}

async function report(req: Request, env: Env) {
  const body = (await req.json().catch(() => null)) as any;
  const row = await env.DB.prepare("SELECT status FROM videos WHERE id = ?").bind(String(body?.videoId || "")).first<any>();
  if (!row) return fail(404, "Unknown video");
  await setStatus(env, String(body.videoId), "flagged", "Reported: " + String(body?.note || "").slice(0, 300));
  return json({ ok: true });
}

async function review(req: Request, env: Env) {
  if (!authed(req, env)) return fail(401, "Reviewer token needed");
  const status = new URL(req.url).searchParams.get("status") || "pending,flagged";
  const list = status.split(",").filter((s) => ["pending", "verified", "flagged", "rejected"].includes(s));
  const rows = await env.DB.prepare(
    `SELECT v.*, p.text AS passage_text, p.title AS passage_title FROM videos v JOIN passages p ON p.id = v.passage_id
     WHERE v.status IN (${list.map(() => "?").join(",")})
       AND (v.engine != 'manim' OR json_extract(v.job, '$.stage') = 'done')
     ORDER BY v.updated_at DESC LIMIT 50`,
  )
    .bind(...list)
    .all<any>();
  return json({ videos: rows.results.map((r) => ({ ...videoOut(r), passageText: r.passage_text, passageTitle: r.passage_title })) });
}

async function status(req: Request, env: Env) {
  if (!authed(req, env)) return fail(401, "Reviewer token needed");
  const body = (await req.json().catch(() => null)) as any;
  const st = String(body?.status);
  if (!["verified", "rejected", "pending"].includes(st)) return fail(400, "Bad status");
  const ok = await setStatus(env, String(body?.videoId || ""), st as Status, String(body?.note || ""));
  return ok ? json({ ok: true }) : fail(404, "Unknown video");
}

/* ---------------- router ---------------- */

export default {
  async fetch(req: Request, env: Env, ctx: ExecutionContext): Promise<Response> {
    const url = new URL(req.url);
    const p = url.pathname;
    try {
      if (req.method === "POST" && p === "/api/read") return await read(req, env);
      if (req.method === "POST" && p === "/api/plan") return await plan(req, env, ctx);
      if (req.method === "POST" && p === "/api/voice") return await voice(req, env);
      if (req.method === "POST" && p === "/api/report") return await report(req, env);
      if (req.method === "POST" && p === "/api/job/progress") return await jobProgress(req, env);
      if (req.method === "PUT" && p === "/api/job/video") return await jobVideo(req, env);
      if (req.method === "POST" && p === "/api/job/complete") return await jobComplete(req, env, ctx);
      if (req.method === "POST" && p === "/api/job/failed") return await jobFailed(req, env);
      if (req.method === "GET" && p.startsWith("/media/")) return await media(req, env, decodeURIComponent(p.slice(7)));
      if (req.method === "GET" && p.startsWith("/api/vtt/")) {
        const row = await env.DB.prepare("SELECT vtt FROM videos WHERE id = ?").bind(decodeURIComponent(p.slice(9))).first<any>();
        return row?.vtt
          ? new Response(row.vtt, { headers: { "content-type": "text/vtt; charset=utf-8", "cache-control": "public, max-age=3600" } })
          : fail(404, "No subtitles");
      }
      if (req.method === "GET" && p === "/api/review") return await review(req, env);
      if (req.method === "POST" && p === "/api/status") return await status(req, env);
      if (req.method === "GET" && p.startsWith("/api/video/")) {
        const row = await env.DB.prepare("SELECT * FROM videos WHERE id = ?").bind(decodeURIComponent(p.slice(11))).first<any>();
        return row ? json({ video: videoOut(row) }) : fail(404, "Unknown video");
      }
      if (req.method === "GET" && p.startsWith("/audio/")) {
        if (!env.AUDIO && env.AUDIO_KV) {
          const buf = await env.AUDIO_KV.get(decodeURIComponent(p.slice(7)), "arrayBuffer");
          if (!buf) return fail(404, "Not found");
          return new Response(buf, { headers: { "content-type": "audio/wav", "cache-control": "public, max-age=31536000, immutable" } });
        }
        if (!env.AUDIO) return fail(404, "No audio storage");
        const obj = await env.AUDIO.get(decodeURIComponent(p.slice(7)));
        if (!obj) return fail(404, "Not found");
        const h = new Headers();
        obj.writeHttpMetadata(h);
        h.set("etag", obj.httpEtag);
        return new Response(obj.body, { headers: h });
      }
      if (req.method === "GET" && p === "/api/health")
        return json({
          ok: true,
          engine: env.ENGINE || "scene",
          githubRepo: env.GITHUB_REPO || null,
          githubTokenLength: env.GITHUB_TOKEN?.length ?? 0,
          spaceTokenLength: env.SPACE_TOKEN?.length ?? 0,
          spaceUrl: env.SPACE_URL || null,
          mock: env.MOCK === "1",
        });
      if (p.startsWith("/api/")) return fail(404, "Not found");
      return env.ASSETS.fetch(req);
    } catch (e: any) {
      console.error(e);
      const s = e?.status === 429 ? 429 : 500;
      return fail(s, s === 429 ? "The AI is busy (rate limit). Please try again in a minute." : "Something went wrong: " + String(e?.message || e).slice(0, 200));
    }
  },
} satisfies ExportedHandler<Env>;