/**
 * The admin page (pilot, owner 2026-12-07): one server-rendered HTML page
 * with a little vanilla JS that reads and writes `/admin/api/*`. Plain
 * look from the design guide's light tokens (ink, grey, green only for
 * "approved", red for "rejected"), Mukta when installed, else the system
 * font. Every value from the database goes in with `textContent`, never as
 * HTML. Script and style carry the per-request CSP nonce.
 */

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
.pager { display:flex; gap:8px; margin-top:16px; }
table { border-collapse:collapse; width:100%; font-size:14px; }
th, td { text-align:left; padding:8px 10px; border-bottom:1px solid var(--outline); vertical-align:top; }
th { color:var(--muted); font-weight:600; }
.error { color:var(--error); margin:8px 0; }
.empty { color:var(--muted); padding:24px 0; }
`;

const SCRIPT = `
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
const day = (ms) => new Date(ms).toLocaleString("en-IN", { dateStyle:"medium", timeStyle:"short" });
const state = { tab:"businesses", page:0 };

async function api(path, body) {
  const res = await fetch("/admin/api" + path, body === undefined ? {} : {
    method:"POST", headers:{ "Content-Type":"application/json" }, body:JSON.stringify(body) });
  const data = await res.json().catch(() => null);
  if (!res.ok) throw new Error((data && data.message) || ("Error " + res.status));
  return data;
}

function showError(msg) { $("#error").textContent = msg || ""; }

function pager(data, load) {
  return el("div", { class:"pager" },
    el("button", { text:"Newer", ...(data.page === 0 ? { disabled:"" } : {}),
      onclick:() => { state.page--; load(); } }),
    el("button", { text:"Older", ...(data.hasMore ? {} : { disabled:"" }),
      onclick:() => { state.page++; load(); } }));
}

async function act(b, action) {
  let body = {};
  if (action === "reject") {
    const note = (prompt("Why is " + b.name + " not approved? The owner sees this.") || "").trim();
    if (note.length < 3) { if (note) alert("Write a short reason (3 letters or more)."); return; }
    if (!confirm("Reject " + b.name + "?\\n\\nReason: " + note)) return;
    body = { note };
  }
  try { await api("/businesses/" + encodeURIComponent(b.id) + "/" + action, body); showError(""); loadBusinesses(); }
  catch (e) { showError(e.message); }
}

function businessRow(b) {
  const where = b.location
    ? el("a", { href:"https://www.google.com/maps/search/?api=1&query=" + b.location.lat + "," + b.location.lng,
        target:"_blank", rel:"noopener noreferrer", text:"Map pin" })
    : el("span", { text:"No pin yet" });
  const owner = [b.ownerName, b.ownerPhone, b.ownerEmail].filter(Boolean).join(" · ") || "Owner unknown";
  const actions = el("div", { class:"actions" });
  if (b.verification !== "verified") actions.append(el("button", { class:"primary", text:"Approve", onclick:() => act(b, "approve") }));
  if (b.verification !== "rejected") actions.append(el("button", { class:"danger", text:"Reject", onclick:() => act(b, "reject") }));
  if (b.verification !== "pending") actions.append(el("button", { text:"Back to pending", onclick:() => act(b, "pending") }));
  return el("div", { class:"row" },
    el("h2", null, el("span", { text:b.name }), el("span", { class:"state " + b.verification, text:STATE[b.verification] })),
    el("div", { class:"meta" }, el("span", { text:(CATEGORY[b.category] || b.category) + " · " + (b.address || "No address") + " · " }), where),
    el("div", { class:"meta", text:"Owner: " + owner + (b.phone ? " · Business phone " + b.phone : "") }),
    el("div", { class:"meta", text:"Created " + day(b.createdAt) + " · " + b.queues + (b.queues === 1 ? " queue" : " queues")
      + (b.verifiedBy ? " · Last decision " + day(b.verifiedAt) + " by " + b.verifiedBy : "") }),
    b.verificationNote ? el("div", { class:"note", text:"Reason given: " + b.verificationNote }) : null,
    actions);
}

async function loadBusinesses() {
  const out = $("#content");
  try {
    const data = await api("/businesses?page=" + state.page);
    out.replaceChildren(
      el("p", { class:"summary", text:data.counts.pending + " pending · " + data.counts.rejected + " rejected · " + data.counts.verified + " approved" }),
      ...(data.items.length ? data.items.map(businessRow) : [el("p", { class:"empty", text:"No businesses yet." })]),
      pager(data, loadBusinesses));
  } catch (e) { showError(e.message); }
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
        el("a", { class:"csv", href:"/admin/api/signups.csv", text:"Download CSV" })),
      data.items.length ? el("table", null, el("thead", null, head), el("tbody", null, ...rows)) : el("p", { class:"empty", text:"No sign-ups yet." }),
      pager(data, loadSignups));
  } catch (e) { showError(e.message); }
}

function select(tab) {
  state.tab = tab; state.page = 0; showError("");
  for (const b of document.querySelectorAll("nav button")) b.setAttribute("aria-selected", String(b.dataset.tab === tab));
  (tab === "businesses" ? loadBusinesses : loadSignups)();
}
for (const b of document.querySelectorAll("nav button")) b.addEventListener("click", () => select(b.dataset.tab));
select("businesses");
`;

function escapeHtml(s: string): string {
  return s.replace(
    /[&<>"']/g,
    (ch) =>
      ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[
        ch
      ] ?? ch,
  );
}

export function adminPage(nonce: string, email: string): string {
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex">
<title>QPeer admin</title>
<style nonce="${nonce}">${STYLE}</style>
</head>
<body>
<header><h1>QPeer admin</h1><span class="who">${escapeHtml(email)}</span></header>
<nav role="tablist">
<button role="tab" data-tab="businesses" aria-selected="true">Businesses</button>
<button role="tab" data-tab="signups" aria-selected="false">Sign-ups</button>
</nav>
<main>
<p id="error" class="error" role="alert"></p>
<div id="content"></div>
</main>
<script nonce="${nonce}">${SCRIPT}</script>
</body>
</html>`;
}
