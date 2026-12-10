// Crowd counter dashboard: 4 MJPEG tiles; live numbers arrive over SSE (/events).

const WORD = { quiet: "Quiet", busy: "Busy", packed: "Packed" };
const HISTORY_MS = 180_000;
const grid = document.getElementById("grid");
const template = document.getElementById("tile");
const tiles = new Map(); // id -> { el, data }
let lastServerTime = Date.now();
let clockOffset = 0; // server time - page time

function ago(ms) {
  const s = Math.max(0, Math.round((Date.now() + clockOffset - ms) / 1000));
  if (s < 60) return `${s} s ago`;
  return `${Math.floor(s / 60)} min ago`;
}

// A wait in minutes in the app's words: "~32 min", "~1 h 5 min", "< 1 min".
function minutesText(min) {
  const m = Math.round(Math.max(0, min));
  if (m <= 0) return "< 1 min";
  if (m < 60) return `~${m} min`;
  const h = Math.floor(m / 60);
  return m % 60 ? `~${h} h ${m % 60} min` : `~${h} h`;
}

function sentText(t) {
  const p = t.lastPost;
  if (!t.hasToken) return "No token: counting only";
  if (!p) return "Not sent yet";
  if (p.status === 200) return `sent to QPeer · ${ago(p.at)}`;
  if (p.status === "offline") return `QPeer not reachable · ${ago(p.at)}`;
  if (p.status === 401) return "Token refused (401): run the crowd seed again";
  if (p.status === 429) return `Too fast (429) · ${ago(p.at)}`;
  return `QPeer answered ${p.status} · ${ago(p.at)}`;
}

function makeTile(t) {
  const el = template.content.firstElementChild.cloneNode(true);
  el.querySelector("img").src = `/stream/${t.id}`;
  el.querySelector("img").alt = `Live counting: ${t.business}`;
  el.querySelector(".name").textContent = t.business;
  const select = el.querySelector("select");
  const form = el.querySelector(".cam");
  const input = form.querySelector("input");
  const err = el.querySelector(".err");
  select.addEventListener("change", () => {
    err.textContent = "";
    if (select.value === "camera") {
      form.hidden = false;
      input.focus();
    } else {
      form.hidden = true;
      setSource(t.id, { kind: "file" }, err);
    }
  });
  form.addEventListener("submit", (e) => {
    e.preventDefault();
    setSource(t.id, { kind: "camera", url: input.value.trim() }, err);
  });
  grid.append(el);
  return { el, data: t };
}

async function setSource(id, body, err) {
  try {
    const res = await fetch(`/api/tiles/${id}/source`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });
    if (!res.ok) {
      const data = await res.json().catch(() => null);
      err.textContent = data?.detail || `Could not switch (${res.status})`;
    }
  } catch {
    err.textContent = "Could not reach the dashboard server.";
  }
}

function drawSpark(canvas, history) {
  const dpr = window.devicePixelRatio || 1;
  const w = canvas.clientWidth;
  const h = canvas.clientHeight;
  if (canvas.width !== Math.round(w * dpr)) {
    canvas.width = Math.round(w * dpr);
    canvas.height = Math.round(h * dpr);
  }
  const ctx = canvas.getContext("2d");
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.clearRect(0, 0, w, h);
  if (history.length < 2) return;
  const now = lastServerTime;
  const max = Math.max(4, ...history.map((p) => p[1]));
  const x = (t) => w - ((now - t) / HISTORY_MS) * w;
  const y = (v) => h - 3 - (v / max) * (h - 6);
  ctx.strokeStyle = "#2a2d31";
  ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.moveTo(0, h - 0.5);
  ctx.lineTo(w, h - 0.5);
  ctx.stroke();
  ctx.strokeStyle = "#ecedee";
  ctx.lineWidth = 1.5;
  ctx.lineJoin = "round";
  ctx.beginPath();
  history.forEach(([t, v], i) => {
    if (i === 0) ctx.moveTo(x(t), y(v));
    else ctx.lineTo(x(t), y(v));
  });
  ctx.stroke();
}

function paintTile(entry) {
  const { el, data: t } = entry;
  el.querySelector(".n").textContent = t.count ?? "–";
  // QPeer's own answer to the last post: the level and wait the app shows.
  const chip = el.querySelector(".chip");
  if (t.level && WORD[t.level]) {
    chip.hidden = false;
    chip.className = `chip ${t.level}`;
    chip.textContent =
      t.waitMin == null
        ? WORD[t.level]
        : `${WORD[t.level]} · ${minutesText(t.waitMin)}`;
    const from =
      t.waitSource === "crowd"
        ? "estimated from crowd"
        : "the queue's own wait is longer";
    chip.title =
      `QPeer's answer for ${t.sentCount} people: ${from}` +
      (t.crowdWaitMin == null ? "" : ` (crowd ${minutesText(t.crowdWaitMin)})`);
  } else {
    chip.hidden = true;
  }
  el.querySelector(".sent").textContent = sentText(t);
  const state = el.querySelector(".state");
  const src = t.source;
  const label = src.kind === "file" ? src.label : `Camera · ${src.state}`;
  state.hidden = src.kind === "file" && src.state === "live";
  state.textContent = label;
  const select = el.querySelector("select");
  if (document.activeElement !== select && select.value !== src.kind) {
    select.value = src.kind;
    el.querySelector(".cam").hidden = src.kind !== "camera";
  }
  drawSpark(el.querySelector(".spark"), t.history);
}

function onEvent(payload) {
  lastServerTime = payload.serverTime;
  clockOffset = payload.serverTime - Date.now();
  for (const t of payload.tiles) {
    let entry = tiles.get(t.id);
    if (!entry) {
      entry = makeTile(t);
      tiles.set(t.id, entry);
    }
    entry.data = t;
    paintTile(entry);
  }
  const modes = payload.tiles.map((t) => t.mode);
  const tiled = modes.filter((m) => m === "tiled").length;
  document.getElementById("meta").textContent =
    `Posting to ${payload.api ?? "nobody (no .env.demo)"} · YOLOX-tiny on the CPU every 2 s · ${tiled} tiled, ${modes.length - tiled} whole frame`;
  document.getElementById("cpu").textContent =
    payload.cpu == null ? "" : `Dashboard CPU ${payload.cpu} % of this machine`;
}

const events = new EventSource("/events");
events.onmessage = (e) => onEvent(JSON.parse(e.data));
events.onerror = () => {
  document.getElementById("meta").textContent =
    "Dashboard server not reachable. Retrying…";
};

// "3 s ago" keeps counting between events.
setInterval(() => {
  for (const entry of tiles.values()) {
    entry.el.querySelector(".sent").textContent = sentText(entry.data);
  }
}, 1000);
