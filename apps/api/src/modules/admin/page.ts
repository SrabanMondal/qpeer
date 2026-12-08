/**
 * The admin page (pilot, owner 2026-12-07; Google sign-in 2026-12-08;
 * redesign 2026-12-08): a static HTML shell with no data and one small
 * vanilla JS module. It signs in with Google through the Firebase Web SDK
 * (ES modules from www.gstatic.com, pinned below), then reads and writes
 * `/admin/api/*` with the ID token as `Authorization: Bearer`. The Firebase
 * web config comes in a `<script type="application/json">` block.
 *
 * Look: QPeer's own tool, restrained like a Linear/Stripe dashboard. Mukta
 * for UI text, Fraunces only for page titles (both from Google Fonts, as on
 * the product site), an 8 px grid, subtle borders, green #0A7D4F for
 * approve/positive, amber for pending, red for reject. Overview tiles, a
 * filterable list, a detail drawer with the actions. No alert/prompt/
 * confirm (in-app browsers block them, phone check 2026-12-08): reject asks
 * for its reason inline, Back to pending asks "are you sure" inline, and
 * every action re-fetches the list. Every value from the server goes in
 * with `textContent`, never as HTML. Script and style carry the per-request
 * CSP nonce.
 */

import { VERIFICATION_NOTE_MAX } from "@qpeer/shared";
import { ADMIN_ICON } from "./icon";

/** Firebase Web SDK version loaded from the CDN (latest on 2026-12-08). */
export const FIREBASE_SDK_VERSION = "13.4.0";

/** Google Fonts stylesheet origin (fonts themselves: fonts.gstatic.com). */
export const FONT_CSS_ORIGIN = "https://fonts.googleapis.com";

/** OpenStreetMap's embeddable map (no key), framed in the detail drawer. */
export const MAP_EMBED_ORIGIN = "https://www.openstreetmap.org";

const FONTS_HREF = `${FONT_CSS_ORIGIN}/css2?family=Fraunces:opsz,wght@9..144,600&amp;family=Mukta:wght@400;500;600;700&amp;display=swap`;

/** Public Firebase web config for the page (from Worker vars). */
export interface AdminWebConfig {
  apiKey: string;
  authDomain: string;
  projectId: string;
  appId?: string;
}

const STYLE = `
:root {
  --bg:#F7F8F9; --surface:#FFFFFF; --hover:#F3F4F5; --line:#E6E8EB; --line2:#D5D8DC;
  --ink:#111315; --muted:#5C6166;
  --green:#0A7D4F; --greenSoft:#E3F3EB; --amber:#8A5300; --amberSoft:#FFF1DA;
  --red:#B3261E; --redSoft:#FCE8E6;
  --r:8px; --shadow:0 1px 2px rgba(17,19,21,.06);
  --ui: Mukta, system-ui, -apple-system, "Segoe UI", Roboto, sans-serif;
  --title: Fraunces, Georgia, "Times New Roman", serif;
}
* { box-sizing:border-box; }
html, body { margin:0; }
body { background:var(--bg); color:var(--ink); font:15px/1.5 var(--ui); -webkit-font-smoothing:antialiased; }
button, input, textarea { font:inherit; color:inherit; }
a { color:var(--ink); }
:focus-visible { outline:2px solid var(--ink); outline-offset:2px; border-radius:4px; }
[hidden] { display:none !important; }
.sr { position:absolute; width:1px; height:1px; overflow:hidden; clip:rect(0 0 0 0); white-space:nowrap; }

/* Top bar */
.top { position:sticky; top:0; z-index:20; background:var(--surface); border-bottom:1px solid var(--line); }
.top-in { max-width:1280px; margin:0 auto; height:56px; padding:0 24px; display:flex; align-items:center; gap:24px; }
.brand { display:flex; align-items:center; gap:8px; font-weight:700; font-size:16px; letter-spacing:-.01em; }
.brand img { width:28px; height:28px; border-radius:6px; }
.views { display:flex; gap:4px; height:100%; }
.views button { border:0; background:none; padding:0 12px; height:100%; cursor:pointer; color:var(--muted);
  font-weight:500; border-bottom:2px solid transparent; }
.views button:hover { color:var(--ink); }
.views button[aria-current="page"] { color:var(--ink); border-bottom-color:var(--ink); }
.account { margin-left:auto; position:relative; }
.avatar { width:32px; height:32px; border-radius:50%; border:1px solid var(--line2); background:var(--ink); color:#fff;
  font-weight:600; font-size:14px; cursor:pointer; display:grid; place-items:center; padding:0; }
.menu { position:absolute; right:0; top:40px; min-width:240px; background:var(--surface); border:1px solid var(--line);
  border-radius:var(--r); box-shadow:0 8px 24px rgba(17,19,21,.12); padding:8px; }
.menu .email { padding:8px; color:var(--muted); font-size:13px; border-bottom:1px solid var(--line); margin-bottom:4px;
  overflow:hidden; text-overflow:ellipsis; white-space:nowrap; }
.menu button { width:100%; text-align:left; border:0; background:none; padding:8px; border-radius:6px; cursor:pointer; }
.menu button:hover { background:var(--hover); }

/* Page */
.wrap { max-width:1280px; margin:0 auto; padding:32px 24px 64px; }
.head { display:flex; align-items:flex-end; justify-content:space-between; gap:16px; margin-bottom:24px; }
h1 { font-family:var(--title); font-weight:600; font-size:28px; line-height:1.15; letter-spacing:-.01em; margin:0; }
.head p { margin:4px 0 0; color:var(--muted); }

/* Tiles */
.tiles { display:grid; grid-template-columns:repeat(5, minmax(0,1fr)); gap:16px; margin-bottom:24px; }
.tile { text-align:left; background:var(--surface); border:1px solid var(--line); border-radius:var(--r); padding:16px;
  cursor:pointer; box-shadow:var(--shadow); display:flex; flex-direction:column; gap:4px; min-height:104px; }
.tile:hover { border-color:var(--line2); }
.tile[aria-pressed="true"] { border-color:var(--ink); box-shadow:inset 0 0 0 1px var(--ink); }
.tile .k { color:var(--muted); font-size:13px; font-weight:500; display:flex; align-items:center; gap:8px; }
.tile .v { font-size:28px; font-weight:600; line-height:1.1; font-variant-numeric:tabular-nums; }
.tile .s { color:var(--muted); font-size:13px; }
.dot { width:8px; height:8px; border-radius:50%; background:var(--line2); flex:none; }
.dot.pending { background:#D28A00; } .dot.verified { background:var(--green); } .dot.rejected { background:var(--red); }
.dot.changed { background:var(--ink); }

/* Toolbar */
.toolbar { display:flex; align-items:center; gap:16px; margin-bottom:16px; flex-wrap:wrap; }
.seg { display:inline-flex; background:var(--surface); border:1px solid var(--line); border-radius:var(--r); padding:2px; }
.seg button { border:0; background:none; padding:4px 12px; border-radius:6px; cursor:pointer; color:var(--muted);
  font-weight:500; font-size:14px; white-space:nowrap; }
.seg button:hover { color:var(--ink); }
.seg button[aria-pressed="true"] { background:var(--ink); color:#fff; }
.seg .n { font-variant-numeric:tabular-nums; opacity:.75; margin-left:4px; }
.search { margin-left:auto; position:relative; width:280px; max-width:100%; }
.search input { width:100%; height:36px; border:1px solid var(--line2); border-radius:var(--r); background:var(--surface);
  padding:0 12px 0 32px; font-size:14px; }
.search svg { position:absolute; left:10px; top:10px; color:var(--muted); }
.btn { display:inline-flex; align-items:center; justify-content:center; gap:8px; height:36px; padding:0 16px;
  border-radius:var(--r); border:1px solid var(--line2); background:var(--surface); cursor:pointer; font-weight:600;
  font-size:14px; white-space:nowrap; text-decoration:none; }
.btn:hover { background:var(--hover); }
.btn.go { background:var(--green); border-color:var(--green); color:#fff; }
.btn.go:hover { background:#086A43; }
.btn.ink { background:var(--ink); border-color:var(--ink); color:#fff; }
.btn.ink:hover { background:#2A2D30; }
.btn.bad { color:var(--red); }
.btn.bad-solid { background:var(--red); border-color:var(--red); color:#fff; }
.btn:disabled { opacity:.5; cursor:default; }

/* Table */
.card { background:var(--surface); border:1px solid var(--line); border-radius:var(--r); box-shadow:var(--shadow); overflow:hidden; }
table { border-collapse:collapse; width:100%; font-size:14px; }
th { text-align:left; font-weight:500; color:var(--muted); font-size:13px; padding:8px 16px; background:var(--bg);
  border-bottom:1px solid var(--line); white-space:nowrap; }
td { padding:12px 16px; border-bottom:1px solid var(--line); vertical-align:middle; }
tbody tr:last-child td { border-bottom:0; }
tr.click { cursor:pointer; }
tr.click:hover td { background:var(--hover); }
tr.open td { background:var(--hover); }
.name { border:0; background:none; padding:0; font-weight:600; font-size:15px; cursor:pointer; text-align:left; }
.cell2 { color:var(--muted); font-size:13px; }
.chip { display:inline-block; font-size:12px; color:var(--muted); border:1px solid var(--line); border-radius:999px;
  padding:0 8px; margin-top:2px; }
.num { text-align:right; font-variant-numeric:tabular-nums; }
.pill { display:inline-flex; align-items:center; gap:6px; font-size:12px; font-weight:600; border-radius:999px; padding:2px 10px; white-space:nowrap; }
.pill.pending { background:var(--amberSoft); color:var(--amber); }
.pill.verified { background:var(--greenSoft); color:var(--green); }
.pill.rejected { background:var(--redSoft); color:var(--red); }
.pill.changed, .pill.person { background:var(--hover); color:var(--ink); border:1px solid var(--line); }
.pill.business { background:var(--greenSoft); color:var(--green); }
.narrow { display:none; }
.ell { max-width:220px; overflow:hidden; text-overflow:ellipsis; white-space:nowrap; }

/* States */
.empty { padding:48px 24px; text-align:center; }
.empty h2 { font-size:16px; margin:0 0 4px; font-weight:600; }
.empty p { margin:0; color:var(--muted); }
.banner { display:flex; align-items:center; gap:16px; background:var(--redSoft); color:var(--red); border-radius:var(--r);
  padding:12px 16px; margin-bottom:16px; }
.banner .btn { margin-left:auto; }
.sk { height:12px; border-radius:6px; background:linear-gradient(90deg, #EEF0F2 25%, #F6F7F8 50%, #EEF0F2 75%);
  background-size:200% 100%; animation:sk 1.2s linear infinite; }
.sk.w20 { width:20%; } .sk.w30 { width:30%; } .sk.w40 { width:40%; } .sk.w50 { width:50%; } .sk.w60 { width:60%; }
.strong { font-weight:600; }
@keyframes sk { from { background-position:200% 0; } to { background-position:-200% 0; } }
@media (prefers-reduced-motion: reduce) { .sk { animation:none; } .drawer { transition:none !important; } }
.pager { display:flex; align-items:center; justify-content:space-between; padding:12px 16px; border-top:1px solid var(--line);
  color:var(--muted); font-size:13px; }
.pager div { display:flex; gap:8px; }

/* Drawer */
.scrim { position:fixed; inset:0; background:rgba(17,19,21,.32); z-index:30; }
.drawer { position:fixed; top:0; right:0; bottom:0; width:min(520px, 100vw); background:var(--surface); z-index:31;
  display:flex; flex-direction:column; box-shadow:-8px 0 32px rgba(17,19,21,.16); }
.d-head { display:flex; align-items:flex-start; gap:16px; padding:24px 24px 16px; border-bottom:1px solid var(--line); }
.d-head h2 { font-family:var(--title); font-weight:600; font-size:22px; line-height:1.2; margin:0 0 8px; }
.x { margin-left:auto; width:32px; height:32px; border-radius:6px; border:1px solid var(--line); background:none;
  cursor:pointer; flex:none; display:grid; place-items:center; }
.x:hover { background:var(--hover); }
.d-body { flex:1; overflow:auto; padding:8px 24px 24px; }
.d-sec { padding:16px 0; border-bottom:1px solid var(--line); }
.d-sec:last-child { border-bottom:0; }
.d-sec h3 { font-size:13px; font-weight:600; color:var(--muted); margin:0 0 8px; text-transform:uppercase; letter-spacing:.06em; }
dl { display:grid; grid-template-columns:120px 1fr; gap:8px 16px; margin:0; font-size:14px; }
dt { color:var(--muted); }
dd { margin:0; overflow-wrap:anywhere; }
.map { width:100%; height:200px; border:1px solid var(--line); border-radius:var(--r); display:block; margin-bottom:8px; background:var(--bg); }
.change { padding:8px 0; font-size:14px; }
.change + .change { border-top:1px dashed var(--line); }
.change .f { font-weight:600; }
.change .t { color:var(--muted); font-size:12px; margin-left:8px; }
.ov { display:grid; grid-template-columns:48px 1fr; gap:2px 8px; margin-top:4px; }
.ov span:nth-child(odd) { color:var(--muted); font-size:12px; padding-top:2px; }
.ov .old { text-decoration:line-through; color:var(--muted); }
.note { background:var(--bg); border-radius:var(--r); padding:8px 12px; font-size:14px; margin-top:8px; }
.d-foot { border-top:1px solid var(--line); padding:16px 24px; background:var(--surface); }
.d-foot .row { display:flex; gap:8px; flex-wrap:wrap; }
.ask label, .ask p { display:block; font-size:14px; margin:0 0 8px; }
.ask textarea { width:100%; min-height:72px; border:1px solid var(--line2); border-radius:var(--r); padding:8px 12px;
  font-size:14px; resize:vertical; }
.ask .meta { display:flex; justify-content:space-between; font-size:12px; color:var(--muted); margin:4px 0 12px; }
.ask .err { color:var(--red); }

/* Toast */
.toast { position:fixed; left:24px; bottom:24px; z-index:40; background:var(--ink); color:#fff; border-radius:var(--r);
  padding:12px 16px; font-size:14px; box-shadow:0 8px 24px rgba(17,19,21,.2); display:flex; align-items:center; gap:8px; max-width:420px; }
.toast .dot { background:#3DDC97; }
.toast.bad .dot { background:#FF8A80; }

/* Sign-in gate */
.gate { max-width:400px; margin:96px auto; padding:32px; background:var(--surface); border:1px solid var(--line);
  border-radius:12px; text-align:center; box-shadow:var(--shadow); }
.gate img { width:48px; height:48px; border-radius:10px; }
.gate h1 { margin:16px 0 8px; }
.gate p { color:var(--muted); margin:0 0 24px; }
.gate .err { color:var(--red); margin:16px 0 0; min-height:1.5em; }
.google { width:100%; height:44px; }

@media (max-width: 960px) {
  .tiles { grid-template-columns:repeat(3, minmax(0,1fr)); }
  .c-area, .c-queues { display:none; }
}
@media (max-width: 720px) {
  .top-in { padding:0 16px; gap:12px; }
  .brand span { display:none; }
  .wrap { padding:24px 16px 48px; }
  h1 { font-size:24px; }
  .tiles { grid-template-columns:repeat(2, minmax(0,1fr)); gap:8px; }
  .tiles .tile:last-child { grid-column:span 2; }
  .tile { min-height:0; padding:12px; }
  .tile .v { font-size:22px; }
  .seg { width:100%; overflow-x:auto; }
  .search { width:100%; margin-left:0; }
  thead { display:none; }
  tbody tr { display:flex; align-items:flex-start; gap:8px; padding:12px 16px; border-bottom:1px solid var(--line); }
  tbody tr:last-child { border-bottom:0; }
  td { display:none; padding:0; border:0; }
  td.keep { display:block; }
  td.keep:first-child { flex:1; min-width:0; }
  .narrow { display:block; }
  .ell { max-width:none; white-space:normal; }
  .toast { left:16px; right:16px; bottom:16px; }
  .d-head, .d-body, .d-foot { padding-left:16px; padding-right:16px; }
  dl { grid-template-columns:96px 1fr; }
  .gate { margin:48px 16px; }
}
`;

const SDK = `https://www.gstatic.com/firebasejs/${FIREBASE_SDK_VERSION}`;

const SCRIPT = `
import { initializeApp } from "${SDK}/firebase-app.js";
import { getAuth, GoogleAuthProvider, onAuthStateChanged, signInWithPopup, signInWithRedirect,
  getRedirectResult, signOut } from "${SDK}/firebase-auth.js";

const $ = (s) => document.querySelector(s);
const el = (tag, props, ...kids) => {
  const n = document.createElement(tag);
  if (props) for (const [k, v] of Object.entries(props)) {
    if (v === undefined || v === null || v === false) continue;
    if (k === "class") n.className = v; else if (k === "text") n.textContent = v;
    else if (k.startsWith("on")) n.addEventListener(k.slice(2), v); else n.setAttribute(k, v === true ? "" : v);
  }
  for (const k of kids) if (k) n.append(k);
  return n;
};
const NOTE_MAX = ${VERIFICATION_NOTE_MAX};
const CATEGORY = { clinic:"Clinic", lab:"Lab", service_centre:"Service centre", salon:"Salon",
  bank:"Bank", government:"Government office", other:"Other" };
const STATE = { pending:"Pending", verified:"Approved", rejected:"Rejected" };
const FIELD = { name:"Name", category:"Type", address:"Address", pin:"Map pin" };
const FILTERS = [["pending", "Needs review"], ["changed", "Changed"], ["verified", "Approved"], ["rejected", "Rejected"], ["all", "All"]];
const exact = (ms) => new Date(ms).toLocaleString("en-IN", { dateStyle:"medium", timeStyle:"short" });
function ago(ms) {
  const s = Math.max(0, (Date.now() - ms) / 1000);
  if (s < 60) return "just now";
  if (s < 3600) return Math.floor(s / 60) + " min ago";
  if (s < 86400) return Math.floor(s / 3600) + " h ago";
  if (s < 86400 * 30) return Math.floor(s / 86400) + " d ago";
  return new Date(ms).toLocaleDateString("en-IN", { dateStyle:"medium" });
}
const when = (ms) => el("span", { title:exact(ms), text:ago(ms) });
const mapsUrl = (lat, lng) => "https://www.google.com/maps/search/?api=1&query=" + lat + "," + lng;
const pinOf = (s) => { const p = (s || "").split(","); return p.length === 2 ? { lat:Number(p[0]), lng:Number(p[1]) } : null; };
const pill = (cls, text) => el("span", { class:"pill " + cls }, el("span", { class:"dot " + cls }), el("span", { text }));
const area = (b) => b.address || "No address";

const S = {
  view:"businesses", filter:"pending", page:0, q:"", kind:"all",
  biz:null, signups:null, loading:true, error:"",
  open:null,      // the business in the drawer
  ask:null,       // { kind:"reject"|"pending", note, err }
  busy:false,
};

const auth = getAuth(initializeApp(JSON.parse($("#cfg").textContent)));
const provider = new GoogleAuthProvider();
provider.setCustomParameters({ prompt:"select_account" });
let notice = "";
class NotAdmin extends Error {}

/** Fetch with a fresh ID token; no-store so an action's result shows at once. */
async function authed(path, init = {}) {
  const user = auth.currentUser;
  if (!user) throw new NotAdmin();
  const token = await user.getIdToken();
  const res = await fetch("/admin/api" + path, { ...init, cache:"no-store",
    headers:{ ...(init.headers || {}), Authorization:"Bearer " + token } });
  if (res.status === 403) throw new NotAdmin();
  return res;
}
async function api(path, body) {
  const res = await authed(path, body === undefined ? {} : {
    method:"POST", headers:{ "Content-Type":"application/json" }, body:JSON.stringify(body) });
  const data = await res.json().catch(() => null);
  if (!res.ok) throw new Error((data && data.message) || ("Error " + res.status));
  return data;
}
async function notAdmin() {
  notice = (auth.currentUser && auth.currentUser.email ? auth.currentUser.email : "This account")
    + " is not allowed here. Sign in with an admin Google account.";
  await signOut(auth);
}

let toastTimer = 0;
function toast(text, ok) {
  const t = $("#toast");
  t.className = "toast" + (ok ? "" : " bad");
  t.replaceChildren(el("span", { class:"dot" }), el("span", { text }));
  t.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { t.hidden = true; }, 4000);
}

// ---------- Loading ----------
async function loadBusinesses() {
  S.loading = true; S.error = ""; render();
  try {
    const status = S.filter === "all" || S.filter === "changed" ? "" : "&status=" + S.filter;
    S.biz = await api("/businesses?page=" + (S.filter === "changed" ? 0 : S.page) + status);
    if (S.open) S.open = findBiz(S.open.id) || S.open;
  } catch (e) {
    if (e instanceof NotAdmin) return notAdmin();
    S.error = "Could not load businesses: " + e.message;
  }
  S.loading = false; render(); renderDrawer();
}
async function loadSignups() {
  if (S.view === "signups") { S.loading = true; S.error = ""; render(); }
  try { S.signups = await api("/signups?page=" + (S.view === "signups" ? S.page : 0)); }
  catch (e) {
    if (e instanceof NotAdmin) return notAdmin();
    if (S.view === "signups") S.error = "Could not load sign-ups: " + e.message;
  }
  if (S.view === "signups") S.loading = false;
  render();
}
const reload = () => (S.view === "businesses" ? loadBusinesses() : loadSignups());
function findBiz(id) {
  if (!S.biz) return null;
  return S.biz.changed.find((b) => b.id === id) || S.biz.items.find((b) => b.id === id) || null;
}

async function downloadCsv() {
  try {
    const res = await authed("/signups.csv");
    if (!res.ok) throw new Error("Error " + res.status);
    const name = (/filename="([^"]+)"/.exec(res.headers.get("Content-Disposition") || "") || [])[1] || "qpeer-signups.csv";
    const url = URL.createObjectURL(await res.blob());
    const a = el("a", { href:url, download:name });
    document.body.append(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  } catch (e) {
    if (e instanceof NotAdmin) return notAdmin();
    toast("Could not download the CSV: " + e.message, false);
  }
}

// ---------- Navigation ----------
function go(view, filter) {
  S.view = view; S.page = 0; S.q = ""; S.error = "";
  if (filter) { if (view === "businesses") S.filter = filter; else S.kind = filter; }
  for (const b of document.querySelectorAll(".views button")) {
    if (b.dataset.view === view) b.setAttribute("aria-current", "page"); else b.removeAttribute("aria-current");
  }
  closeDrawer(false);
  reload();
}

// ---------- Rendering ----------
function tiles() {
  const c = S.biz ? S.biz.counts : null;
  const t = S.signups ? S.signups.totals : null;
  const tile = (key, label, value, sub, onclick, dot) => el("button", { class:"tile", onclick,
      "aria-pressed":String(key === (S.view === "businesses" ? S.filter : "signups")) },
    el("span", { class:"k" }, dot ? el("span", { class:"dot " + dot }) : null, el("span", { text:label })),
    el("span", { class:"v", text:value === null ? "–" : String(value) }),
    el("span", { class:"s", text:sub }));
  return el("section", { class:"tiles", "aria-label":"Overview" },
    tile("pending", "Pending review", c && c.pending, "New, not on the map yet", () => go("businesses", "pending"), "pending"),
    tile("changed", "Changed since approval", c && c.changed, "Name, type, address or pin", () => go("businesses", "changed"), "changed"),
    tile("verified", "Approved", c && c.verified, "On the map", () => go("businesses", "verified"), "verified"),
    tile("rejected", "Rejected", c && c.rejected, "Owner sees the reason", () => go("businesses", "rejected"), "rejected"),
    tile("signups", "Waitlist sign-ups", t && t.all,
      t ? t.businesses + " businesses · " + (t.all - t.businesses) + " people" : "Businesses and people",
      () => go("signups", "all")));
}

function searchBox(placeholder) {
  const input = el("input", { type:"search", placeholder, "aria-label":placeholder, value:S.q,
    oninput:(e) => { S.q = e.target.value; renderList(); } });
  const icon = document.createElementNS("http://www.w3.org/2000/svg", "svg");
  icon.setAttribute("width", "16"); icon.setAttribute("height", "16"); icon.setAttribute("viewBox", "0 0 24 24");
  icon.setAttribute("aria-hidden", "true");
  const p = document.createElementNS("http://www.w3.org/2000/svg", "path");
  p.setAttribute("d", "M10.5 3a7.5 7.5 0 0 1 5.9 12.1l4.8 4.8-1.4 1.4-4.8-4.8A7.5 7.5 0 1 1 10.5 3zm0 2a5.5 5.5 0 1 0 0 11 5.5 5.5 0 0 0 0-11z");
  p.setAttribute("fill", "currentColor");
  icon.append(p);
  return el("div", { class:"search" }, icon, input);
}

function seg(options, current, onpick, label) {
  return el("div", { class:"seg", role:"group", "aria-label":label },
    ...options.map(([key, text, n]) => el("button", { "aria-pressed":String(key === current), onclick:() => onpick(key) },
      el("span", { text }), n === undefined || n === null ? null : el("span", { class:"n", text:String(n) }))));
}

function render() {
  const out = $("#content");
  const signups = S.view === "signups";
  const head = el("div", { class:"head" },
    el("div", null, el("h1", { text:signups ? "Sign-ups" : "Businesses" }),
      el("p", { text:signups ? "People and businesses on the waitlist from the product page."
        : "Approve new businesses and check changes to approved ones." })),
    signups ? el("button", { class:"btn", onclick:downloadCsv, text:"Download CSV" }) : null);
  const c = S.biz ? S.biz.counts : {};
  const toolbar = signups
    ? el("div", { class:"toolbar" },
        seg([["all", "All"], ["people", "People"], ["businesses", "Businesses"]], S.kind,
          (k) => { S.kind = k; render(); }, "Show"),
        searchBox("Search email, business or city"))
    : el("div", { class:"toolbar" },
        seg(FILTERS.map(([k, t]) => [k, t, k === "all" ? (c.pending ?? 0) + (c.verified ?? 0) + (c.rejected ?? 0) : c[k]]),
          S.filter, (k) => go("businesses", k), "Filter"),
        searchBox("Search name, owner or area"));
  const banner = S.error ? el("div", { class:"banner", role:"alert" }, el("span", { text:S.error }),
    el("button", { class:"btn", text:"Retry", onclick:reload })) : null;
  out.replaceChildren(...[head, tiles(), banner, toolbar, el("div", { id:"list" })].filter(Boolean));
  renderList();
}

// Widths by class: the CSP allows no inline style attributes.
function skeleton(cols) {
  const row = () => el("tr", null, ...cols.map((w, i) => el("td", { class:i === 0 ? "keep" : "" },
    el("div", { class:"sk w" + w }))));
  return el("div", { class:"card", "aria-busy":"true" }, el("span", { class:"sr", text:"Loading" }),
    el("table", null, el("tbody", null, row(), row(), row(), row(), row(), row())));
}
const empty = (title, text) => el("div", { class:"card" }, el("div", { class:"empty" },
  el("h2", { text:title }), el("p", { text })));

function renderList() {
  const box = $("#list");
  if (!box) return;
  if (S.loading) { box.replaceChildren(skeleton([60, 40, 50, 20, 30, 40])); return; }
  if (S.view === "signups") return box.replaceChildren(signupList());
  if (!S.biz) return box.replaceChildren();
  box.replaceChildren(businessList());
}

function matches(text) {
  const q = S.q.trim().toLowerCase();
  return !q || text.toLowerCase().includes(q);
}

const EMPTY = {
  pending:["Nothing to review", "New businesses show up here when owners create them."],
  changed:["No changes to check", "When an approved business changes its name, type, address or pin, it shows up here."],
  verified:["No approved businesses yet", "Approved businesses show on the map."],
  rejected:["No rejected businesses", "Businesses you reject show here with the reason you gave."],
  all:["No businesses yet", "Businesses show up here when owners create them."],
};

function businessList() {
  const changed = S.filter === "changed";
  const all = changed ? S.biz.changed : S.biz.items;
  const rows = all.filter((b) => matches([b.name, b.address, b.ownerName, b.ownerEmail, b.ownerPhone, CATEGORY[b.category]].join(" ")));
  if (all.length === 0) return empty(...EMPTY[S.filter]);
  if (rows.length === 0) return empty("No matches", "Nothing on this page matches “" + S.q.trim() + "”.");
  const head = el("tr", null, el("th", { text:"Business" }), el("th", { class:"c-area", text:"Area" }), el("th", { text:"Owner" }),
    el("th", { class:"c-queues num", text:"Queues" }), el("th", { text:changed ? "Changed" : "Created" }), el("th", { text:"Status" }));
  const body = rows.map((b) => {
    const open = () => openDrawer(b);
    const status = changed ? pill("changed", b.changes.length + (b.changes.length === 1 ? " change" : " changes")) : pill(b.verification, STATE[b.verification]);
    const time = changed ? b.changes[b.changes.length - 1].changedAt : b.createdAt;
    return el("tr", { class:"click" + (S.open && S.open.id === b.id ? " open" : ""), onclick:open, "data-id":b.id },
      el("td", { class:"keep" },
        el("button", { class:"name", text:b.name, onclick:(e) => { e.stopPropagation(); open(); } }),
        el("div", null, el("span", { class:"chip", text:CATEGORY[b.category] || b.category })),
        el("div", { class:"cell2 narrow", text:area(b) + " · " + ago(time) })),
      el("td", { class:"c-area" }, el("div", { class:"ell", title:area(b), text:area(b) })),
      el("td", null, el("div", { class:"ell", text:b.ownerName || "—" }),
        el("div", { class:"cell2 ell", text:b.ownerEmail || b.ownerPhone || "" })),
      el("td", { class:"c-queues num", text:String(b.queues) }),
      el("td", { class:"cell2" }, when(time)),
      el("td", { class:"keep" }, status));
  });
  const pager = changed || (S.page === 0 && !S.biz.hasMore) ? null : el("div", { class:"pager" },
    el("span", { text:"Page " + (S.page + 1) + (S.q ? " · search covers this page" : "") }),
    el("div", null,
      el("button", { class:"btn", text:"Newer", disabled:S.page === 0, onclick:() => { S.page--; loadBusinesses(); } }),
      el("button", { class:"btn", text:"Older", disabled:!S.biz.hasMore, onclick:() => { S.page++; loadBusinesses(); } })));
  return el("div", { class:"card" }, el("table", null, el("thead", null, head), el("tbody", null, ...body)), pager);
}

function signupList() {
  if (!S.signups) return el("div");
  const all = S.signups.items.filter((s) => S.kind === "all" || (S.kind === "businesses") === s.isBusiness);
  const rows = all.filter((s) => matches([s.email, s.businessName, s.businessType, s.city, s.whatsapp].join(" ")));
  if (S.signups.items.length === 0) return empty("No sign-ups yet", "People who join the waitlist on the product page show up here.");
  if (rows.length === 0) return empty("No matches", S.q.trim() ? "Nothing on this page matches “" + S.q.trim() + "”." : "No sign-ups of this kind on this page.");
  const head = el("tr", null, ...["Email", "Kind", "Business", "City", "WhatsApp", "Signed up"].map((t) => el("th", { text:t })));
  const body = rows.map((s) => el("tr", null,
    el("td", { class:"keep" }, el("div", { class:"ell strong", text:s.email }),
      el("div", { class:"cell2 narrow", text:[s.businessName, s.city, ago(s.createdAt)].filter(Boolean).join(" · ") })),
    el("td", { class:"keep" }, pill(s.isBusiness ? "business" : "person", s.isBusiness ? "Business" : "Person")),
    el("td", null, el("div", { class:"ell", text:s.businessName || "—" }), s.businessType ? el("div", { class:"cell2", text:s.businessType }) : null),
    el("td", { text:s.city || "—" }),
    el("td", { text:s.whatsapp || "—" }),
    el("td", { class:"cell2" }, when(s.createdAt))));
  const d = S.signups;
  const pager = d.page === 0 && !d.hasMore ? null : el("div", { class:"pager" },
    el("span", { text:"Page " + (d.page + 1) }),
    el("div", null,
      el("button", { class:"btn", text:"Newer", disabled:d.page === 0, onclick:() => { S.page--; loadSignups(); } }),
      el("button", { class:"btn", text:"Older", disabled:!d.hasMore, onclick:() => { S.page++; loadSignups(); } })));
  return el("div", { class:"card" }, el("table", null, el("thead", null, head), el("tbody", null, ...body)), pager);
}

// ---------- Drawer ----------
let lastFocus = null;
function openDrawer(b) {
  lastFocus = document.activeElement;
  S.open = b; S.ask = null;
  renderDrawer(); renderList();
  $("#drawer .x").focus();
}
function closeDrawer(rerender = true) {
  if (!S.open) return;
  S.open = null; S.ask = null;
  $("#drawer").hidden = true; $("#scrim").hidden = true;
  if (rerender) renderList();
  if (lastFocus && document.contains(lastFocus)) lastFocus.focus();
}

function mapPreview(loc) {
  const d = 0.004;
  const src = "${MAP_EMBED_ORIGIN}/export/embed.html?bbox=" + [loc.lng - d, loc.lat - d * 0.6, loc.lng + d, loc.lat + d * 0.6].join(",")
    + "&layer=mapnik&marker=" + loc.lat + "," + loc.lng;
  return el("div", null,
    el("iframe", { class:"map", src, title:"Map of the business pin", referrerpolicy:"no-referrer",
      sandbox:"allow-scripts allow-same-origin" }),
    el("a", { href:mapsUrl(loc.lat, loc.lng), target:"_blank", rel:"noopener noreferrer", text:"Open in Google Maps" }));
}

function changeRow(c) {
  const value = (v, old) => {
    if (c.field === "pin") {
      const p = pinOf(v);
      return p ? el("a", { href:mapsUrl(p.lat, p.lng), target:"_blank", rel:"noopener noreferrer", class:old ? "old" : "",
        text:(old ? "Old" : "New") + " pin" }) : el("span", { class:old ? "old" : "", text:"No pin" });
    }
    const text = c.field === "category" ? (CATEGORY[v] || v) : v;
    return el("span", { class:old ? "old" : "", text:text || "(empty)" });
  };
  return el("div", { class:"change" },
    el("span", { class:"f", text:FIELD[c.field] || c.field }), el("span", { class:"t", title:exact(c.changedAt), text:ago(c.changedAt) }),
    el("div", { class:"ov" }, el("span", { text:"Before" }), value(c.oldValue, true), el("span", { text:"Now" }), value(c.newValue, false)));
}

function renderDrawer() {
  const box = $("#drawer");
  const b = S.open;
  if (!b) { box.hidden = true; $("#scrim").hidden = true; return; }
  const changes = b.changes || [];
  const owner = [b.ownerName, b.ownerEmail, b.ownerPhone].filter(Boolean);
  const details = el("dl", null,
    el("dt", { text:"Type" }), el("dd", { text:CATEGORY[b.category] || b.category }),
    el("dt", { text:"Address" }), el("dd", { text:area(b) }),
    el("dt", { text:"Business phone" }), el("dd", { text:b.phone || "—" }),
    el("dt", { text:"Owner" }), el("dd", null, ...(owner.length ? owner.map((o) => el("div", { text:o })) : [el("span", { text:"Unknown" })])),
    el("dt", { text:"Queues" }), el("dd", { text:String(b.queues) }),
    el("dt", { text:"Created" }), el("dd", { text:exact(b.createdAt) }));
  const decision = b.verifiedAt
    ? el("div", null,
        el("div", { text:STATE[b.verification] + " · " + exact(b.verifiedAt) }),
        el("div", { class:"cell2", text:"by " + (b.verifiedBy || "unknown") }),
        b.verificationNote ? el("div", { class:"note", text:"Reason: " + b.verificationNote }) : null)
    : el("div", { class:"cell2", text:"No decision yet." });
  box.replaceChildren(
    el("div", { class:"d-head" },
      el("div", null, el("h2", { id:"d-title", text:b.name }),
        pill(b.verification, STATE[b.verification]), changes.length ? el("span", { text:" " }) : null,
        changes.length ? pill("changed", "Changed since approval") : null),
      el("button", { class:"x", "aria-label":"Close", onclick:() => closeDrawer(), text:"✕" })),
    el("div", { class:"d-body" },
      changes.length ? el("section", { class:"d-sec" }, el("h3", { text:"Changes since approval" }), ...changes.map(changeRow)) : null,
      el("section", { class:"d-sec" }, el("h3", { text:"Details" }), details),
      el("section", { class:"d-sec" }, el("h3", { text:"Location" }),
        b.location ? mapPreview(b.location) : el("div", { class:"cell2", text:"No pin yet." })),
      el("section", { class:"d-sec" }, el("h3", { text:"Last decision" }), decision)),
    el("div", { class:"d-foot" }, actions(b, changes)));
  box.hidden = false; $("#scrim").hidden = false;
}

function actions(b, changes) {
  if (S.ask && S.ask.kind === "reject") {
    const field = el("textarea", { id:"reason", maxlength:String(NOTE_MAX), required:true,
      "aria-describedby":"reason-meta", oninput:(e) => { S.ask.note = e.target.value; count.textContent = e.target.value.length + " / " + NOTE_MAX; } });
    field.value = S.ask.note;
    const count = el("span", { text:S.ask.note.length + " / " + NOTE_MAX });
    const send = () => {
      const note = field.value.trim();
      if (note.length < 3) { S.ask.err = "Write a short reason (3 letters or more)."; renderDrawer(); $("#reason").focus(); return; }
      act(b, "reject", { note });
    };
    setTimeout(() => field.focus(), 0);
    return el("div", { class:"ask" },
      el("label", { for:"reason", text:"Why is it not approved? The owner sees this." }), field,
      el("div", { class:"meta", id:"reason-meta" }, el("span", { class:"err", role:"alert", text:S.ask.err || "" }), count),
      el("div", { class:"row" },
        el("button", { class:"btn bad-solid", text:"Reject", disabled:S.busy, onclick:send }),
        el("button", { class:"btn", text:"Cancel", disabled:S.busy, onclick:() => { S.ask = null; renderDrawer(); } })));
  }
  if (S.ask && S.ask.kind === "pending") {
    setTimeout(() => { const y = $("#yes"); if (y) y.focus(); }, 0);
    return el("div", { class:"ask" },
      el("p", { text:"Move it back to pending?" + (b.verification === "verified" ? " It leaves the map until you approve it again." : "") }),
      el("div", { class:"row" },
        el("button", { id:"yes", class:"btn ink", text:"Yes, back to pending", disabled:S.busy, onclick:() => act(b, "pending") }),
        el("button", { class:"btn", text:"Cancel", disabled:S.busy, onclick:() => { S.ask = null; renderDrawer(); } })));
  }
  const row = el("div", { class:"row" });
  if (changes.length) row.append(el("button", { class:"btn go", text:"Looks fine", disabled:S.busy,
    onclick:() => act(b, "changes/reviewed", { until:changes[changes.length - 1].changedAt }) }));
  if (b.verification !== "verified") row.append(el("button", { class:"btn go", text:"Approve", disabled:S.busy, onclick:() => act(b, "approve") }));
  if (b.verification !== "rejected") row.append(el("button", { class:"btn bad", text:"Reject", disabled:S.busy,
    onclick:() => { S.ask = { kind:"reject", note:"", err:"" }; renderDrawer(); } }));
  if (b.verification !== "pending") row.append(el("button", { class:"btn", text:"Back to pending", disabled:S.busy,
    onclick:() => { S.ask = { kind:"pending" }; renderDrawer(); } }));
  return row;
}

const DONE = { approve:"Approved", reject:"Rejected", pending:"Moved back to pending", "changes/reviewed":"Changes checked" };
const VERB = { approve:"approve", reject:"reject", pending:"move back to pending", "changes/reviewed":"mark the changes checked" };

async function act(b, action, body) {
  if (S.busy) return;
  S.busy = true; renderDrawer();
  try {
    const fresh = await api("/businesses/" + encodeURIComponent(b.id) + "/" + action, body || {});
    S.ask = null;
    S.open = { ...fresh, changes:[] };
    toast(DONE[action] + ": " + b.name, true);
  } catch (e) {
    S.busy = false;
    if (e instanceof NotAdmin) return notAdmin();
    if (S.ask) S.ask.err = e.message;
    toast("Could not " + VERB[action] + " " + b.name + ": " + e.message, false);
    renderDrawer();
    return;
  }
  S.busy = false;
  await loadBusinesses();
}

// ---------- Account menu ----------
const menu = $("#menu"), avatar = $("#avatar");
function setMenu(open) { menu.hidden = !open; avatar.setAttribute("aria-expanded", String(open)); if (open) $("#signout").focus(); }
avatar.addEventListener("click", (e) => { e.stopPropagation(); setMenu(menu.hidden); });
document.addEventListener("click", (e) => { if (!menu.hidden && !menu.contains(e.target)) setMenu(false); });
document.addEventListener("keydown", (e) => {
  if (e.key === "Tab" && S.open) {
    // Keep keyboard focus inside the open drawer (it is a modal dialog).
    const f = [...$("#drawer").querySelectorAll("button, a[href], textarea, iframe")].filter((n) => !n.disabled);
    if (!f.length) return;
    const first = f[0], last = f[f.length - 1];
    if (e.shiftKey && document.activeElement === first) { e.preventDefault(); last.focus(); }
    else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first.focus(); }
    else if (!$("#drawer").contains(document.activeElement)) { e.preventDefault(); first.focus(); }
    return;
  }
  if (e.key !== "Escape") return;
  if (!menu.hidden) { setMenu(false); avatar.focus(); } else if (S.open) closeDrawer();
});
$("#scrim").addEventListener("click", () => closeDrawer());
for (const b of document.querySelectorAll(".views button")) b.addEventListener("click", () => go(b.dataset.view, b.dataset.view === "businesses" ? S.filter : "all"));

// ---------- Sign-in ----------
const QUIET = new Set(["auth/popup-closed-by-user", "auth/cancelled-popup-request", "auth/user-cancelled"]);
function signInError(e) {
  if (e && QUIET.has(e.code)) return;
  $("#signin-error").textContent = "Sign-in failed" + (e && e.code ? " (" + e.code + ")" : "") + ". Try again.";
}
$("#signin").addEventListener("click", async () => {
  $("#signin-error").textContent = ""; notice = "";
  try { await signInWithPopup(auth, provider); }
  catch (e) {
    if (e && e.code === "auth/popup-blocked") {
      try { await signInWithRedirect(auth, provider); } catch (e2) { signInError(e2); }
    } else signInError(e);
  }
});
$("#signout").addEventListener("click", () => { notice = ""; setMenu(false); signOut(auth); });
getRedirectResult(auth).catch(signInError);

onAuthStateChanged(auth, (user) => {
  $("#gate").hidden = !!user;
  $("#app").hidden = !user;
  $("#account").hidden = !user;
  $("#views").hidden = !user;
  const email = user ? (user.email || "") : "";
  $("#who").textContent = email;
  avatar.textContent = (email[0] || "?").toUpperCase();
  avatar.setAttribute("aria-label", "Account " + email);
  if (user) { S.biz = null; S.signups = null; go("businesses", "pending"); loadSignups(); }
  else { $("#content").replaceChildren(); closeDrawer(false); $("#signin-error").textContent = notice; }
});
`;

/** JSON that is safe inside a `<script>` element (no `</script>` break-out). */
function scriptJson(value: unknown): string {
  return JSON.stringify(value)
    .replace(/</g, "\\u003c")
    .replace(/>/g, "\\u003e")
    .replace(/&/g, "\\u0026");
}

function head(nonce: string): string {
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex">
<title>QPeer admin</title>
<link rel="icon" href="${ADMIN_ICON}">
<link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>
<link rel="stylesheet" href="${FONTS_HREF}">
<style nonce="${nonce}">${STYLE}</style>
</head>`;
}

const BRAND = `<div class="brand"><img src="${ADMIN_ICON}" alt=""><span>QPeer admin</span></div>`;

/**
 * The page shell. It holds no data, only the public Firebase web config;
 * with `cfg` null (no API key var) it only says sign-in is not configured.
 */
export function adminPage(nonce: string, cfg: AdminWebConfig | null): string {
  if (!cfg) {
    return `${head(nonce)}
<body>
<header class="top"><div class="top-in">${BRAND}</div></header>
<main class="gate"><img src="${ADMIN_ICON}" alt=""><h1>QPeer admin</h1><p id="not-configured">Admin sign-in is not configured.</p></main>
</body>
</html>`;
  }
  return `${head(nonce)}
<body>
<header class="top"><div class="top-in">
${BRAND}
<nav id="views" class="views" aria-label="Views" hidden>
<button data-view="businesses" aria-current="page">Businesses</button>
<button data-view="signups">Sign-ups</button>
</nav>
<div id="account" class="account" hidden>
<button id="avatar" class="avatar" aria-haspopup="menu" aria-expanded="false" aria-controls="menu"></button>
<div id="menu" class="menu" role="menu" hidden><div id="who" class="email"></div><button id="signout" role="menuitem">Sign out</button></div>
</div>
</div></header>
<section id="gate" class="gate">
<img src="${ADMIN_ICON}" alt="">
<h1>QPeer admin</h1>
<p>Sign in with an admin Google account.</p>
<button id="signin" class="btn ink google">Sign in with Google</button>
<p id="signin-error" class="err" role="alert"></p>
</section>
<div id="app" hidden>
<main class="wrap" id="content"></main>
<div id="scrim" class="scrim" hidden></div>
<aside id="drawer" class="drawer" role="dialog" aria-modal="true" aria-labelledby="d-title" hidden></aside>
<div id="toast" class="toast" role="status" aria-live="polite" hidden></div>
</div>
<script type="application/json" id="cfg">${scriptJson(cfg)}</script>
<script type="module" nonce="${nonce}">${SCRIPT}</script>
</body>
</html>`;
}
