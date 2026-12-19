// Counter display for a projector: no buttons. Everything big comes from the display state
// (`display` in /counter/events, the same object as GET /api/display); the Signals panel
// shows the gate's own beacons and events for debugging.

const $ = (id) => document.getElementById(id);
const RSSI_MIN = -100;
const RSSI_MAX = -35;

const pct = (dbm) =>
  Math.max(0, Math.min(100, ((dbm - RSSI_MIN) / (RSSI_MAX - RSSI_MIN)) * 100));
const clock = (ms) =>
  new Date(ms).toLocaleTimeString("en-GB", {
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
  });

/** "#3" and, for a pretend person, a small "(sim)". */
function number(el, t) {
  el.replaceChildren(t ? `#${t.label}` : "–");
  if (t?.sim) {
    const s = document.createElement("small");
    s.className = "sim";
    s.textContent = "(sim)";
    el.append(s);
  }
}

function nowLine(d) {
  const n = d.now;
  if (!n) return d.room ? "Nobody called" : "";
  return n.status === "checked_in"
    ? `checked in ${n.time}`
    : "called, not here yet";
}

function nextLine(d) {
  const n = d.next;
  if (!n) return d.room ? "Nobody waiting" : "";
  if (n.status === "come_now") return `on the way · come-now sent ${n.time}`;
  if (n.status === "at_door") return "at the door";
  return "waiting";
}

function renderDisplay(d, hasToken) {
  $("rehearsal").hidden = d.mode !== "rehearsal";
  document.body.classList.toggle("is-rehearsal", d.mode === "rehearsal");
  $("room").textContent = d.room ?? "QPeer counter";
  number($("now-num"), d.now);
  number($("next-num"), d.next);
  $("now-line").textContent = d.room
    ? nowLine(d)
    : hasToken
      ? "Waiting for QPeer…"
      : "No receiver token: run stage.ts prepare (BLE_DEMO.md).";
  $("next-line").textContent = nextLine(d);
  $("next-line").classList.toggle("go", d.next?.status === "come_now");

  const ol = $("events");
  ol.replaceChildren();
  if (!d.events.length) {
    const li = document.createElement("li");
    li.className = "dim";
    li.textContent = "Nothing yet";
    ol.append(li);
  }
  for (const e of d.events) {
    const li = document.createElement("li");
    const t = document.createElement("time");
    t.textContent = e.time ?? "";
    li.append(t, ` ${e.text}`);
    if (e.sim) {
      const s = document.createElement("small");
      s.className = "sim";
      s.textContent = "(sim)";
      li.append(s);
    }
    ol.append(li);
  }
  drawOled($("oled"), d.oled);
}

function answer(e) {
  if (e.status === "sending") return "sending…";
  if (e.status === "no token") return "not sent (no receiver token)";
  if (e.status === "offline") return "offline: QPeer not reached";
  if (e.status !== 200) return `${e.status} ${e.outcome || ""}`.trim();
  const parts = [e.outcome ? e.outcome.replace("_", " ") : "ok"];
  if (e.label && e.outcome !== "served") parts[0] += ` #${e.label}`;
  if (e.served?.length)
    parts.push(`served ${e.served.map((x) => `#${x}`).join(", ")}`);
  if (e.called) parts.push(`called #${e.called}`);
  return parts.join(" · ");
}

function cell(text, cls) {
  const td = document.createElement("td");
  td.textContent = text;
  if (cls) td.className = cls;
  return td;
}

function renderSignals(s) {
  const ul = $("beacons");
  ul.replaceChildren();
  if (!s.beacons.length) {
    const li = document.createElement("li");
    li.className = "dim";
    li.textContent = "No QPeer beacon heard yet.";
    ul.append(li);
  }
  for (const b of s.beacons) {
    const li = document.createElement("li");
    const id = document.createElement("span");
    id.className = "id";
    id.textContent = b.beaconId;
    const bar = document.createElement("span");
    bar.className = "bar";
    bar.setAttribute("role", "img");
    bar.setAttribute("aria-label", `Signal ${b.rssi ?? "none"} dBm`);
    const fill = document.createElement("i");
    fill.style.width = `${b.rssi === null || b.state === "gone" ? 0 : pct(b.rssi)}%`;
    bar.append(fill);
    for (const t of [s.thresholds.enterDbm, s.thresholds.exitDbm]) {
      const m = document.createElement("b");
      m.style.left = `${pct(t)}%`;
      bar.append(m);
    }
    const val = document.createElement("span");
    val.className = "dim";
    val.textContent =
      b.rssi === null || b.state === "gone" ? "–" : `${Math.round(b.rssi)} dBm`;
    const st = document.createElement("span");
    st.className = `st ${b.state}`;
    st.textContent = b.state;
    li.append(id, bar, val, st);
    ul.append(li);
  }
  const t = s.thresholds;
  $("thresholds").textContent =
    `Near above ${t.enterDbm} dBm for ${t.enterHoldS} s · gone below ${t.exitDbm} dBm or unheard for ${t.leaveS} s` +
    (t.demoMode ? " (demo mode)" : "");

  if (!s.events.length) return;
  const body = $("log");
  body.replaceChildren();
  for (const e of s.events.slice(0, 12)) {
    const tr = document.createElement("tr");
    const ok = e.status === 200 || e.status === "sending";
    tr.append(
      cell(clock(e.at)),
      cell(e.beaconId, "mono"),
      cell(e.type),
      cell(e.rssi === null ? "–" : `${e.rssi} dBm`),
      cell(answer(e), ok ? "" : "bad"),
    );
    body.append(tr);
  }
}

function render(s) {
  const sc = s.scanner;
  const scan = sc.error
    ? `scanner error: ${sc.error}`
    : `${sc.state}${sc.mode ? ` (${sc.mode})` : ""}`;
  const link = s.display.online
    ? "QPeer live"
    : s.hasToken
      ? "QPeer not reached"
      : "no receiver token";
  $("meta").textContent = `${link} · ${scan}`;
  $("meta").classList.toggle("bad", !s.display.online);
  renderDisplay(s.display, s.hasToken);
  renderSignals(s);
}

function connect() {
  const es = new EventSource("/counter/events");
  es.onmessage = (m) => render(JSON.parse(m.data));
  es.onerror = () => {
    $("meta").textContent = "Dashboard not reachable, retrying…";
    $("meta").classList.add("bad");
  };
}

connect();
