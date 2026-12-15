/* Scene renderer: draws one scene of the AI's JSON plan into an <svg>.
   Safe by design: only a fixed set of shapes is created with createElementNS, all words go in via
   textContent, numbers are numbers. Nothing from the plan is ever parsed as HTML or code.
   render(t) is a pure function of time, so any moment can be shown (used for review thumbnails). */

const NS = "http://www.w3.org/2000/svg";
const W = 960, H = 540;
let uid = 0;

const mk = (tag, attrs = {}, parent) => {
  const n = document.createElementNS(NS, tag);
  for (const [k, v] of Object.entries(attrs)) if (v !== undefined && v !== null) n.setAttribute(k, String(v));
  if (parent) parent.appendChild(n);
  return n;
};
const clamp01 = (v) => Math.max(0, Math.min(1, v));
const ease = (p) => (p < 0.5 ? 2 * p * p : 1 - (-2 * p + 2) ** 2 / 2);
const back = (p) => 1 + 2.2 * (p - 1) ** 3 + 1.2 * (p - 1) ** 2; // pop with a little overshoot
const DARK_BGS = new Set(["night", "space"]);

function rng(seed) {
  let s = seed >>> 0;
  return () => ((s = (s * 1664525 + 1013904223) >>> 0) / 2 ** 32);
}

function background(svg, defs, bg, p) {
  const g = mk("g", {}, svg);
  const grad = (id, stops, x2 = 0, y2 = 1) => {
    const lg = mk("linearGradient", { id, x1: 0, y1: 0, x2, y2 }, defs);
    stops.forEach(([o, c]) => mk("stop", { offset: o, "stop-color": c }, lg));
    return `url(#${id})`;
  };
  if (bg === "space" || bg === "night") {
    mk("rect", { width: W, height: H, fill: grad(p + "bg", bg === "space" ? [[0, "#020617"], [1, "#0b1533"]] : [[0, "#0b1026"], [1, "#25305a"]]) }, g);
    const r = rng(7);
    for (let i = 0; i < 70; i++) mk("circle", { cx: r() * W, cy: r() * H, r: r() * 1.6 + 0.3, fill: "#fff", opacity: 0.3 + r() * 0.6 }, g);
  } else if (bg === "sky") {
    mk("rect", { width: W, height: H, fill: grad(p + "bg", [[0, "#60c3f7"], [1, "#dff3ff"]]) }, g);
    mk("path", { d: `M0 ${H - 70} Q ${W / 3} ${H - 100} ${W / 2} ${H - 75} T ${W} ${H - 80} V ${H} H 0 Z`, fill: "#7ccf8a" }, g);
  } else if (bg === "soil") {
    mk("rect", { width: W, height: H * 0.45, fill: grad(p + "bg", [[0, "#7dd3fc"], [1, "#e0f2fe"]]) }, g);
    mk("rect", { y: H * 0.45, width: W, height: H * 0.55, fill: grad(p + "soil", [[0, "#a0703f"], [1, "#5b3a1e"]]) }, g);
    mk("rect", { y: H * 0.45 - 8, width: W, height: 14, fill: "#5fae4e" }, g);
  } else if (bg === "water") {
    mk("rect", { width: W, height: H * 0.4, fill: grad(p + "bg", [[0, "#7dd3fc"], [1, "#e0f2fe"]]) }, g);
    mk("rect", { y: H * 0.4, width: W, height: H * 0.6, fill: grad(p + "water", [[0, "#38bdf8"], [1, "#1e40af"]]) }, g);
  } else {
    mk("rect", { width: W, height: H, fill: "#f6f7fb" }, g);
  }
}

function drawShape(e, g, defs, p, darkBg) {
  const id = p + e.id.replace(/[^a-z0-9_-]/gi, "");
  const r = e.r ?? 40;
  const out = { sunRays: null, clip: null, line: null, marker: null };
  switch (e.kind) {
    case "sun": {
      const rg = mk("radialGradient", { id: id + "g" }, defs);
      mk("stop", { offset: 0, "stop-color": "#fff7c2" }, rg);
      mk("stop", { offset: 0.55, "stop-color": "#ffd23f" }, rg);
      mk("stop", { offset: 1, "stop-color": "#ff9f1c" }, rg);
      const halo = mk("radialGradient", { id: id + "h" }, defs);
      mk("stop", { offset: 0.6, "stop-color": "#ffd23f", "stop-opacity": 0.45 }, halo);
      mk("stop", { offset: 1, "stop-color": "#ffd23f", "stop-opacity": 0 }, halo);
      mk("circle", { cx: e.x, cy: e.y, r: r * 1.6, fill: `url(#${id}h)` }, g);
      const rays = mk("g", {}, g);
      for (let i = 0; i < 12; i++) {
        const a = (i / 12) * Math.PI * 2;
        mk("line", {
          x1: e.x + Math.cos(a) * r * 1.12, y1: e.y + Math.sin(a) * r * 1.12,
          x2: e.x + Math.cos(a) * r * 1.38, y2: e.y + Math.sin(a) * r * 1.38,
          stroke: "#ffc93c", "stroke-width": Math.max(2, r / 14), "stroke-linecap": "round",
        }, rays);
      }
      out.sunRays = rays;
      mk("circle", { cx: e.x, cy: e.y, r, fill: `url(#${id}g)` }, g);
      break;
    }
    case "earth": {
      const rg = mk("radialGradient", { id: id + "g", cx: 0.35, cy: 0.35 }, defs);
      mk("stop", { offset: 0, "stop-color": "#7cc6ff" }, rg);
      mk("stop", { offset: 1, "stop-color": "#1b5fb8" }, rg);
      const cp = mk("clipPath", { id: id + "c" }, defs);
      mk("circle", { cx: e.x, cy: e.y, r }, cp);
      mk("circle", { cx: e.x, cy: e.y, r: r + 4, fill: "none", stroke: "#9bd7ff", "stroke-opacity": 0.5, "stroke-width": 4 }, g);
      mk("circle", { cx: e.x, cy: e.y, r, fill: `url(#${id}g)` }, g);
      const land = mk("g", { "clip-path": `url(#${id}c)`, fill: "#4caf50" }, g);
      [[-0.35, -0.25, 0.42, 0.28, -20], [0.3, 0.15, 0.35, 0.45, 25], [-0.2, 0.5, 0.3, 0.16, 0]].forEach(([dx, dy, rx, ry, rot]) =>
        mk("ellipse", { cx: e.x + dx * r, cy: e.y + dy * r, rx: rx * r, ry: ry * r, transform: `rotate(${rot} ${e.x + dx * r} ${e.y + dy * r})` }, land),
      );
      break;
    }
    case "moon": {
      const rg = mk("radialGradient", { id: id + "g", cx: 0.35, cy: 0.35 }, defs);
      mk("stop", { offset: 0, "stop-color": "#f3f4f6" }, rg);
      mk("stop", { offset: 1, "stop-color": "#9ca3af" }, rg);
      mk("circle", { cx: e.x, cy: e.y, r, fill: `url(#${id}g)` }, g);
      [[-0.3, -0.2, 0.22], [0.3, 0.25, 0.16], [0.15, -0.4, 0.12]].forEach(([dx, dy, rr]) =>
        mk("circle", { cx: e.x + dx * r, cy: e.y + dy * r, r: rr * r, fill: "#9ca3af", opacity: 0.6 }, g),
      );
      break;
    }
    case "circle":
      mk("circle", { cx: e.x, cy: e.y, r, fill: e.fill ?? (e.stroke ? "none" : "#94a3b8"), stroke: e.stroke, "stroke-width": e.stroke ? 3 : undefined }, g);
      break;
    case "ellipse":
      mk("ellipse", {
        cx: e.x, cy: e.y, rx: (e.w ?? 120) / 2, ry: (e.h ?? 70) / 2,
        fill: e.fill ?? (e.stroke ? "none" : "#94a3b8"), stroke: e.stroke, "stroke-width": e.stroke ? 2.5 : undefined,
        "stroke-dasharray": e.stroke && !e.fill ? "8 8" : undefined,
      }, g);
      break;
    case "rect": {
      const w = e.w ?? 120, h = e.h ?? 70;
      mk("rect", { x: e.x - w / 2, y: e.y - h / 2, width: w, height: h, rx: Math.min(12, h / 4), fill: e.fill ?? "#94a3b8", stroke: e.stroke, "stroke-width": e.stroke ? 3 : undefined }, g);
      break;
    }
    case "line":
    case "arrow": {
      const color = e.stroke ?? e.fill ?? (darkBg ? "#ffe27a" : "#f59e0b");
      if (e.kind === "arrow") {
        const m = mk("marker", { id: id + "m", viewBox: "0 0 10 10", refX: 7, refY: 5, markerWidth: 5, markerHeight: 5, orient: "auto-start-reverse" }, defs);
        mk("path", { d: "M0 0 L10 5 L0 10 z", fill: color }, m);
        out.marker = `url(#${id}m)`;
      }
      out.line = mk("line", { x1: e.x, y1: e.y, x2: e.x2 ?? e.x + 120, y2: e.y2 ?? e.y, stroke: color, "stroke-width": 5, "stroke-linecap": "round", "marker-end": out.marker }, g);
      out.len = Math.hypot((e.x2 ?? e.x + 120) - e.x, (e.y2 ?? e.y) - e.y) || 1;
      break;
    }
    case "polygon": {
      const pts = e.points || [];
      const xs = pts.filter((_, i) => i % 2 === 0), ys = pts.filter((_, i) => i % 2 === 1);
      const cp = mk("clipPath", { id: id + "c" }, defs);
      out.clip = mk("rect", { x: Math.min(...xs), y: Math.min(...ys) - 2, width: 0, height: Math.max(...ys) - Math.min(...ys) + 4 }, cp);
      out.clipW = Math.max(...xs) - Math.min(...xs);
      const pg = mk("g", { "clip-path": `url(#${id}c)` }, g);
      const pairs = [];
      for (let i = 0; i + 1 < pts.length; i += 2) pairs.push(`${pts[i]},${pts[i + 1]}`);
      mk("polygon", { points: pairs.join(" "), fill: e.fill ?? "#334155", stroke: e.stroke }, pg);
      break;
    }
    case "text": {
      const t = mk("text", {
        x: e.x, y: e.y, "text-anchor": "middle", "dominant-baseline": "central", "font-size": e.size ?? 26, "font-weight": 700,
        fill: e.fill ?? (darkBg ? "#ffffff" : "#1f2350"),
      }, g);
      t.textContent = e.text || "";
      break;
    }
    case "label": {
      const size = e.size ?? 20;
      const pill = mk("rect", { fill: "#ffffff", stroke: e.stroke ?? "#7c5cff", "stroke-width": 2, opacity: 0.95 }, g);
      const t = mk("text", { x: e.x, y: e.y, "text-anchor": "middle", "dominant-baseline": "central", "font-size": size, "font-weight": 700, fill: e.fill ?? "#2b2350" }, g);
      t.textContent = e.text || "";
      let w = (e.text || "").length * size * 0.6;
      try {
        w = t.getComputedTextLength() || w;
      } catch {}
      const ph = size * 1.7;
      Object.entries({ x: e.x - w / 2 - 14, y: e.y - ph / 2, width: w + 28, height: ph, rx: ph / 2 }).forEach(([k, v]) => pill.setAttribute(k, v));
      break;
    }
    case "pie": {
      const n = Math.max(1, Math.min(12, e.parts ?? 4));
      const f = Math.max(0, Math.min(n, e.filled ?? 1));
      for (let i = 0; i < n; i++) {
        const a0 = -Math.PI / 2 + (i / n) * Math.PI * 2, a1 = -Math.PI / 2 + ((i + 1) / n) * Math.PI * 2;
        const d = n === 1
          ? `M ${e.x - r} ${e.y} a ${r} ${r} 0 1 0 ${2 * r} 0 a ${r} ${r} 0 1 0 ${-2 * r} 0`
          : `M ${e.x} ${e.y} L ${e.x + r * Math.cos(a0)} ${e.y + r * Math.sin(a0)} A ${r} ${r} 0 ${a1 - a0 > Math.PI ? 1 : 0} 1 ${e.x + r * Math.cos(a1)} ${e.y + r * Math.sin(a1)} Z`;
        mk("path", { d, fill: i < f ? (e.fill ?? "#ff8a3d") : "#ffffff", stroke: e.stroke ?? "#2b2350", "stroke-width": 3, "stroke-linejoin": "round" }, g);
      }
      break;
    }
    case "emoji": {
      const t = mk("text", { x: e.x, y: e.y, "text-anchor": "middle", "dominant-baseline": "central", "font-size": e.size ?? 64 }, g);
      t.textContent = e.text || "⭐";
      break;
    }
  }
  return out;
}

function sizeOf(e) {
  if (e.r) return e.r;
  if (e.kind === "emoji") return (e.size ?? 64) / 2;
  if (e.w || e.h) return Math.max(e.w ?? 0, e.h ?? 0) / 2;
  return 40;
}

/** Build one scene. Returns { render(t), end } where end = when the last animation finishes (s). */
export function buildScene(svg, scene, { showCaption = true } = {}) {
  svg.replaceChildren();
  svg.setAttribute("viewBox", `0 0 ${W} ${H}`);
  const p = "s" + uid++ + "_";
  const defs = mk("defs", {}, svg);
  background(svg, defs, scene.bg, p);
  const darkBg = DARK_BGS.has(scene.bg);

  const items = scene.elements.map((e) => {
    const outer = mk("g", {}, svg);
    const glow = mk("circle", { cx: e.x, cy: e.y, r: sizeOf(e) + 14, fill: "none", stroke: "#ffe066", "stroke-width": 8, opacity: 0 }, outer);
    const parts = drawShape(e, outer, defs, p, darkBg);
    const steps = scene.steps.filter((s) => s.target === e.id).sort((a, b) => a.at - b.at);
    return { e, outer, glow, parts, steps };
  });

  if (showCaption && scene.caption) {
    const cap = mk("g", {}, svg);
    const t = mk("text", { x: 34, y: 42, "font-size": 24, "font-weight": 800, fill: darkBg ? "#fff" : "#2b2350", "dominant-baseline": "central" }, cap);
    t.textContent = scene.caption;
    let w = scene.caption.length * 13;
    try {
      w = t.getComputedTextLength() || w;
    } catch {}
    cap.insertBefore(mk("rect", { x: 18, y: 20, width: w + 32, height: 44, rx: 22, fill: darkBg ? "#ffffff" : "#7c5cff", opacity: darkBg ? 0.14 : 0.12 }), t);
  }

  const end = Math.max(1, ...scene.steps.map((s) => s.at + s.dur));

  function render(t) {
    for (const it of items) {
      const { e, steps } = it;
      const base = e.opacity ?? 1;
      let x = e.x, y = e.y, rot = 0, scale = 1, pulse = 1, glow = 0;
      let op = e.hidden ? 0 : base;
      let draw = steps.some((s) => s.action === "draw") ? 0 : 1;
      if (steps.some((s) => s.action === "grow")) scale = 0;

      for (const s of steps) {
        if (t < s.at) continue;
        const raw = clamp01((t - s.at) / s.dur);
        const q = ease(raw);
        switch (s.action) {
          case "fade_in": op = base * q; break;
          case "fade_out": op = op * (1 - q); break;
          case "grow": scale = back(raw); if (e.hidden) op = base; break;
          case "move_to": x = x + ((s.x ?? x) - x) * q; y = y + ((s.y ?? y) - y) * q; break;
          case "orbit": {
            const cx = s.cx ?? W / 2, cy = s.cy ?? H / 2;
            const a0 = Math.atan2(y - cy, x - cx), d = Math.hypot(x - cx, y - cy);
            const a = a0 + ((s.angle ?? 360) * Math.PI / 180) * raw;
            x = cx + Math.cos(a) * d; y = cy + Math.sin(a) * d;
            break;
          }
          case "rotate": rot += (s.angle ?? 90) * q; break;
          case "pulse": if (raw < 1) pulse = 1 + 0.12 * Math.abs(Math.sin(raw * Math.PI * 2)); break;
          case "draw": draw = q; break;
          case "highlight": if (raw < 1) glow = Math.sin(raw * Math.PI); break;
        }
      }

      const k = scale * pulse;
      it.outer.setAttribute("transform", `translate(${x} ${y}) rotate(${rot}) scale(${Math.max(0, k)}) translate(${-e.x} ${-e.y})`);
      it.outer.setAttribute("opacity", Math.max(0, Math.min(1, op)));
      it.glow.setAttribute("opacity", glow);
      const P = it.parts;
      if (P.sunRays) P.sunRays.setAttribute("transform", `rotate(${(t * 12) % 360} ${e.x} ${e.y})`);
      if (P.line) {
        P.line.setAttribute("stroke-dasharray", P.len);
        P.line.setAttribute("stroke-dashoffset", P.len * (1 - draw));
        if (P.marker) P.line.setAttribute("marker-end", draw > 0.97 ? P.marker : "none");
      }
      if (P.clip) P.clip.setAttribute("width", P.clipW * draw + 4);
    }
  }
  render(0);
  return { render, end };
}
