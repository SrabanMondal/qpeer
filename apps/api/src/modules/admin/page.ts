/**
 * The admin page (pilot, owner 2026-12-07; Google sign-in 2026-12-08;
 * redesign 2 2026-12-08): a static HTML shell with no data and one small
 * vanilla JS module. It signs in with Google through the Firebase Web SDK
 * (ES modules from www.gstatic.com, pinned below), then reads and writes
 * `/admin/api/*` with the ID token as `Authorization: Bearer`. The Firebase
 * web config comes in a `<script type="application/json">` block.
 *
 * Look (owner's references: Linear, HEY Screener, Wikipedia diff): one quiet
 * page, near-monochrome, hairline rows, Inter. Three sections with counts:
 * "New businesses" (Screener rows: Approve / Reject on each row, keys j/k,
 * 1, 2), "Changed since approval" (rows open into an old | new diff with two
 * pin maps), "Waitlist"; approved and rejected businesses sit in a folded,
 * searchable "All businesses" section. Details open in place under the row;
 * they end with the business's crowd counters (demo 2026-12-09: add one with
 * two limits, its token shown once with Copy, list, revoke).
 * Light and dark follow `prefers-color-scheme`. No alert/prompt/confirm
 * (in-app browsers block them, phone check 2026-12-08): reject asks for its
 * reason inline, Back to pending asks "are you sure" inline, and every
 * action re-fetches the lists. Every value from the server goes in with
 * `textContent`, never as HTML. Script and style carry the per-request CSP
 * nonce.
 */

import { VERIFICATION_NOTE_MAX } from "@qpeer/shared";
import { ADMIN_ICON } from "./icon";

/** Firebase Web SDK version loaded from the CDN (latest on 2026-12-08). */
export const FIREBASE_SDK_VERSION = "13.4.0";

/** Google Fonts stylesheet origin (fonts themselves: fonts.gstatic.com). */
export const FONT_CSS_ORIGIN = "https://fonts.googleapis.com";

/** OpenStreetMap's embeddable map (no key), framed in a business's details. */
export const MAP_EMBED_ORIGIN = "https://www.openstreetmap.org";

const FONTS_HREF = `${FONT_CSS_ORIGIN}/css2?family=Inter:wght@400;500;600&amp;display=swap`;

/** Public Firebase web config for the page (from Worker vars). */
export interface AdminWebConfig {
  apiKey: string;
  authDomain: string;
  projectId: string;
  appId?: string;
}

const STYLE = `
:root {
  color-scheme: light dark;
  --bg:#FFFFFF; --band:#FAFAFA; --hover:#F6F6F6; --sel:#F0F0F1;
  --line:#EBEBEB; --line2:#DCDCDE;
  --ink:#171717; --ink2:#3D3D3F; --muted:#67676C;
  --btn:#171717; --btnHover:#3A3A3C; --on:#FFFFFF;
  --green:#1A7F45; --red:#C62828;
  --delBg:#FDE7E7; --delInk:#9B1C1C; --delLine:#EFB3B3;
  --addBg:#E2F4E7; --addInk:#145F2D; --addLine:#A3D9B3;
  --shadow:0 8px 24px rgba(0,0,0,.12);
  --sans: Inter, system-ui, -apple-system, "Segoe UI", Roboto, sans-serif;
}
@media (prefers-color-scheme: dark) {
  :root {
    --bg:#0E0F10; --band:#141517; --hover:#17181A; --sel:#1C1D20;
    --line:#222326; --line2:#303236;
    --ink:#EDEEF0; --ink2:#C9CACE; --muted:#8E929B;
    --btn:#EDEEF0; --btnHover:#FFFFFF; --on:#0E0F10;
    --green:#4CB782; --red:#F07070;
    --delBg:rgba(240,112,112,.16); --delInk:#FFAAAA; --delLine:rgba(240,112,112,.42);
    --addBg:rgba(76,183,130,.16); --addInk:#8BE2B1; --addLine:rgba(76,183,130,.42);
    --shadow:0 8px 24px rgba(0,0,0,.55);
  }
}
* { box-sizing:border-box; }
html, body { margin:0; }
body { background:var(--bg); color:var(--ink); font:14px/20px var(--sans); -webkit-font-smoothing:antialiased;
  font-feature-settings:"cv11"; }
button, input, textarea { font:inherit; color:inherit; }
a { color:var(--ink); text-underline-offset:2px; text-decoration-color:var(--line2); }
a:hover { text-decoration-color:var(--ink); }
:focus-visible { outline:2px solid var(--ink); outline-offset:2px; border-radius:4px; }
[hidden] { display:none !important; }
.sr { position:absolute; width:1px; height:1px; overflow:hidden; clip:rect(0 0 0 0); white-space:nowrap; }
.num { font-variant-numeric:tabular-nums; }
kbd { font:500 11px/16px var(--sans); color:var(--muted); border:1px solid var(--line2); border-radius:4px;
  padding:0 4px; min-width:16px; display:inline-block; text-align:center; }

/* Top bar */
.top { position:sticky; top:0; z-index:20; background:var(--bg); border-bottom:1px solid var(--line); }
.top-in { max-width:1040px; margin:0 auto; height:48px; padding:0 24px; display:flex; align-items:center; gap:16px; }
.brand { display:flex; align-items:center; gap:8px; font-weight:600; font-size:14px; }
.brand img { width:20px; height:20px; border-radius:5px; }
.keys { margin-left:auto; color:var(--muted); font-size:12px; display:flex; align-items:center; gap:6px; }
.keys span + kbd { margin-left:8px; }
.account { position:relative; }
.keys[hidden] + .account { margin-left:auto; }
.avatar { width:28px; height:28px; border-radius:50%; border:1px solid var(--line2); background:var(--band); color:var(--ink);
  font-weight:500; font-size:12px; cursor:pointer; display:grid; place-items:center; padding:0; }
.menu { position:absolute; right:0; top:36px; min-width:240px; background:var(--bg); border:1px solid var(--line2);
  border-radius:8px; box-shadow:var(--shadow); padding:4px; }
.menu .email { padding:8px; color:var(--muted); font-size:13px; border-bottom:1px solid var(--line); margin-bottom:4px;
  overflow:hidden; text-overflow:ellipsis; white-space:nowrap; }
.menu button { width:100%; text-align:left; border:0; background:none; padding:6px 8px; border-radius:6px; cursor:pointer; }
.menu button:hover { background:var(--hover); }

/* Page */
.wrap { max-width:1040px; margin:0 auto; padding:40px 24px 96px; }
h1 { font-size:22px; line-height:28px; font-weight:600; letter-spacing:-.015em; margin:0; }
.lead { color:var(--muted); margin:4px 0 32px; }
.sec { margin-bottom:40px; }
.sec-h { display:flex; align-items:baseline; gap:12px; padding:8px 12px; background:var(--band);
  border-top:1px solid var(--line); border-bottom:1px solid var(--line); }
.sec-h h2 { margin:0; font-size:14px; font-weight:600; display:flex; align-items:baseline; gap:8px; }
.sec-h .n { color:var(--muted); font-weight:500; }
.sec-h .q { margin-left:auto; color:var(--muted); font-size:13px; }
.sec-h .tool { margin-left:auto; }
.quiet { padding:12px 12px; color:var(--muted); border-bottom:1px solid var(--line); }
.err-line { padding:12px; color:var(--red); border-bottom:1px solid var(--line); display:flex; gap:12px; align-items:center; }

/* Rows */
ul.rows { list-style:none; margin:0; padding:0; }
.item { border-bottom:1px solid var(--line); }
.item:focus { outline:none; }
.item:focus-visible > .line { box-shadow:inset 2px 0 0 var(--ink); }
.line { display:grid; grid-template-columns:20px minmax(0,1fr) auto; align-items:center; gap:4px 8px; padding:10px 12px 10px 4px; }
.item:hover > .line { background:var(--hover); }
.item.cur > .line { background:var(--sel); }
.mark { width:16px; height:16px; justify-self:center; font-size:0; visibility:hidden; background:var(--ink);
  -webkit-mask:url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 24 24' fill='none' stroke='black' stroke-width='2.25' stroke-linecap='round' stroke-linejoin='round'%3E%3Cpath d='M5 12h14'/%3E%3Cpath d='m13 6 6 6-6 6'/%3E%3C/svg%3E") center / 16px 16px no-repeat;
  mask:url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 24 24' fill='none' stroke='black' stroke-width='2.25' stroke-linecap='round' stroke-linejoin='round'%3E%3Cpath d='M5 12h14'/%3E%3Cpath d='m13 6 6 6-6 6'/%3E%3C/svg%3E") center / 16px 16px no-repeat; }
.item.cur .mark { visibility:visible; }
.main { min-width:0; }
.name { border:0; background:none; padding:0; font-weight:500; font-size:14px; line-height:20px; cursor:pointer;
  text-align:left; max-width:100%; overflow:hidden; text-overflow:ellipsis; white-space:nowrap; display:block; }
.name:hover { text-decoration:underline; text-decoration-color:var(--line2); text-underline-offset:3px; }
.meta { color:var(--muted); font-size:13px; line-height:18px; overflow:hidden; text-overflow:ellipsis; white-space:nowrap; }
.meta .reason { color:var(--ink2); }
.acts { display:flex; gap:8px; align-items:center; }
.right { color:var(--muted); font-size:13px; white-space:nowrap; }
.glyph { display:inline-block; width:7px; height:7px; border-radius:50%; margin-right:6px; vertical-align:1px; background:var(--muted); }
.glyph.verified { background:var(--green); } .glyph.rejected { background:var(--red); }

/* Buttons */
.btn { display:inline-flex; align-items:center; justify-content:center; gap:8px; height:28px; padding:0 10px;
  border-radius:6px; border:1px solid var(--line2); background:var(--bg); cursor:pointer; font-weight:500;
  font-size:13px; white-space:nowrap; text-decoration:none; color:var(--ink); }
.btn:hover { background:var(--hover); border-color:var(--muted); }
.btn.pri { background:var(--btn); border-color:var(--btn); color:var(--on); }
.btn.pri:hover { background:var(--btnHover); border-color:var(--btnHover); }
.btn.pri kbd { color:var(--on); border-color:currentColor; opacity:.6; }
.btn.danger { color:var(--red); }
.btn.danger:hover { border-color:var(--red); }
.btn:disabled { opacity:.45; cursor:default; }
.link { border:0; background:none; padding:0; cursor:pointer; color:var(--muted); font-size:13px; text-decoration:underline;
  text-decoration-color:var(--line2); text-underline-offset:2px; }
.link:hover { color:var(--ink); }

/* In-place details */
.more { padding:4px 12px 20px 36px; }
.detail { display:grid; grid-template-columns:minmax(0,1fr) 300px; gap:24px; }
dl.props { display:grid; grid-template-columns:120px minmax(0,1fr); gap:6px 16px; margin:0; font-size:13px; line-height:18px; }
dl.props dt { color:var(--muted); }
dl.props dd { margin:0; overflow-wrap:anywhere; }
.map { width:100%; height:180px; border:1px solid var(--line); border-radius:6px; display:block; background:var(--band); }
.map.small { height:150px; }
.maplink { font-size:12px; color:var(--muted); display:inline-block; margin-top:4px; }
.do { display:flex; gap:8px; flex-wrap:wrap; margin-top:16px; }

/* Ask (reject reason, back to pending) */
.ask { flex:1; max-width:560px; }
.ask label, .ask p { display:block; font-size:13px; margin:0 0 6px; color:var(--ink2); }
.ask textarea { width:100%; min-height:60px; border:1px solid var(--line2); border-radius:6px; padding:8px 10px;
  font-size:13px; line-height:18px; resize:vertical; background:var(--bg); }
.ask textarea:focus { outline:none; border-color:var(--ink); }
.ask .m { display:flex; justify-content:space-between; gap:12px; font-size:12px; color:var(--muted); margin:4px 0 10px; }
.ask .err { color:var(--red); }

/* Diff (changed since approval) */
.dhead { display:grid; grid-template-columns:1fr 1fr; gap:24px; font-size:12px; color:var(--muted); margin-bottom:8px; }
.dhead b { color:var(--ink); font-weight:600; }
.diff { display:grid; grid-template-columns:1fr 1fr; gap:6px 24px; }
.cell { position:relative; border:1px solid var(--line); border-radius:6px; padding:6px 10px 7px; min-width:0; }
.cell .lab { display:block; font-size:12px; line-height:16px; color:var(--muted); }
.cell .val { font-size:13px; line-height:18px; overflow-wrap:anywhere; }
.cell.same .val { color:var(--muted); }
.cell.old.chg { border-color:var(--delLine); border-left-width:3px; }
.cell.new.chg { border-color:var(--addLine); border-left-width:3px; }
.cell.chg::before { position:absolute; left:-18px; top:14px; font-weight:600; color:var(--ink2); }
.cell.old.chg::before { content:"\\2212"; }
.cell.new.chg::before { content:"+"; }
.del { background:var(--delBg); color:var(--delInk); border-radius:3px; padding:0 2px; }
.add { background:var(--addBg); color:var(--addInk); border-radius:3px; padding:0 2px; }
.pinpair { grid-column:1 / -1; display:grid; grid-template-columns:1fr 1fr; gap:6px 24px; }
.cell.pin { padding:6px 6px 7px; }
.cell.pin .lab { margin:0 4px 6px; }
.cell.pin .val { margin:0 4px; }
.cap { font-size:12px; line-height:16px; color:var(--muted); margin:6px 4px 0; display:flex; justify-content:space-between; gap:8px;
  font-variant-numeric:tabular-nums; }
.cap a { color:var(--muted); }
.moved { grid-column:1 / -1; font-size:13px; color:var(--ink2); padding:2px 0 0; }
.diff-wrap { padding-left:18px; }

/* Crowd counter (in a business's details) */
.cc { margin-top:20px; padding-top:16px; border-top:1px solid var(--line); max-width:640px; }
.cc h3 { margin:0 0 2px; font-size:13px; font-weight:600; }
.cc .sub { color:var(--muted); font-size:13px; margin:0 0 10px; }
.cc ul { list-style:none; margin:0 0 12px; padding:0; }
.cc li { display:flex; align-items:center; gap:12px; padding:6px 0; border-bottom:1px solid var(--line); font-size:13px; }
.cc li .what { flex:1; min-width:0; }
.cc li .off { color:var(--muted); }
.cc form { display:flex; flex-wrap:wrap; align-items:flex-end; gap:8px; }
.cc label { display:flex; flex-direction:column; gap:4px; font-size:12px; color:var(--muted); }
.cc input { height:28px; border:1px solid var(--line2); border-radius:6px; background:var(--bg); padding:0 8px; font-size:13px; }
.cc input:focus { outline:none; border-color:var(--ink); }
.cc select { height:28px; border:1px solid var(--line2); border-radius:6px; background:var(--bg); color:inherit; padding:0 6px; font-size:13px; }
.cc input.lab { width:200px; }
.cc input.n { width:84px; }
.cc .err { color:var(--red); font-size:12px; margin-top:6px; min-height:16px; }
.cc .tok { margin:4px 0 12px; padding:10px 12px; border:1px solid var(--line2); border-radius:6px; background:var(--band); }
.cc .tok p { margin:0 0 8px; font-size:13px; color:var(--ink2); }
.cc .tok code { display:block; font:12px/18px ui-monospace, SFMono-Regular, Menlo, Consolas, monospace; overflow-wrap:anywhere;
  user-select:all; margin-bottom:8px; }

/* Folded section */
.fold { border:0; background:none; padding:0; cursor:pointer; font:inherit; display:flex; align-items:baseline; gap:8px; }
.fold .chev { display:inline-block; width:12px; color:var(--muted); transition:transform .12s; }
.fold[aria-expanded="true"] .chev { transform:rotate(90deg); }
.search { padding:10px 12px; border-bottom:1px solid var(--line); }
.search input { width:100%; max-width:360px; height:30px; border:1px solid var(--line2); border-radius:6px; background:var(--bg);
  padding:0 10px; font-size:13px; }
.search input:focus { outline:none; border-color:var(--ink); }
.pager { display:flex; gap:12px; align-items:center; padding:10px 12px; color:var(--muted); font-size:12px; border-bottom:1px solid var(--line); }

/* Toast */
.toast { position:fixed; left:50%; transform:translateX(-50%); bottom:24px; z-index:40; background:var(--btn); color:var(--on);
  border-radius:8px; padding:8px 14px; font-size:13px; box-shadow:var(--shadow); max-width:min(480px, calc(100vw - 32px)); }
.toast.bad { background:var(--red); color:#fff; }

/* Sign-in gate */
.gate { max-width:360px; margin:120px auto; padding:0 24px; text-align:center; }
.gate img { width:40px; height:40px; border-radius:9px; }
.gate h1 { margin:16px 0 6px; }
.gate p { color:var(--muted); margin:0 0 24px; }
.gate .err { color:var(--red); margin:16px 0 0; min-height:20px; }
.google { width:100%; height:36px; font-size:14px; }

@media (prefers-reduced-motion: reduce) { .fold .chev { transition:none; } }
@media (hover: none), (max-width: 720px) { .keys, .btn kbd { display:none; } .keys + .account { margin-left:auto; } }
@media (max-width: 720px) {
  .top-in { padding:0 16px; }
  .wrap { padding:24px 0 64px; }
  h1, .lead { padding:0 16px; }
  .lead { margin-bottom:24px; }
  .sec-h { padding:8px 16px; flex-wrap:wrap; }
  .line { grid-template-columns:minmax(0,1fr) auto; padding:12px 16px; align-items:start; }
  .mark { display:none; }
  .acts { grid-column:1 / -1; margin-top:6px; }
  .acts .btn { height:32px; padding:0 14px; }
  .right { font-size:12px; }
  .quiet, .err-line, .search, .pager { padding-left:16px; padding-right:16px; }
  .more { padding:0 16px 20px; }
  .detail { grid-template-columns:minmax(0,1fr); gap:16px; }
  dl.props { grid-template-columns:100px minmax(0,1fr); }
  .dhead, .diff { grid-template-columns:minmax(0,1fr); gap:6px; }
  .dhead { gap:2px; }
  .cell.same.old { display:none; }
  /* Side by side, OSM's attribution would cover half of each map at this width. */
  .pinpair { grid-template-columns:minmax(0,1fr); gap:6px; }
  .map.small { height:150px; }
  .diff-wrap { padding-left:18px; }
  .gate { margin:72px auto; }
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
  for (const k of kids) if (k !== null && k !== undefined && k !== false) n.append(k);
  return n;
};
const NOTE_MAX = ${VERIFICATION_NOTE_MAX};
const CATEGORY = { clinic:"Clinic", lab:"Lab", service_centre:"Service centre", salon:"Salon",
  bank:"Bank", government:"Government office", other:"Other" };
const STATE = { pending:"Pending", verified:"Approved", rejected:"Rejected" };
const FIELD = { name:"Name", category:"Type", address:"Address", pin:"Map pin" };
const FIELDS = ["name", "category", "address", "pin"];
const exact = (ms) => new Date(ms).toLocaleString("en-IN", { dateStyle:"medium", timeStyle:"short" });
const day = (ms) => new Date(ms).toLocaleDateString("en-IN", { day:"numeric", month:"short", year:"numeric" });
function ago(ms) {
  const s = Math.max(0, (Date.now() - ms) / 1000);
  if (s < 60) return "just now";
  if (s < 3600) return Math.floor(s / 60) + " min ago";
  if (s < 86400) return Math.floor(s / 3600) + " h ago";
  if (s < 86400 * 30) return Math.floor(s / 86400) + " d ago";
  return day(ms);
}
const when = (ms) => el("span", { class:"num", title:exact(ms), text:ago(ms) });
const mapsUrl = (lat, lng) => "https://www.google.com/maps/search/?api=1&query=" + lat + "," + lng;
const pinOf = (s) => { const p = (s || "").split(","); return p.length === 2 ? { lat:Number(p[0]), lng:Number(p[1]) } : null; };
const pinText = (p) => p ? p.lat.toFixed(5) + ", " + p.lng.toFixed(5) : "No pin";
const area = (b) => b.address || "No address";
const ownerOf = (b) => b.ownerName || b.ownerEmail || b.ownerPhone || "Unknown owner";
const dot = (cls) => el("span", { class:"glyph " + cls, "aria-hidden":"true" });
/** append / replaceChildren would print null as text: drop empty parts. */
const parts = (list) => list.filter((k) => k !== null && k !== undefined && k !== false);

const S = {
  pend:null, pPage:0,          // pending list (+ changed + counts) from /businesses?status=pending
  done:null, dPage:0,          // approved and rejected, loaded when "All businesses" unfolds
  wait:null, wPage:0,          // waitlist
  allOpen:false, q:"",
  loading:true, error:"",
  cur:0,                       // focused row in "New businesses" (j/k)
  open:null,                   // id of the business whose details are open
  ask:null,                    // { id, kind:"reject"|"pending", note, err, focus }
  busy:false,
  crowd:{},                    // crowd counters per business id, loaded when its details open
  ble:{},                      // Bluetooth gate receivers per business id, the same way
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
  t.textContent = text;
  t.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { t.hidden = true; }, 4000);
}

// ---------- Loading ----------
async function loadQueue() {
  S.pend = await api("/businesses?status=pending&page=" + S.pPage);
}
async function loadDone() {
  S.done = await api("/businesses?status=decided&page=" + S.dPage);
}
async function loadWait() {
  S.wait = await api("/signups?page=" + S.wPage);
}
/** Re-fetch everything shown (after sign-in and after every action). */
async function reload(what = ["queue", "done", "wait"]) {
  S.error = "";
  try {
    if (what.includes("queue")) await loadQueue();
    if (what.includes("done") && S.allOpen) await loadDone();
    if (what.includes("wait")) await loadWait();
  } catch (e) {
    if (e instanceof NotAdmin) return notAdmin();
    S.error = "Could not load the lists: " + e.message;
  }
  S.loading = false;
  if (S.open && !findBiz(S.open)) S.open = null;
  paint();
}
function findBiz(id) {
  const lists = [S.pend && S.pend.items, S.pend && S.pend.changed, S.done && S.done.items];
  for (const l of lists) { const b = l && l.find((x) => x.id === id); if (b) return b; }
  return null;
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

// ---------- Building blocks ----------
function secHead(title, count, extra, id) {
  return el("div", { class:"sec-h" },
    el("h2", { id }, el("span", { text:title }), count === null ? null : el("span", { class:"n num", text:String(count) })),
    extra);
}
const quiet = (text) => el("div", { class:"quiet", text });
function btn(text, cls, onclick, key) {
  return el("button", { class:"btn" + (cls ? " " + cls : ""), disabled:S.busy, onclick },
    el("span", { text }), key ? el("kbd", { "aria-hidden":"true", text:key }) : null);
}
function pager(page, hasMore, go) {
  if (page === 0 && !hasMore) return null;
  return el("div", { class:"pager" },
    el("span", { class:"num", text:"Page " + (page + 1) }),
    page > 0 ? el("button", { class:"link", text:"Newer", onclick:() => go(page - 1) }) : null,
    hasMore ? el("button", { class:"link", text:"Older", onclick:() => go(page + 1) }) : null);
}

function mapPreview(loc, small) {
  const d = 0.004;
  const src = "${MAP_EMBED_ORIGIN}/export/embed.html?bbox=" + [loc.lng - d, loc.lat - d * 0.6, loc.lng + d, loc.lat + d * 0.6].join(",")
    + "&layer=mapnik&marker=" + loc.lat + "," + loc.lng;
  return el("iframe", { class:"map" + (small ? " small" : ""), src, title:"Map of the pin at " + pinText(loc),
    referrerpolicy:"no-referrer", sandbox:"allow-scripts allow-same-origin" });
}
const mapLink = (loc) => el("a", { class:"maplink", href:mapsUrl(loc.lat, loc.lng), target:"_blank",
  rel:"noopener noreferrer", text:"Open in Google Maps" });

function toggle(id) {
  S.open = S.open === id ? null : id;
  if (S.ask && S.ask.id !== id) S.ask = null;
  paint();
}

/** Owner, contact, type, address, queues, dates, last decision. */
function props(b) {
  const row = (k, v) => [el("dt", { text:k }), el("dd", null, v)];
  const decision = b.verifiedAt
    ? el("span", null, STATE[b.verification] + " " + exact(b.verifiedAt) + " by " + (b.verifiedBy || "unknown"),
        b.verificationNote ? el("div", { class:"reason", text:"Reason: " + b.verificationNote }) : null)
    : "No decision yet";
  return el("dl", { class:"props" },
    ...row("Owner", b.ownerName || "Unknown"),
    ...row("Email", b.ownerEmail || "None"),
    ...row("Phone", b.ownerPhone || "None"),
    ...row("Business phone", b.phone || "None"),
    ...row("Type", CATEGORY[b.category] || b.category),
    ...row("Address", area(b)),
    ...row("Queues", el("span", { class:"num", text:String(b.queues) })),
    ...row("Registered", el("span", { class:"num", text:exact(b.createdAt) })),
    ...row("Last decision", decision));
}

function detail(b, actions) {
  const map = b.location ? el("div", null, mapPreview(b.location), mapLink(b.location)) : el("div", { class:"meta", text:"No pin yet." });
  return el("div", null, el("div", { class:"detail" }, props(b), map), actions, crowdBlock(b), bleBlock(b));
}

// ---------- Bluetooth gate (demo 2026-12-14) ----------
// A receiver at a room's door hears QPeer beacons and posts arrived / left
// for one queue with its own token (shown once; the server keeps its hash).
// Auto-next: a served from the gate calls the next person at once.
function bleState(id) {
  if (!S.ble[id]) {
    S.ble[id] = { data:null, err:"", queue:"", label:"", formErr:"", token:null, copied:false, confirm:null };
    loadBle(id);
  }
  return S.ble[id];
}
async function loadBle(id) {
  const g = S.ble[id];
  try {
    g.data = await api("/businesses/" + encodeURIComponent(id) + "/ble-receivers"); g.err = "";
    if (!g.queue && g.data.queues.length) g.queue = g.data.queues[0].id;
  }
  catch (e) { if (e instanceof NotAdmin) return notAdmin(); g.err = "Could not load the receivers: " + e.message; }
  paint();
}
async function bleAct(b, path, body, after) {
  if (S.busy) return;
  const g = S.ble[b.id];
  S.busy = true; paint();
  try { after(await api(path, body)); }
  catch (e) {
    S.busy = false;
    if (e instanceof NotAdmin) return notAdmin();
    g.formErr = e.message; paint(); return;
  }
  S.busy = false;
  await loadBle(b.id);
}
function bleBlock(b) {
  const g = bleState(b.id);
  const base = "/businesses/" + encodeURIComponent(b.id) + "/ble-receivers";
  const box = el("div", { class:"cc", "aria-label":"Bluetooth gate" }, el("h3", { text:"Bluetooth gate" }));
  if (g.err) return box.append(el("p", { class:"err", role:"alert", text:g.err })), box;
  if (!g.data) return box.append(el("p", { class:"sub", text:"Loading…" })), box;
  const qs = g.data.queues;
  if (!qs.length) return box.append(el("p", { class:"sub", text:"No active queue: a receiver belongs to one queue's door." })), box;
  const qName = (id) => { const q = qs.find((x) => x.id === id); return q ? q.name : "Archived queue"; };
  box.append(el("p", { class:"sub", text:"A receiver at a room's door hears the called ticket arrive and leave. " +
    "Auto-next calls the next person when the gate marks someone served." }));
  box.append(el("ul", null, ...qs.map((q) => el("li", null,
    el("span", { class:"what", text:q.name + " · auto-next " + (q.autoNext ? "on" : "off") }),
    btn(q.autoNext ? "Turn off" : "Turn on", "", () => bleAct(b, "/queues/" + encodeURIComponent(q.id) + "/auto-next",
      { autoNext:!q.autoNext }, () => toast("Auto-next " + (q.autoNext ? "off" : "on") + ": " + q.name, true)))))));
  if (g.token) {
    box.append(el("div", { class:"tok", role:"status" },
      el("p", { text:"Copy this token into the receiver now. It is shown only once." }),
      el("code", { id:"ble-token", text:g.token }),
      el("div", { class:"acts" },
        btn(g.copied ? "Copied" : "Copy", "pri", async () => {
          try { await navigator.clipboard.writeText(g.token); g.copied = true; }
          catch { const t = $("#ble-token"); if (t) getSelection().selectAllChildren(t); }
          paint();
        }),
        btn("Done", "", () => { g.token = null; g.copied = false; paint(); }))));
  }
  if (g.data.items.length) {
    box.append(el("ul", null, ...g.data.items.map((k) => el("li", null,
      el("span", { class:"what" + (k.revokedAt ? " off" : "") }, k.label + " · " + qName(k.queueId) + " · ",
        k.revokedAt ? el("span", { title:exact(k.revokedAt), text:"revoked " + ago(k.revokedAt) })
          : el("span", { title:exact(k.createdAt), text:"added " + ago(k.createdAt) })),
      k.revokedAt ? null : g.confirm === k.id
        ? el("span", { class:"acts" },
            btn("Revoke now", "danger", () => bleAct(b, base + "/" + encodeURIComponent(k.id) + "/revoke", {}, () => { g.confirm = null; toast("Receiver revoked: " + k.label, true); })),
            btn("Cancel", "", () => { g.confirm = null; paint(); }))
        : btn("Revoke", "", () => { g.confirm = k.id; paint(); })))));
  }
  const select = el("select", { onchange:(e) => { g.queue = e.target.value; } },
    ...qs.map((q) => el("option", { value:q.id, selected:q.id === g.queue, text:q.name })));
  box.append(el("form", { novalidate:true, onsubmit:(e) => {
      e.preventDefault();
      const label = g.label.trim();
      if (!label) { g.formErr = "Name the receiver, for example “Room 1 door”."; paint(); return; }
      g.formErr = "";
      bleAct(b, base, { queueId:g.queue, label }, (r) => { g.token = r.token; g.copied = false; g.label = ""; });
    } },
    el("label", null, "Name", el("input", { class:"lab", type:"text", value:g.label, oninput:(e) => { g.label = e.target.value; } })),
    el("label", null, "Queue", select),
    el("button", { class:"btn", type:"submit", disabled:S.busy, text:"Add receiver" })),
    el("div", { class:"err", role:"alert", text:g.formErr }));
  return box;
}

// ---------- Crowd counter (demo 2026-12-09) ----------
// A camera counter posts head counts with its own token. The token is shown
// once, right after it is made; the server keeps only its hash. Crowd chain
// (2026-12-10): the server turns a count into a wait with the counter's
// people per customer and service points, and the queue's time per person.
function crowdState(id) {
  if (!S.crowd[id]) {
    S.crowd[id] = { data:null, err:"", label:"", group:"1", points:"1", formErr:"", token:null, copied:false, confirm:null };
    loadCrowd(id);
  }
  return S.crowd[id];
}
async function loadCrowd(id) {
  const c = S.crowd[id];
  try { c.data = await api("/businesses/" + encodeURIComponent(id) + "/crowd-counters"); c.err = ""; }
  catch (e) { if (e instanceof NotAdmin) return notAdmin(); c.err = "Could not load the counters: " + e.message; }
  paint();
}
async function crowdAct(b, path, body, after) {
  if (S.busy) return;
  const c = S.crowd[b.id];
  S.busy = true; paint();
  try {
    const r = await api("/businesses/" + encodeURIComponent(b.id) + "/crowd-counters" + path, body);
    after(r);
  } catch (e) {
    S.busy = false;
    if (e instanceof NotAdmin) return notAdmin();
    c.formErr = e.message; paint(); return;
  }
  S.busy = false;
  await loadCrowd(b.id);
}
function crowdBlock(b) {
  const c = crowdState(b.id);
  const box = el("div", { class:"cc", "aria-label":"Crowd counter" },
    el("h3", { text:"Crowd counter" }));
  if (c.err) return box.append(el("p", { class:"err", role:"alert", text:c.err })), box;
  if (!c.data) return box.append(el("p", { class:"sub", text:"Loading…" })), box;
  const r = c.data.reading;
  box.append(el("p", { class:"sub" }, r
    ? el("span", null, "Now " + r.count + (r.count === 1 ? " person" : " people") + " · crowd wait " + minText(r.crowdWaitMin) + " · ", when(r.updatedAt))
    : "No reading yet. A counter sends the head count of the room; only the number reaches us."));
  if (c.token) {
    box.append(el("div", { class:"tok", role:"status" },
      el("p", { text:"Copy this token into the counter now. It is shown only once." }),
      el("code", { id:"cc-token", text:c.token }),
      el("div", { class:"acts" },
        btn(c.copied ? "Copied" : "Copy", "pri", async () => {
          try { await navigator.clipboard.writeText(c.token); c.copied = true; }
          catch { const t = $("#cc-token"); if (t) getSelection().selectAllChildren(t); }
          paint();
        }),
        btn("Done", "", () => { c.token = null; c.copied = false; paint(); }))));
  }
  const live = c.data.items;
  if (live.length) {
    box.append(el("ul", null, ...live.map((k) => el("li", null,
      el("span", { class:"what" + (k.revokedAt ? " off" : "") },
        k.label + " · " + k.groupSize + (k.groupSize === 1 ? " person" : " people") + " per customer · " +
          k.servicePoints + (k.servicePoints === 1 ? " service point" : " service points") + " · ",
        k.revokedAt ? el("span", { title:exact(k.revokedAt), text:"revoked " + ago(k.revokedAt) })
          : el("span", { title:exact(k.createdAt), text:"added " + ago(k.createdAt) })),
      k.revokedAt ? null : c.confirm === k.id
        ? el("span", { class:"acts" },
            btn("Revoke now", "danger", () => crowdAct(b, "/" + encodeURIComponent(k.id) + "/revoke", {}, () => { c.confirm = null; toast("Counter revoked: " + k.label, true); })),
            btn("Cancel", "", () => { c.confirm = null; paint(); }))
        : btn("Revoke", "", () => { c.confirm = k.id; paint(); })))));
  }
  const dec = (v) => /^\\d+(\\.\\d+)?$/.test(v.trim()) ? Number(v) : null;
  const field = (cls, key, label, type, extra) => el("label", null, label,
    el("input", { class:cls, type, inputmode:type === "number" ? "decimal" : null,
      ...(extra || {}), value:c[key], oninput:(e) => { c[key] = e.target.value; } }));
  box.append(el("p", { class:"sub", text:"Wait ≈ people ÷ people per customer × the queue’s time per person ÷ service points. " +
    "Under 10 min is Quiet, up to 30 min Busy, over 30 min Packed." }));
  box.append(el("form", { novalidate:true, onsubmit:(e) => {
      e.preventDefault();
      const label = c.label.trim(), groupSize = dec(c.group), servicePoints = dec(c.points);
      if (!label) c.formErr = "Name the counter, for example “Hall camera”.";
      else if (groupSize === null || groupSize < 1 || groupSize > 3) c.formErr = "People per customer is a number from 1 to 3, for example 1.5.";
      else if (servicePoints === null || !Number.isInteger(servicePoints) || servicePoints < 1 || servicePoints > 20) c.formErr = "Service points is a whole number from 1 to 20.";
      else {
        c.formErr = "";
        crowdAct(b, "", { label, groupSize, servicePoints }, (r) => { c.token = r.token; c.copied = false; c.label = ""; c.group = "1"; c.points = "1"; });
        return;
      }
      paint();
    } },
    field("lab", "label", "Name", "text"),
    field("n", "group", "People per customer", "number", { min:"1", max:"3", step:"0.1" }),
    field("n", "points", "Service points", "number", { min:"1", max:"20", step:"1" }),
    el("button", { class:"btn", type:"submit", disabled:S.busy, text:"Add counter" })),
    el("div", { class:"err", role:"alert", text:c.formErr }));
  return box;
}
/** A crowd wait in minutes as "~32 min", "< 1 min" (the app's words). */
function minText(m) {
  const r = Math.round(Math.max(0, m));
  if (r <= 0) return "< 1 min";
  if (r < 60) return "~" + r + " min";
  return "~" + Math.floor(r / 60) + " h" + (r % 60 ? " " + (r % 60) + " min" : "");
}

// ---------- Asking inline ----------
function askReject(b) {
  const a = S.ask;
  const count = el("span", { class:"num", text:a.note.length + " / " + NOTE_MAX });
  const field = el("textarea", { id:"reason", maxlength:String(NOTE_MAX), required:true, rows:"2",
    "aria-describedby":"reason-meta",
    oninput:(e) => { a.note = e.target.value; count.textContent = e.target.value.length + " / " + NOTE_MAX; },
    onkeydown:(e) => {
      if (e.key === "Escape") { e.preventDefault(); cancelAsk(); }
      else if (e.key === "Enter" && (e.ctrlKey || e.metaKey)) { e.preventDefault(); send(); }
    } });
  field.value = a.note;
  function send() {
    const note = field.value.trim();
    if (note.length < 3) { a.err = "Write a short reason (3 letters or more)."; a.focus = true; paint(); return; }
    act(b, "reject", { note });
  }
  return el("div", { class:"ask" },
    el("label", { for:"reason", text:"Why not? " + b.name + "'s owner sees this." }), field,
    el("div", { class:"m", id:"reason-meta" }, el("span", { class:"err", role:"alert", text:a.err || "" }), count),
    el("div", { class:"acts" },
      btn("Reject", "danger", send),
      btn("Cancel", "", cancelAsk)));
}
function askPending(b) {
  return el("div", { class:"ask" },
    el("p", { text:"Move " + b.name + " back to pending?" + (b.verification === "verified" ? " It leaves the map until you approve it again." : "") }),
    el("div", { class:"acts" },
      el("button", { id:"yes", class:"btn pri", disabled:S.busy, onclick:() => act(b, "pending"), text:"Yes, back to pending" }),
      btn("Cancel", "", cancelAsk)));
}
function startAsk(b, kind) {
  S.ask = { id:b.id, kind, note:"", err:"", focus:true };
  paint();
}
function cancelAsk() {
  S.ask = null; paint();
  const row = document.querySelector('[data-id="' + CSS.escape(S.lastAskId || "") + '"]');
  if (row) row.focus();
}
const asking = (b) => S.ask && S.ask.id === b.id ? (S.lastAskId = b.id, S.ask.kind === "reject" ? askReject(b) : askPending(b)) : null;

/** Approve / Reject / Back to pending for a business in its details. */
function decisions(b, changed) {
  const ask = asking(b);
  if (ask) return el("div", { class:"do" }, ask);
  return el("div", { class:"do" },
    changed ? btn("Looks fine", "pri", () => act(b, "changes/reviewed", { until:changed[changed.length - 1].changedAt })) : null,
    b.verification !== "verified" ? btn("Approve", changed ? "" : "pri", () => act(b, "approve")) : null,
    b.verification !== "rejected" ? btn("Reject", "danger", () => startAsk(b, "reject")) : null,
    b.verification !== "pending" ? btn("Back to pending", "", () => startAsk(b, "pending")) : null);
}

// ---------- New businesses (Screener) ----------
function newSection() {
  const c = S.pend ? S.pend.counts.pending : null;
  const box = el("section", { class:"sec", "aria-labelledby":"h-new" },
    secHead("New businesses", c, el("span", { class:"q", text:"Put these on the map?" }), "h-new"));
  if (S.loading) return box.append(quiet("Loading…")), box;
  if (!S.pend) return box;
  const items = S.pend.items;
  if (items.length === 0) return box.append(quiet("Nothing to review.")), box;
  S.cur = Math.min(S.cur, items.length - 1);
  box.append(...parts([el("ul", { class:"rows" }, ...items.map((b, i) => newRow(b, i))),
    pager(S.pPage, S.pend.hasMore, (p) => { S.pPage = p; S.cur = 0; reload(["queue"]); })]));
  return box;
}
function newRow(b, i) {
  const open = S.open === b.id;
  const ask = asking(b);
  const meta = el("div", { class:"meta" }, ownerOf(b) + " · " + (CATEGORY[b.category] || b.category) + " · " + area(b) + " · ", when(b.createdAt));
  const acts = ask ? el("div", { class:"acts" }) : el("div", { class:"acts" },
    btn("Approve", "pri", (e) => { e.stopPropagation(); S.cur = i; act(b, "approve"); }, "1"),
    btn("Reject", "", (e) => { e.stopPropagation(); S.cur = i; startAsk(b, "reject"); }, "2"));
  return el("li", { class:"item" + (i === S.cur ? " cur" : "") + (open ? " open" : ""), "data-id":b.id, "data-i":String(i),
      tabindex:i === S.cur ? "0" : "-1", onfocus:() => { if (S.cur !== i) { S.cur = i; markCur(); } } },
    el("div", { class:"line" },
      el("span", { class:"mark", "aria-hidden":"true" }),
      el("div", { class:"main" },
        el("button", { class:"name", "aria-expanded":String(open), text:b.name, onclick:() => { S.cur = i; toggle(b.id); } }),
        meta),
      acts),
    ask || open ? el("div", { class:"more" }, ask ? el("div", { class:"do" }, ask) : null, open ? detail(b, null) : null) : null);
}
/** Move the arrow without rebuilding the list (keeps focus and iframes). */
function markCur() {
  for (const li of document.querySelectorAll("#s-new .item")) {
    const on = Number(li.dataset.i) === S.cur;
    li.classList.toggle("cur", on); li.tabIndex = on ? 0 : -1;
  }
}

// ---------- Changed since approval (diff) ----------
function changedSection() {
  const c = S.pend ? S.pend.counts.changed : null;
  const box = el("section", { class:"sec", "aria-labelledby":"h-chg" },
    secHead("Changed since approval", c, el("span", { class:"q", text:"Still right?" }), "h-chg"));
  if (S.loading) return box.append(quiet("Loading…")), box;
  if (!S.pend) return box;
  const items = S.pend.changed;
  if (items.length === 0) return box.append(quiet("No changes to check.")), box;
  box.append(el("ul", { class:"rows" }, ...items.map(changedRow)));
  return box;
}
function changedRow(b) {
  const open = S.open === b.id;
  const fields = [...new Set(b.changes.map((c) => FIELD[c.field] || c.field))].map((f) => f.toLowerCase());
  const last = b.changes[b.changes.length - 1].changedAt;
  return el("li", { class:"item" + (open ? " open" : ""), "data-id":b.id, tabindex:"-1" },
    el("div", { class:"line" },
      el("span", { class:"mark", "aria-hidden":"true" }),
      el("div", { class:"main" },
        el("button", { class:"name", "aria-expanded":String(open), text:b.name, onclick:() => toggle(b.id) }),
        el("div", { class:"meta" }, "Changed " + fields.join(", ") + " · " + ownerOf(b) + " · ", when(last))),
      el("span", { class:"right num", text:b.changes.length + (b.changes.length === 1 ? " change" : " changes") })),
    open ? el("div", { class:"more" }, diffView(b), decisions(b, b.changes)) : null);
}

/** Word-level diff: [[token, changed]] for each side; whitespace joins changed runs. */
function wordDiff(a, b) {
  const A = a.split(/(\\s+)/).filter((t) => t !== ""), B = b.split(/(\\s+)/).filter((t) => t !== "");
  const n = A.length, m = B.length;
  const L = Array.from({ length:n + 1 }, () => new Array(m + 1).fill(0));
  for (let i = n - 1; i >= 0; i--) for (let j = m - 1; j >= 0; j--)
    L[i][j] = A[i] === B[j] ? L[i + 1][j + 1] + 1 : Math.max(L[i + 1][j], L[i][j + 1]);
  const keepA = new Array(n).fill(false), keepB = new Array(m).fill(false);
  for (let i = 0, j = 0; i < n && j < m;) {
    if (A[i] === B[j]) { keepA[i] = true; keepB[j] = true; i++; j++; }
    else if (L[i + 1][j] >= L[i][j + 1]) i++; else j++;
  }
  const mark = (T, keep) => T.map((t, i) => {
    if (/^\\s+$/.test(t)) return [t, !keep[i] && i > 0 && i < T.length - 1 && !keep[i - 1] && !keep[i + 1]];
    return [t, !keep[i]];
  });
  return [mark(A, keepA), mark(B, keepB)];
}
function marked(tokens, cls) {
  const out = el("span", { class:"val" });
  let run = null;
  for (const [t, on] of tokens) {
    if (on) { if (!run) { run = el("span", { class:cls }); out.append(run); } run.append(t); }
    else { run = null; out.append(t); }
  }
  return out;
}
function meters(a, b) {
  const r = Math.PI / 180, R = 6371000;
  const x = Math.sin((b.lat - a.lat) * r / 2) ** 2 + Math.cos(a.lat * r) * Math.cos(b.lat * r) * Math.sin((b.lng - a.lng) * r / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(x));
}
const distance = (m) => m < 1000 ? Math.round(m) + " m" : (m / 1000).toFixed(m < 10000 ? 1 : 0) + " km";

function diffView(b) {
  const first = {}, last = {};
  for (const c of b.changes) { if (!(c.field in first)) first[c.field] = c; last[c.field] = c; }
  const now = { name:b.name, category:b.category, address:b.address, pin:b.location ? b.location.lat + "," + b.location.lng : null };
  const show = (f, v) => f === "category" ? (CATEGORY[v] || v || "") : f === "pin" ? pinText(pinOf(v)) : (v || "");
  const lastAt = b.changes[b.changes.length - 1].changedAt;
  const head = el("div", { class:"dhead" },
    el("div", null, el("b", { text:"Approved" }), " " + (b.verifiedAt ? exact(b.verifiedAt) : "") + " by " + (b.verifiedBy || "unknown")),
    el("div", null, el("b", { text:"Now" }), " changed by " + ownerOf(b) + ", ", el("span", { class:"num", title:exact(lastAt), text:ago(lastAt) })));
  const grid = el("div", { class:"diff" });
  for (const f of FIELDS) {
    const changed = f in first;
    const oldV = changed ? first[f].oldValue : now[f];
    const newV = changed ? last[f].newValue : now[f];
    const lab = (side) => el("span", { class:"lab", text:FIELD[f] + (changed ? " · " + side : "") });
    if (!changed) {
      grid.append(el("div", { class:"cell old same" }, lab(), el("span", { class:"val", text:show(f, oldV) || "(empty)" })),
        el("div", { class:"cell new same" }, lab(), el("span", { class:"val", text:show(f, newV) || "(empty)" })));
      continue;
    }
    if (f === "pin") {
      // The moved pin: two small maps, old and new, and how far it moved.
      const a = pinOf(oldV), z = pinOf(newV);
      const fig = (p, side, cls) => el("div", { class:"cell pin chg " + cls, "aria-label":"Map pin " + side },
        lab(side),
        p ? mapPreview(p, true) : el("div", { class:"val", text:"No pin" }),
        p ? el("div", { class:"cap" }, el("span", { class:cls === "old" ? "del" : "add", text:pinText(p) }),
          el("a", { href:mapsUrl(p.lat, p.lng), target:"_blank", rel:"noopener noreferrer", text:"Google Maps" })) : null);
      grid.append(el("div", { class:"pinpair" }, fig(a, "before", "old"), fig(z, "now", "new"),
        a && z ? el("div", { class:"moved num", text:"Moved " + distance(meters(a, z)) }) : null));
      continue;
    }
    let oldEl, newEl;
    if (f === "address" || f === "name") {
      const [o, n] = wordDiff(oldV || "", newV || "");
      oldEl = oldV ? marked(o, "del") : el("span", { class:"val", text:"(empty)" });
      newEl = newV ? marked(n, "add") : el("span", { class:"val", text:"(empty)" });
    } else {
      oldEl = el("span", { class:"val" }, el("span", { class:"del", text:show(f, oldV) || "(empty)" }));
      newEl = el("span", { class:"val" }, el("span", { class:"add", text:show(f, newV) || "(empty)" }));
    }
    grid.append(el("div", { class:"cell old chg", "aria-label":FIELD[f] + " before" }, lab("before"), oldEl),
      el("div", { class:"cell new chg", "aria-label":FIELD[f] + " now" }, lab("now"), newEl));
  }
  return el("div", { class:"diff-wrap" }, head, grid);
}

// ---------- Waitlist ----------
function waitSection() {
  const t = S.wait ? S.wait.totals.all : null;
  const box = el("section", { class:"sec", id:"s-wait-sec", "aria-labelledby":"h-wait" },
    secHead("Waitlist", t, S.wait && S.wait.totals.all ? el("button", { class:"link tool", text:"Download CSV", onclick:downloadCsv }) : null, "h-wait"));
  if (S.loading) return box.append(quiet("Loading…")), box;
  if (!S.wait) return box;
  if (S.wait.items.length === 0) return box.append(quiet("No one on the waitlist yet.")), box;
  box.append(el("ul", { class:"rows" }, ...S.wait.items.map((s) => el("li", { class:"item" },
    el("div", { class:"line" },
      el("span", { class:"mark" }),
      el("div", { class:"main" },
        el("div", { class:"name", text:s.email }),
        el("div", { class:"meta", text:(s.isBusiness ? "Business" + (s.businessName ? " · " + s.businessName : "") + (s.businessType ? " · " + s.businessType : "") : "Person")
          + (s.city ? " · " + s.city : "") + (s.whatsapp ? " · WhatsApp " + s.whatsapp : "") })),
      el("span", { class:"right num", title:exact(s.createdAt), text:day(s.createdAt) }))))));
  const more = pager(S.wPage, S.wait.hasMore, (p) => { S.wPage = p; reload(["wait"]); });
  if (more) box.append(more);
  return box;
}

// ---------- All businesses (folded) ----------
function allSection() {
  const c = S.pend ? S.pend.counts.verified + S.pend.counts.rejected : null;
  const fold = el("button", { class:"fold", "aria-expanded":String(S.allOpen), "aria-controls":"all-body", onclick:toggleAll },
    el("span", { class:"chev", "aria-hidden":"true", text:"›" }),
    el("h2", { id:"h-all" }, el("span", { text:"All businesses" }), c === null ? null : el("span", { class:"n num", text:String(c) })));
  const box = el("section", { class:"sec", "aria-labelledby":"h-all" },
    el("div", { class:"sec-h" }, fold, el("span", { class:"q", text:"Approved and rejected" })));
  if (!S.allOpen) return box;
  const body = el("div", { id:"all-body" });
  box.append(body);
  if (!S.done) { body.append(quiet("Loading…")); return box; }
  if (S.done.items.length === 0) { body.append(quiet("No decisions yet.")); return box; }
  body.append(el("div", { class:"search" }, el("input", { type:"search", placeholder:"Search name, owner or area",
    "aria-label":"Search all businesses", value:S.q, oninput:(e) => { S.q = e.target.value; paintAllRows(); } })),
    el("div", { id:"all-rows" }));
  return box;
}
function paintAllRows() {
  const box = $("#all-rows");
  if (!box || !S.done) return;
  const q = S.q.trim().toLowerCase();
  const rows = S.done.items.filter((b) => !q || [b.name, b.address, b.ownerName, b.ownerEmail, b.ownerPhone,
    CATEGORY[b.category]].join(" ").toLowerCase().includes(q));
  box.replaceChildren(...parts([rows.length === 0 ? quiet("Nothing on this page matches “" + S.q.trim() + "”.")
    : el("ul", { class:"rows" }, ...rows.map(doneRow)),
    pager(S.dPage, S.done.hasMore, (p) => { S.dPage = p; reload(["done"]); })]));
}
function doneRow(b) {
  const open = S.open === b.id;
  const meta = el("div", { class:"meta" }, dot(b.verification), STATE[b.verification],
    b.verification === "rejected" && b.verificationNote ? el("span", { class:"reason", text:": " + b.verificationNote }) : null,
    " · " + ownerOf(b) + " · " + (CATEGORY[b.category] || b.category) + " · " + area(b));
  return el("li", { class:"item" + (open ? " open" : ""), "data-id":b.id, tabindex:"-1" },
    el("div", { class:"line" },
      el("span", { class:"mark", "aria-hidden":"true" }),
      el("div", { class:"main" },
        el("button", { class:"name", "aria-expanded":String(open), text:b.name, onclick:() => toggle(b.id) }), meta),
      el("span", { class:"right num", title:b.verifiedAt ? exact(b.verifiedAt) : "", text:b.verifiedAt ? ago(b.verifiedAt) : "" })),
    open ? el("div", { class:"more" }, detail(b, decisions(b, null))) : null);
}
async function toggleAll() {
  S.allOpen = !S.allOpen;
  if (!S.allOpen) { S.q = ""; paint(); return; }
  paint();
  await reload(["done"]);
}

// ---------- Painting ----------
function paint() {
  const out = $("#content");
  const focusId = document.activeElement && document.activeElement.closest ? (document.activeElement.closest(".item") || {}).dataset : null;
  const err = S.error ? el("div", { class:"err-line", role:"alert" }, el("span", { text:S.error }),
    el("button", { class:"link", text:"Retry", onclick:() => reload() })) : null;
  out.replaceChildren(...parts([
    el("h1", { text:"Review" }),
    el("p", { class:"lead", text:"New businesses stay off the map until you approve them." }),
    err, el("div", { id:"s-new" }, newSection()), changedSection(), waitSection(), allSection()]));
  paintAllRows();
  if (S.ask && S.ask.focus) {
    S.ask.focus = false;
    const t = S.ask.kind === "reject" ? $("#reason") : $("#yes");
    if (t) t.focus();
  } else if (focusId && focusId.id) {
    const row = document.querySelector('[data-id="' + CSS.escape(focusId.id) + '"]');
    if (row) row.focus({ preventScroll:true });
  }
}

const DONE = { approve:"Approved", reject:"Rejected", pending:"Moved back to pending", "changes/reviewed":"Changes checked" };
const VERB = { approve:"approve", reject:"reject", pending:"move back to pending", "changes/reviewed":"mark the changes checked" };

async function act(b, action, body) {
  if (S.busy) return;
  S.busy = true; paint();
  try {
    await api("/businesses/" + encodeURIComponent(b.id) + "/" + action, body || {});
    S.ask = null;
    if (action === "changes/reviewed" || (S.pend && S.pend.items.some((x) => x.id === b.id))) S.open = null;
    toast(DONE[action] + ": " + b.name, true);
  } catch (e) {
    S.busy = false;
    if (e instanceof NotAdmin) return notAdmin();
    if (S.ask) { S.ask.err = e.message; S.ask.focus = true; }
    toast("Could not " + VERB[action] + " " + b.name + ": " + e.message, false);
    paint();
    return;
  }
  S.busy = false;
  await reload(["queue", "done"]);
  const row = document.querySelector('#s-new .item[data-i="' + S.cur + '"]');
  if (row && !S.ask) row.focus({ preventScroll:true });
}

// ---------- Keys (Screener: j/k move, 1 approve, 2 reject, Enter/o details) ----------
document.addEventListener("keydown", (e) => {
  if (e.key === "Escape") {
    if (!menu.hidden) { setMenu(false); avatar.focus(); return; }
    if (S.ask) { cancelAsk(); return; }
    if (S.open) { const id = S.open; S.open = null; paint(); const r = document.querySelector('[data-id="' + CSS.escape(id) + '"]'); if (r) r.focus(); }
    return;
  }
  if (e.ctrlKey || e.metaKey || e.altKey || !$("#app") || $("#app").hidden) return;
  const t = e.target;
  if (t && (t.tagName === "INPUT" || t.tagName === "TEXTAREA" || t.isContentEditable)) return;
  const items = S.pend ? S.pend.items : [];
  if (!items.length || S.busy) return;
  const b = items[S.cur];
  const move = (d) => {
    S.cur = Math.max(0, Math.min(items.length - 1, S.cur + d));
    markCur();
    const row = document.querySelector('#s-new .item[data-i="' + S.cur + '"]');
    if (row) { row.focus(); row.scrollIntoView({ block:"nearest" }); }
  };
  if (e.key === "j" || e.key === "ArrowDown" && t && t.closest && t.closest("#s-new")) { e.preventDefault(); move(1); }
  else if (e.key === "k" || e.key === "ArrowUp" && t && t.closest && t.closest("#s-new")) { e.preventDefault(); move(-1); }
  else if (e.key === "1" && !S.ask) { e.preventDefault(); act(b, "approve"); }
  else if (e.key === "2" && !S.ask) { e.preventDefault(); startAsk(b, "reject"); }
  else if ((e.key === "o" || (e.key === "Enter" && t && t.classList && t.classList.contains("item"))) && !S.ask) { e.preventDefault(); toggle(b.id); }
});

// ---------- Account menu ----------
const menu = $("#menu"), avatar = $("#avatar");
function setMenu(open) { menu.hidden = !open; avatar.setAttribute("aria-expanded", String(open)); if (open) $("#signout").focus(); }
avatar.addEventListener("click", (e) => { e.stopPropagation(); setMenu(menu.hidden); });
document.addEventListener("click", (e) => { if (!menu.hidden && !menu.contains(e.target)) setMenu(false); });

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
  $("#keys").hidden = !user;
  const email = user ? (user.email || "") : "";
  $("#who").textContent = email;
  avatar.textContent = (email[0] || "?").toUpperCase();
  avatar.setAttribute("aria-label", "Account " + email);
  if (user) {
    Object.assign(S, { pend:null, done:null, wait:null, pPage:0, dPage:0, wPage:0, loading:true, open:null, ask:null, cur:0, crowd:{}, ble:{} });
    paint(); reload();
  } else { $("#content").replaceChildren(); $("#signin-error").textContent = notice; }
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
<meta name="color-scheme" content="light dark">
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
<div id="keys" class="keys" aria-hidden="true" hidden><kbd>j</kbd><kbd>k</kbd><span>move</span><kbd>1</kbd><span>approve</span><kbd>2</kbd><span>reject</span></div>
<div id="account" class="account" hidden>
<button id="avatar" class="avatar" aria-haspopup="menu" aria-expanded="false" aria-controls="menu"></button>
<div id="menu" class="menu" role="menu" hidden><div id="who" class="email"></div><button id="signout" role="menuitem">Sign out</button></div>
</div>
</div></header>
<section id="gate" class="gate">
<img src="${ADMIN_ICON}" alt="">
<h1>QPeer admin</h1>
<p>Sign in with an admin Google account.</p>
<button id="signin" class="btn pri google">Sign in with Google</button>
<p id="signin-error" class="err" role="alert"></p>
</section>
<div id="app" hidden>
<main class="wrap" id="content"></main>
<div id="toast" class="toast" role="status" aria-live="polite" hidden></div>
</div>
<script type="application/json" id="cfg">${scriptJson(cfg)}</script>
<script type="module" nonce="${nonce}">${SCRIPT}</script>
</body>
</html>`;
}
