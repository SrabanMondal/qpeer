// Bluetooth gate page: live state from /counter/events (server-sent events, every 0.5 s).

const $ = (id) => document.getElementById(id);
const RSSI_MIN = -100;
const RSSI_MAX = -35;
let last = null;
let offset = 0; // dashboard clock minus this browser's clock

const pct = (dbm) =>
  Math.max(0, Math.min(100, ((dbm - RSSI_MIN) / (RSSI_MAX - RSSI_MIN)) * 100));
const clock = (ms) =>
  new Date(ms).toLocaleTimeString("en-IN", {
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
  });
const now = () => Date.now() + offset;

function ago(ms) {
  const s = Math.max(0, Math.round((now() - ms) / 1000));
  if (s < 60) return `${s} s`;
  return `${Math.floor(s / 60)} min ${s % 60} s`;
}

function mmss(ms) {
  const s = Math.max(0, Math.ceil(ms / 1000));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
}

function label(t) {
  return t ? `#${t.label}` : "–";
}

function cell(text, cls) {
  const td = document.createElement("td");
  td.textContent = text;
  if (cls) td.className = cls;
  return td;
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

function renderRoom(room) {
  if (!room) {
    $("cur-label").textContent = "–";
    $("cur-name").textContent = "";
    $("cur-since").textContent = last?.hasToken
      ? "Waiting for QPeer…"
      : "No receiver token: run the BLE seed (BLE_DEMO.md).";
    return;
  }
  $("room").textContent = room.roomName;
  const cur = room.current;
  $("cur-label").textContent = label(cur);
  $("cur-name").textContent = cur?.name ? cur.name : "";
  $("cur-since").textContent = !cur
    ? room.status === "closed"
      ? "The queue is closed"
      : "Nobody called"
    : cur.arrivedAt
      ? `At the counter for ${ago(cur.arrivedAt)} (ticket checked)`
      : `Called ${ago(cur.calledAt)} ago, not at the door yet`;
  const nx = room.next;
  $("next-label").textContent = label(nx);
  $("next-name").textContent = nx?.name ? nx.name : "";
  $("next-note").textContent = !nx
    ? "Nobody waiting"
    : [
        nx.comeNowAt
          ? `"Come to the door now" sent at ${clock(nx.comeNowAt)}`
          : null,
        nx.hereAt ? "here, waiting near the door" : null,
        room.autoNext
          ? "called automatically when the counter is free"
          : "staff call them (auto-next off)",
      ]
        .filter(Boolean)
        .join(" · ");
  const ec = room.earlyCall;
  const early = $("early");
  early.className = "early";
  if (!ec) {
    early.textContent = cur?.arrivedAt
      ? "–"
      : "Starts when someone is at the counter";
    $("early-note").textContent =
      `At 20% of ${Math.round(room.perPersonMs / 60000)} min a person`;
  } else if (ec.sentAt) {
    early.className = "early sent";
    early.textContent = ec.sentTo
      ? `Sent to #${ec.sentTo}`
      : "Due, nobody waiting";
    $("early-note").textContent =
      `at ${clock(ec.sentAt)} · ${Math.round((ec.sentAt - (ec.dueAt - 0.2 * room.perPersonMs)) / 1000)} s after #${ec.forLabel} arrived`;
  } else {
    early.textContent = `In ${mmss(ec.dueAt - now())}`;
    $("early-note").textContent =
      `"Come to the door now" to the next person, 20% into #${ec.forLabel}'s ~${Math.round(room.perPersonMs / 60000)} min`;
  }
}

function renderBeacons(s) {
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
}

function renderEvents(s) {
  const body = $("events");
  if (!s.events.length) return;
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

function render() {
  const s = last;
  if (!s) return;
  const sc = s.scanner;
  const scan = sc.error
    ? `scanner error: ${sc.error}`
    : `${sc.state}${sc.mode ? ` (${sc.mode})` : ""}`;
  $("meta").textContent =
    `${scan} · ${s.hasToken ? "receiver token set" : "no receiver token"}`;
  renderRoom(s.room);
  renderBeacons(s);
  renderEvents(s);
}

function connect() {
  const es = new EventSource("/counter/events");
  es.onmessage = (m) => {
    last = JSON.parse(m.data);
    offset = last.serverTime - Date.now();
    render();
  };
  es.onerror = () => {
    $("meta").textContent = "Dashboard not reachable, retrying…";
  };
}

connect();
// Countdowns tick between updates.
setInterval(render, 250);
