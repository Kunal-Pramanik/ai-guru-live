/* Gemini REST helper for Cloudflare Workers.
   - The API key lives only in the Worker secret GEMINI_API_KEY (never sent to the browser).
   - Each task has a chain of model IDs; if one is retired or busy, the next is tried. */

import type { Env } from "./types";

const BASE = "https://generativelanguage.googleapis.com/v1beta";

const chains = (env: Env) => ({
  text: [env.GEMINI_MODEL, "gemini-3.5-flash", "gemini-flash-latest", "gemini-2.5-flash"],
  lite: [env.GEMINI_LITE_MODEL, "gemini-3.5-flash-lite", "gemini-3.1-flash-lite", "gemini-flash-lite-latest", "gemini-2.5-flash-lite"],
  tts: [env.TTS_MODEL, "gemini-2.5-flash-preview-tts", "gemini-2.5-pro-preview-tts"],
  embed: [env.EMBED_MODEL, "gemini-embedding-001"],
});
export type Chain = keyof ReturnType<typeof chains>;

const working: Partial<Record<Chain, string>> = {};

export class AiError extends Error {
  constructor(public status: number, message: string) {
    super(message);
  }
}

export interface Usage {
  model: string;
  input: number;
  output: number;
  total: number;
}

async function call(env: Env, model: string, method: string, body: unknown): Promise<any> {
  if (!env.GEMINI_API_KEY) throw new AiError(500, "GEMINI_API_KEY secret is not set");
  const res = await fetch(`${BASE}/models/${model}:${method}`, {
    method: "POST",
    headers: { "content-type": "application/json", "x-goog-api-key": env.GEMINI_API_KEY },
    body: JSON.stringify(body),
  });
  if (!res.ok) {
    const txt = await res.text();
    throw new AiError(res.status, txt.slice(0, 400));
  }
  return res.json();
}

const missing = (e: unknown) =>
  e instanceof AiError && (e.status === 404 || /not found|not supported|no longer available|deprecated/i.test(e.message));
const busy = (e: unknown) => e instanceof AiError && (e.status === 503 || e.status === 429 || e.status >= 500);

/** Try each model in the chain until one answers. Retries busy models once. */
export async function withChain<T>(env: Env, chain: Chain, fn: (model: string) => Promise<T>): Promise<T> {
  const all = chains(env)[chain].filter(Boolean) as string[];
  const list = [...new Set(working[chain] ? [working[chain]!, ...all] : all)];
  let last: unknown;
  for (const model of list) {
    for (let attempt = 0; attempt < 2; attempt++) {
      try {
        const out = await fn(model);
        working[chain] = model;
        return out;
      } catch (e) {
        last = e;
        if (missing(e)) break; // try next model
        if (busy(e) && attempt === 0) {
          await new Promise((r) => setTimeout(r, 1200));
          continue;
        }
        if (busy(e)) break;
        throw e;
      }
    }
  }
  throw last;
}

const usageOf = (model: string, r: any): Usage => ({
  model,
  input: r?.usageMetadata?.promptTokenCount ?? 0,
  output: (r?.usageMetadata?.candidatesTokenCount ?? 0) + (r?.usageMetadata?.thoughtsTokenCount ?? 0),
  total: r?.usageMetadata?.totalTokenCount ?? 0,
});

/** JSON output constrained by a JSON schema. */
export async function generateJson(
  env: Env,
  chain: Chain,
  opts: { system: string; parts: any[]; schema: unknown; temperature?: number },
): Promise<{ data: any; usage: Usage }> {
  return withChain(env, chain, async (model) => {
    const body = (withSchema: boolean) => ({
      systemInstruction: { parts: [{ text: opts.system }] },
      contents: [{ role: "user", parts: opts.parts }],
      generationConfig: {
        responseMimeType: "application/json",
        ...(withSchema ? { responseJsonSchema: opts.schema } : {}),
        ...(model.startsWith("gemini-3") ? {} : { temperature: opts.temperature ?? 0.4 }),
      },
    });
    let r: any;
    try {
      r = await call(env, model, "generateContent", body(true));
    } catch (e) {
      // Gemini sometimes rejects a schema as "too many states": retry as plain JSON
      // (the prompt describes the format and sanitize() checks it afterwards).
      if (e instanceof AiError && e.status === 400 && /schema|too many states/i.test(e.message)) {
        r = await call(env, model, "generateContent", body(false));
      } else throw e;
    }
    const text: string = (r?.candidates?.[0]?.content?.parts ?? []).map((p: any) => p.text ?? "").join("");
    let data: any;
    try {
      data = JSON.parse(text);
    } catch {
      const m = text.match(/\{[\s\S]*\}/);
      if (!m) throw new AiError(502, "AI returned unreadable JSON");
      data = JSON.parse(m[0]);
    }
    return { data, usage: usageOf(model, r) };
  });
}

/** 768-dim unit vector for passage matching. */
export async function embed(env: Env, text: string): Promise<{ vector: number[]; model: string }> {
  return withChain(env, "embed", async (model) => {
    const r = await call(env, model, "embedContent", {
      content: { parts: [{ text }] },
      taskType: "SEMANTIC_SIMILARITY",
      outputDimensionality: 768,
    });
    return { vector: normalize(r.embedding.values as number[]), model };
  });
}

/** Text-to-speech. Returns 16-bit mono PCM (24 kHz) wrapped as WAV. */
export async function speak(env: Env, text: string, lang: string): Promise<{ wav: Uint8Array; usage: Usage }> {
  return withChain(env, "tts", async (model) => {
    const r = await call(env, model, "generateContent", {
      contents: [{ parts: [{ text: `Say this slowly and warmly, like a kind teacher talking to a 12-year-old (language: ${lang}):\n${text}` }] }],
      generationConfig: {
        responseModalities: ["AUDIO"],
        speechConfig: { voiceConfig: { prebuiltVoiceConfig: { voiceName: env.TTS_VOICE || "Kore" } } },
      },
    });
    const b64: string | undefined = r?.candidates?.[0]?.content?.parts?.find((p: any) => p.inlineData)?.inlineData?.data;
    if (!b64) throw new AiError(502, "TTS returned no audio");
    const pcm = new Uint8Array(Buffer.from(b64, "base64"));
    return { wav: pcmToWav(pcm, 24000), usage: usageOf(model, r) };
  });
}

export function normalize(v: number[]): number[] {
  const n = Math.hypot(...v) || 1;
  return v.map((x) => x / n);
}

function pcmToWav(pcm: Uint8Array, rate: number): Uint8Array {
  const out = new Uint8Array(44 + pcm.length);
  const dv = new DataView(out.buffer);
  const w = (o: number, s: string) => [...s].forEach((c, i) => dv.setUint8(o + i, c.charCodeAt(0)));
  w(0, "RIFF");
  dv.setUint32(4, 36 + pcm.length, true);
  w(8, "WAVE");
  w(12, "fmt ");
  dv.setUint32(16, 16, true);
  dv.setUint16(20, 1, true);
  dv.setUint16(22, 1, true);
  dv.setUint32(24, rate, true);
  dv.setUint32(28, rate * 2, true);
  dv.setUint16(32, 2, true);
  dv.setUint16(34, 16, true);
  w(36, "data");
  dv.setUint32(40, pcm.length, true);
  out.set(pcm, 44);
  return out;
}
