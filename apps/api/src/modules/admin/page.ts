/**
 * The admin page (pilot, owner 2026-12-07; Google sign-in 2026-12-08): a
 * static HTML shell with no data and a little vanilla JS. It signs in with
 * Google through the Firebase Web SDK (ES modules from www.gstatic.com,
 * pinned below), then reads and writes `/admin/api/*` with the ID token as
 * `Authorization: Bearer`. The Firebase web config comes in a
 * `<script type="application/json">` block. Plain look from the design
 * guide's light tokens (ink, grey, green only for "approved", red for
 * "rejected"), Mukta when installed, else the system font. Every value from
 * the server goes in with `textContent`, never as HTML. Script and style
 * carry the per-request CSP nonce.
 */

import { VERIFICATION_NOTE_MAX } from "@qpeer/shared";

/** Firebase Web SDK version loaded from the CDN (latest on 2026-12-08). */
export const FIREBASE_SDK_VERSION = "13.4.0";

/** Public Firebase web config for the page (from Worker vars). */
export interface AdminWebConfig {
  apiKey: string;
  authDomain: string;
  projectId: string;
  appId?: string;
}

const STYLE = `
:root { --surface:#FFFFFF; --low:#F3F4F5; --high:#E8EAEC; --ink:#111315; --muted:#5C6166;
  --outline:#D5D8DC; --you:#0A7D4F; --youSoft:#E3F3EB; --paused:#8A5300; --pausedSoft:#FFF1DA;
  --error:#B3261E; --errorSoft:#FCE8E6; }
* { box-sizing: border-box; }
body { margin:0; background:var(--surface); color:var(--ink);
  font: 16px/1.45 Mukta, system-ui, -apple-system, "Segoe UI", Roboto, sans-serif; }
header { display:flex; align-items:center; gap:16px; padding:16px 24px; border-bottom:1px solid var(--outline); }
header h1 { font-size:20px; margin:0; font-weight:700; }
header .who { margin-left:auto; color:var(--muted); font-size:14px; }
nav { display:flex; gap:8px; padding:12px 24px 0; }
nav button { border:1px solid var(--outline); background:var(--surface); color:var(--ink);
  border-radius:999px; padding:6px 16px; font:inherit; cursor:pointer; }
nav button[aria-selected="true"] { background:var(--ink); color:#FFFFFF; border-color:var(--ink); }
main { padding:16px 24px 48px; max-width:1100px; }
.summary { color:var(--muted); margin:4px 0 16px; }
.row { border:1px solid var(--outline); border-radius:12px; padding:14px 16px; margin-bottom:10px; }
.row h2 { font-size:17px; margin:0 0 2px; display:flex; gap:10px; align-items:center; flex-wrap:wrap; }
.meta { color:var(--muted); font-size:14px; }
.meta a { color:var(--ink); }
.state { font-size:13px; border-radius:999px; padding:1px 10px; font-weight:600; }
.state.pending { background:var(--pausedSoft); color:var(--paused); }
.state.verified { background:var(--youSoft); color:var(--you); }
.state.rejected { background:var(--errorSoft); color:var(--error); }
.note { font-size:14px; margin-top:4px; }
.actions { display:flex; gap:8px; margin-top:10px; flex-wrap:wrap; }
.actions button, .pager button, .csv { border:1px solid var(--outline); background:var(--surface);
  color:var(--ink); border-radius:999px; padding:6px 14px; font:inherit; font-size:14px; cursor:pointer; text-decoration:none; }
.actions button.primary { background:var(--ink); color:#FFFFFF; border-color:var(--ink); }
.actions button.danger { color:var(--error); }
button:disabled { opacity:.5; cursor:default; }
.ask { margin-top:10px; padding:12px; border-radius:10px; background:var(--low); }
.ask label, .ask p { display:block; margin:0 0 6px; font-size:14px; }
.ask textarea { width:100%; min-height:64px; padding:8px 10px; border:1px solid var(--outline);
  border-radius:8px; font:inherit; font-size:14px; background:var(--surface); color:var(--ink); }
.ask .actions { margin-top:8px; }
.ask .error { font-size:14px; margin:6px 0 0; }
.result { margin:0 0 12px; font-size:14px; }
.result.ok { color:var(--you); }
.result.bad { color:var(--error); }
.pager { display:flex; gap:8px; margin-top:16px; }
table { border-collapse:collapse; width:100%; font-size:14px; }
th, td { text-align:left; padding:8px 10px; border-bottom:1px solid var(--outline); vertical-align:top; }
th { color:var(--muted); font-weight:600; }
.error { color:var(--error); margin:8px 0; }
.empty { color:var(--muted); padding:24px 0; }
[hidden] { display:none !important; }
header .out { border:1px solid var(--outline); background:var(--surface); color:var(--ink);
  border-radius:999px; padding:4px 12px; font:inherit; font-size:14px; cursor:pointer; }
.gate { max-width:420px; margin:72px auto; padding:0 24px; text-align:center; }
.gate p { color:var(--muted); }
.google { display:inline-flex; align-items:center; gap:10px; border:1px solid var(--outline);
  background:var(--surface); color:var(--ink); border-radius:999px; padding:10px 22px;
  font:inherit; font-weight:600; cursor:pointer; margin-top:8px; }
.google:hover { background:var(--low); }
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
    if (k === "class") n.className = v; else if (k === "text") n.textContent = v;
    else if (k.startsWith("on")) n.addEventListener(k.slice(2), v); else n.setAttribute(k, v);
  }
  for (const k of kids) if (k) n.append(k);
  return n;
};
const CATEGORY = { clinic:"Clinic", lab:"Lab", service_centre:"Service centre", salon:"Salon",
  bank:"Bank", government:"Government office", other:"Other" };
const STATE = { pending:"Pending", verified:"Approved", rejected:"Rejected" };
const NOTE_MAX = ${VERIFICATION_NOTE_MAX};
const day = (ms) => new Date(ms).toLocaleString("en-IN", { dateStyle:"medium", timeStyle:"short" });
const state = { tab:"businesses", page:0 };

const auth = getAuth(initializeApp(JSON.parse($("#cfg").textContent)));
const provider = new GoogleAuthProvider();
provider.setCustomParameters({ prompt:"select_account" });
let notice = "";

class NotAdmin extends Error {}

/** Fetch with a fresh ID token (the SDK refreshes it when it is near expiry). */
async function authed(path, init = {}) {
  const user = auth.currentUser;
  if (!user) throw new NotAdmin();
  const token = await user.getIdToken();
  // no-store: after an action the list must show the new status.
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

async function failed(e) {
  if (e instanceof NotAdmin) {
    notice = (auth.currentUser && auth.currentUser.email ? auth.currentUser.email : "This account")
      + " is not allowed here. Sign in with an admin Google account.";
    await signOut(auth);
    return;
  }
  showError(e.message);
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
  } catch (e) { failed(e); }
}

function showError(msg) { $("#error").textContent = msg || ""; }

function pager(data, load) {
  return el("div", { class:"pager" },
    el("button", { text:"Newer", ...(data.page === 0 ? { disabled:"" } : {}),
      onclick:() => { state.page--; load(); } }),
    el("button", { text:"Older", ...(data.hasMore ? {} : { disabled:"" }),
      onclick:() => { state.page++; load(); } }));
}

// No alert/prompt/confirm: some in-app browsers block them (phone check
// 2026-12-08). Reject and Back to pending open a small panel in the row.
let open = null;    // { id, kind:"reject"|"pending", note }
let result = null;  // { text, ok } shown above the list after an action
let lastBusinesses = null;
let busy = false;
const DONE = { approve:"approved", reject:"rejected", pending:"moved back to pending" };
const VERB = { approve:"approve", reject:"reject", pending:"move back to pending" };

function openPanel(b, kind) {
  open = { id:b.id, kind, note:"" }; result = null;
  renderBusinesses();
  const f = document.querySelector(".ask textarea, .ask button");
  if (f) f.focus();
}

async function act(b, action, body) {
  if (busy) return;
  busy = true;
  for (const x of document.querySelectorAll("#content button")) x.disabled = true;
  try {
    await api("/businesses/" + encodeURIComponent(b.id) + "/" + action, body || {});
    open = null;
    result = { ok:true, text:b.name + " " + DONE[action] + "." };
    showError("");
  } catch (e) {
    if (e instanceof NotAdmin) { busy = false; return failed(e); }
    result = { ok:false, text:"Could not " + VERB[action] + " " + b.name + ": " + e.message };
  }
  busy = false;
  await loadBusinesses();
}

function rejectPanel(b) {
  const field = el("textarea", { id:"reject-note", maxlength:String(NOTE_MAX), required:"",
    oninput:(e) => { open.note = e.target.value; } });
  field.value = open.note;
  const err = el("p", { class:"error", role:"alert" });
  const send = () => {
    const note = field.value.trim();
    if (note.length < 3) { err.textContent = "Write a short reason (3 letters or more)."; field.focus(); return; }
    act(b, "reject", { note });
  };
  return el("div", { class:"ask" },
    el("label", { for:"reject-note", text:"Why is it not approved? The owner sees this." }),
    field, err,
    el("div", { class:"actions" },
      el("button", { class:"danger", text:"Reject", onclick:send }),
      el("button", { text:"Cancel", onclick:() => { open = null; renderBusinesses(); } })));
}

function pendingPanel(b) {
  return el("div", { class:"ask" },
    el("p", { text:"Are you sure? It goes back to pending." }),
    el("div", { class:"actions" },
      el("button", { class:"primary", text:"Yes", onclick:() => act(b, "pending") }),
      el("button", { text:"Cancel", onclick:() => { open = null; renderBusinesses(); } })));
}

function businessRow(b) {
  const where = b.location
    ? el("a", { href:"https://www.google.com/maps/search/?api=1&query=" + b.location.lat + "," + b.location.lng,
        target:"_blank", rel:"noopener noreferrer", text:"Map pin" })
    : el("span", { text:"No pin yet" });
  const owner = [b.ownerName, b.ownerPhone, b.ownerEmail].filter(Boolean).join(" · ") || "Owner unknown";
  const actions = el("div", { class:"actions" });
  if (b.verification !== "verified") actions.append(el("button", { class:"primary", text:"Approve", onclick:() => act(b, "approve") }));
  if (b.verification !== "rejected") actions.append(el("button", { class:"danger", text:"Reject", onclick:() => openPanel(b, "reject") }));
  if (b.verification !== "pending") actions.append(el("button", { text:"Back to pending", onclick:() => openPanel(b, "pending") }));
  const panel = open && open.id === b.id ? (open.kind === "reject" ? rejectPanel(b) : pendingPanel(b)) : null;
  return el("div", { class:"row" },
    el("h2", null, el("span", { text:b.name }), el("span", { class:"state " + b.verification, text:STATE[b.verification] })),
    el("div", { class:"meta" }, el("span", { text:(CATEGORY[b.category] || b.category) + " · " + (b.address || "No address") + " · " }), where),
    el("div", { class:"meta", text:"Owner: " + owner + (b.phone ? " · Business phone " + b.phone : "") }),
    el("div", { class:"meta", text:"Created " + day(b.createdAt) + " · " + b.queues + (b.queues === 1 ? " queue" : " queues")
      + (b.verifiedBy ? " · Last decision " + day(b.verifiedAt) + " by " + b.verifiedBy : "") }),
    b.verificationNote ? el("div", { class:"note", text:"Reason given: " + b.verificationNote }) : null,
    panel ? null : actions, panel);
}

function renderBusinesses() {
  const data = lastBusinesses;
  if (!data) return;
  // A panel whose business left this page (or changed) closes.
  if (open && !data.items.some((b) => b.id === open.id)) open = null;
  $("#content").replaceChildren(
    el("p", { class:"summary", text:data.counts.pending + " pending · " + data.counts.rejected + " rejected · " + data.counts.verified + " approved" }),
    result ? el("p", { class:"result " + (result.ok ? "ok" : "bad"), role:"status", text:result.text }) : null,
    ...(data.items.length ? data.items.map(businessRow) : [el("p", { class:"empty", text:"No businesses yet." })]),
    pager(data, () => { open = null; result = null; loadBusinesses(); }));
}

async function loadBusinesses() {
  try {
    lastBusinesses = await api("/businesses?page=" + state.page);
    renderBusinesses();
  } catch (e) { failed(e); }
}

async function loadSignups() {
  const out = $("#content");
  try {
    const data = await api("/signups?page=" + state.page);
    const head = el("tr", null, ...["Email", "Business", "Business name", "Type", "City", "WhatsApp", "Date"].map((t) => el("th", { text:t })));
    const rows = data.items.map((s) => el("tr", null,
      el("td", { text:s.email }), el("td", { text:s.isBusiness ? "Yes" : "No" }), el("td", { text:s.businessName || "" }),
      el("td", { text:s.businessType || "" }), el("td", { text:s.city || "" }), el("td", { text:s.whatsapp || "" }),
      el("td", { text:day(s.createdAt) })));
    out.replaceChildren(
      el("p", { class:"summary" }, el("span", { text:data.totals.all + " sign-ups · " + data.totals.businesses + " businesses   " }),
        el("button", { class:"csv", text:"Download CSV", onclick:downloadCsv })),
      data.items.length ? el("table", null, el("thead", null, head), el("tbody", null, ...rows)) : el("p", { class:"empty", text:"No sign-ups yet." }),
      pager(data, loadSignups));
  } catch (e) { failed(e); }
}

function select(tab) {
  state.tab = tab; state.page = 0; open = null; result = null; showError("");
  for (const b of document.querySelectorAll("nav button")) b.setAttribute("aria-selected", String(b.dataset.tab === tab));
  (tab === "businesses" ? loadBusinesses : loadSignups)();
}
for (const b of document.querySelectorAll("nav button")) b.addEventListener("click", () => select(b.dataset.tab));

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
$("#signout").addEventListener("click", () => { notice = ""; signOut(auth); });
getRedirectResult(auth).catch(signInError);

onAuthStateChanged(auth, (user) => {
  $("#gate").hidden = !!user;
  $("#app").hidden = !user;
  $("#signout").hidden = !user;
  $("#who").textContent = user ? (user.email || "") : "";
  if (user) select("businesses");
  else { $("#content").replaceChildren(); showError(""); $("#signin-error").textContent = notice; }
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
<style nonce="${nonce}">${STYLE}</style>
</head>`;
}

/**
 * The page shell. It holds no data, only the public Firebase web config;
 * with `cfg` null (no API key var) it only says sign-in is not configured.
 */
export function adminPage(nonce: string, cfg: AdminWebConfig | null): string {
  if (!cfg) {
    return `${head(nonce)}
<body>
<header><h1>QPeer admin</h1></header>
<main class="gate"><p id="not-configured">Admin sign-in is not configured.</p></main>
</body>
</html>`;
  }
  return `${head(nonce)}
<body>
<header><h1>QPeer admin</h1><span id="who" class="who"></span><button id="signout" class="out" hidden>Sign out</button></header>
<section id="gate" class="gate">
<p>Sign in with an admin Google account.</p>
<button id="signin" class="google">Sign in with Google</button>
<p id="signin-error" class="error" role="alert"></p>
</section>
<div id="app" hidden>
<nav role="tablist">
<button role="tab" data-tab="businesses" aria-selected="true">Businesses</button>
<button role="tab" data-tab="signups" aria-selected="false">Sign-ups</button>
</nav>
<main>
<p id="error" class="error" role="alert"></p>
<div id="content"></div>
</main>
</div>
<script type="application/json" id="cfg">${scriptJson(cfg)}</script>
<script type="module" nonce="${nonce}">${SCRIPT}</script>
</body>
</html>`;
}
