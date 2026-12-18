# QPeer v1: Backend Architecture

**Status:** agreed basis for building Steps 1–5 · **Date:** 15 October 2026

This document describes **how the backend is built**: where each kind of data lives, how requests flow, how the live queue works, how payments stay correct, and the conventions every module follows. The *what* is in `QPeer_v1_Requirements_Checklist.md` (IDs like `QUE-05` refer to it); the product view is in `QPeer_v1_High_Level_Design.md`.

When code and this document disagree, fix one of them in the same change.

---

## 1. Principles

1. **One owner per piece of data.** The live state of a queue belongs to that queue's Durable Object. Everything else (businesses, users, payments, ledger, history, analytics) belongs to D1. Nothing is written in two places as a source of truth.
2. **The server decides.** Prices, quotas, order, permissions and timestamps come from the backend, never from the app.
3. **Every write that can be retried is idempotent.** Payment notifications, allocation from payments and push sends can arrive twice without double effects.
4. **Money is append-only.** The ledger is never updated or deleted, only added to.
5. **Small, testable modules.** Route handlers are thin; logic lives in services and in the Durable Object, which are tested directly against local D1 and Durable Objects.
6. **Free-plan aware.** Short CPU per request, few D1 writes per request, no long-running work in request handlers.

---

## 2. Runtime Topology

```text
                       Android app (Expo)
          HTTPS + Firebase ID token │      │ WSS (live token updates)
                                    ▼      ▼
 ┌──────────────────────────── Worker "qpeer-api" ────────────────────────────┐
 │ Hono router · middleware (request id, log, auth, errors) · zod validation  │
 │ Route modules ─► Services ─► D1 (Drizzle)                                  │
 │                         └──► QueueDO stub (RPC / WebSocket fetch)          │
 │ scheduled() ─► cron jobs (expiry, reconciliation, push receipts)           │
 └─────────────┬──────────────────────────────┬───────────────────────────────┘
               │                              │
               ▼                              ▼
   D1 (SQLite, per environment)      QueueDO (one per queue, SQLite storage)
   businesses, users, queues,        live tokens, order, timers, EWMA, sockets,
   tokens (durable record),          outbox ──► D1 writes / Expo push
   payments, ledger, snapshots,
   analytics, devices
               ▲                              │
               │                              ├──► Expo Push API ─► FCM ─► phones
   Razorpay webhooks ─► Worker               │
   Worker ─► Razorpay Orders / Refunds API   └──► (alarm) grace expiry, flushes
```

| Component | Does | Does not |
|---|---|---|
| **Worker** | Auth, validation, business/map/payment logic, routing to QueueDO, webhooks, cron | Hold live queue state, keep timers |
| **QueueDO** | Single writer of one queue's live state: numbering, order, states, wait estimate, timers, live updates, alerts | Talk to Razorpay, check user permissions (the Worker does that before calling it) |
| **D1** | Durable records, queries across queues (map, history, analytics, ledger) | Hold the live order of a queue |

---

## 3. Code Layout (`apps/api/src`)

```text
src/
├── index.ts                  Worker entry: fetch (Hono app), scheduled (cron), exports QueueDO
├── app.ts                    createApp(deps): middleware + mounts route modules
├── env.ts                    Env type helpers, config access (vars/secrets)
├── middleware/
│   ├── request-context.ts    request id, structured log line
│   ├── auth.ts               Firebase verification + user upsert (existing logic moves here)
│   └── guards.ts             requireRegistered(), requireBusinessRole(businessId, role)
├── lib/
│   ├── errors.ts             AppError + error codes, onError handler
│   ├── validate.ts           parseBody/parseQuery with shared zod schemas → 400 on failure
│   ├── time.ts               now(), ms helpers (single clock source, mockable in tests)
│   ├── ids.ts                newId() (UUID v4)
│   ├── geo.ts                bounding box, geohash (distance comes from @qpeer/shared)
│   └── hmac.ts               HMAC-SHA256 helpers (Razorpay signatures) via WebCrypto
├── db/
│   ├── schema.ts             Drizzle tables (all D1 tables)
│   └── client.ts             db(env) helper
├── modules/                  one folder per checklist module
│   ├── identity/             routes.ts, service.ts            (M1)
│   ├── business/             routes.ts, service.ts            (M2)
│   ├── queue/                routes.ts, service.ts (Worker side of M3/M4/M5)
│   ├── map/                  routes.ts, service.ts            (M7)
│   ├── payments/             routes.ts, service.ts, razorpay.ts, webhook.ts (M8)
│   ├── insights/             routes.ts, service.ts            (M9)
│   ├── notifications/        expo-push.ts, devices service    (M6)
│   └── dev/                  routes.ts (seed-map / queue-ping helpers, `local` only) (M10)
├── queue/                    the Durable Object
│   ├── queue-do.ts           class QueueDO: RPC methods, fetch (WebSocket), alarm
│   ├── storage.ts            DO SQLite schema + typed queries
│   ├── ordering.ts           sort key, people-ahead query
│   ├── eta.ts                EWMA + range (pure; math shared with packages/shared)
│   ├── scheduler.ts          single-alarm scheduler
│   ├── outbox.ts             durable outbox → D1 writes + push sends
│   └── protocol.ts           WebSocket message types
└── cron/
    └── jobs.ts               expire stale orders, reconcile payments, push receipts, close queues
```

**Rule:** route files only parse input, call one service function, and shape the response. Services hold logic and are what tests call most.

---

## 4. Conventions

| Topic | Rule |
|---|---|
| IDs | UUID v4 strings for every entity. Queue **numbers** (`#47`) are separate integers, unique per queue **session**. |
| Time | **Unix epoch milliseconds (integer)** everywhere: D1, DO storage, API JSON. Drizzle columns use `mode: "timestamp_ms"`. The app formats times for display. *(The existing `users` table stores seconds; Step 1 migrates it.)* |
| Time zone | Business hours are stored as local times with a fixed zone `Asia/Kolkata` for v1. Day boundaries (sessions, analytics days) use IST. |
| Money | Integer **paise** (`amountPaise`). Never floats. Currency is always INR in v1. |
| JSON | `camelCase` in the API, `snake_case` in SQL columns (Drizzle maps them). |
| API paths | `/v1/...`, plural nouns, actions as sub-paths (`POST /v1/queues/:id/next`). |
| Lists | Cursor pagination: `?limit=` (default 20, max 100) and `?cursor=` (opaque). Response `{ items, nextCursor }`. |
| Validation | Every request body, query and response shape is a zod schema in `packages/shared`. Handlers never trust unparsed input. |
| Coordinates | `{ lat, lng }` in decimal degrees, WGS84. |
| Locale/text | User-facing error **messages** are produced by the app from error **codes**; the API returns codes plus a short English fallback. |

---

## 5. Request Lifecycle

```text
request
 → requestContext   : requestId (x-request-id), start timer
 → auth             : public routes skip; otherwise verify Firebase ID token → upsert user → c.var.user
 → route handler    : validate input (zod) → guard (role checks) → service call
 → service          : D1 via Drizzle and/or QueueDO RPC
 → response         : zod-shaped JSON
 → onError          : AppError → its status/code; anything else → 500 "internal"
 → log line         : { ts, requestId, method, path, status, ms, userId?, code? }
```

Public routes (no token): `GET /v1/health`, `POST /v1/webhooks/razorpay`. Everything else needs a valid Firebase ID token (anonymous users included).

---

## 6. Authentication and Authorization

**Authentication** (done in Step 0): Firebase ID token, RS256, issuer/audience = Firebase project, Google keys cached. The `users` row is created on first sight and updated only when token claims change.

**Authorization levels:**

| Level | Who | Guard | Can |
|---|---|---|---|
| `anonymous` | Any signed-in user, including anonymous | (auth only) | View map and business pages, join as walk-in, manage own tokens, register a push token |
| `registered` | `isAnonymous = false` | `requireRegistered()` | Everything above + reservations, payments, payment history, create a business |
| `staff` | Member of a business with role `staff` or `owner` | `requireBusinessRole(id, "staff")` | Queue console actions for that business's queues |
| `owner` | Member with role `owner` | `requireBusinessRole(id, "owner")` | Edit business, queues, settings; view analytics and earnings |
| `dev` | Any user, only when `ENVIRONMENT` is `local` (`wrangler dev`, tests) | `requireDevEnv()` | Seed-map / queue-ping endpoints |

- Guards resolve the business from the queue when the route is queue-scoped (`queueId → businessId`), so a staff member of business A can never act on business B (no ID-guessing).
- **Ownership of tokens:** a token can only be read, left or cancelled by the user it belongs to (`tokens.user_id`), or by staff of its business.
- The QueueDO never checks permissions itself. Only the Worker calls it, after the guards pass.

---

## 7. Errors

All errors are `{ error: <code>, message?: <fallback text>, requestId, details? }`.

| HTTP | Code | When |
|---|---|---|
| 400 | `invalid_input` | zod validation failed (`details` lists fields) |
| 401 | `unauthorized` | missing/invalid token |
| 403 | `forbidden` | authenticated but not allowed (role, ownership) |
| 403 | `registration_required` | anonymous user tried a registered-only action |
| 404 | `not_found` | entity missing **or** not visible to this user (no existence leaks) |
| 409 | `conflict` | generic state conflict |
| 409 | `already_in_queue` | user already holds an active token in this queue (`details.tokenId`) |
| 409 | `device_in_queue` | another account on the same phone (device hash) holds an active free walk-in token in this queue (C2; no token id is returned) |
| 409 | `queue_closed` / `queue_paused` / `queue_full` | joins rejected by queue state |
| 409 | `quota_full` | remote reservations quota reached for this hour |
| 409 | `priority_off` / `sold_out` | Priority Pass switched off, or the daily sales cap reached (Step 4) |
| 409 | `pass_limit` | this account or this phone (device hash) already bought a pass for this queue today (Step 4) |
| 409 | `invalid_state` | action not allowed in the token's/queue's current state |
| 422 | `too_far` / `mock_location` / `no_location_fix` | walk-in location check failed |
| 423 | `free_lane_blocked` | too many recent no-shows |
| 429 | `rate_limited` | too many requests |
| 502 | `payment_provider_error` | Razorpay call failed |
| 500 | `internal` | anything unexpected (logged with requestId) |

`AppError(status, code, message?, details?)` is thrown from services; `onError` maps it. Unknown errors never leak messages to clients.

---

## 8. Data Model (D1)

Columns are listed in logical order; every table also has `created_at` / `updated_at` unless noted. **Step** = the build step that adds the table.

| Table | Key columns | Indexes / constraints | Step |
|---|---|---|---|
| `users` | id, firebase_uid, is_anonymous, phone, email, display_name, free_lane_blocked_until | unique(firebase_uid) | 0 (migrate to ms in 1) |
| `businesses` | id, owner_user_id, name, category, address, phone, lat (nullable until pinned), lng, geohash, hours_json, status (`active`/`inactive`, owner toggle), public_stats (owner opt-in, Step 3), first_listed_at (set once, Step 3) | idx(status, lat, lng), idx(owner_user_id) | 1 |
| `business_members` | business_id, user_id, role (`owner`/`staff`) | pk(business_id, user_id), idx(user_id) | 1 |
| `queues` | id, business_id, name, status (`active`/`archived`), settings_json, settings_version | idx(business_id) | 1 |
| `queue_snapshots` | queue_id (pk), business_id, lat, lng, is_open, is_paused, waiting, eta_low_ms, eta_high_ms, now_serving, in_service (fix batch), updated_at | idx(lat, lng) | 2 |
| `tokens` | id, queue_id, session_id, business_id, user_id (null for triage), number, series (`R`/`P`/`T`), class, method (`walkin`/`remote`/`staff`), state, joined_at, called_at, served_at, ended_at, end_reason, payment_id, rev, device_hash (C2), expires_at (C4) | idx(user_id, state), idx(queue_id, session_id), unique(queue_id, session_id, series, number) | 2 |
| `devices` | user_id, expo_push_token, platform, device_hash (C2, optional), last_seen_at | pk(expo_push_token), idx(user_id) | 2 |
| `push_tickets` | id (Expo ticket id), token_id, expo_push_token, kind, sent_at, receipt_checked_at, status | idx(receipt_checked_at) | 2 |
| `free_lane_strikes` | id (outbox id), user_id, token_id, device_hash (C2), at (one row per no-show) | idx(user_id, at), idx(device_hash, at) | 2 |
| `outbox_receipts` | id (QueueDO outbox id), kind, applied_at — dedupe for additive analytics upserts | pk(id) | 2 |
| `payments` | id, user_id, queue_id, business_id, token_id, kind (`reservation`/`priority`/`upgrade`), amount_paise, device_hash (priority and upgrade, 2026-10-18), razorpay_order_id, razorpay_payment_id, status, refund_id, refund_paise (partial refunds), reason (`duplicate_payment` / `amount_mismatch` mark a stray row, §10.6), refund_attempts, refund_retry_at (refund backoff and lease, migration 0007), expires_at | unique(razorpay_order_id), unique(razorpay_payment_id), idx(user_id), idx(status, expires_at), idx(queue_id, device_hash, created_at) | 4 |
| `ledger_entries` | id, payment_id, business_id, kind (`capture`/`refund`/`forfeit`/`business_share`/`platform_share`), amount_paise, at | idx(business_id, at), idx(payment_id) — **append-only** | 4 |
| `webhook_events` | id (Razorpay event id), type, received_at, processed_at | pk(id) — dedupe | 4 |
| `analytics_hourly` | queue_id, business_id, hour_start (IST hour, epoch ms), joins, leaves, served, no_shows, cancels, sum_wait_ms, waits, sum_interval_ms, intervals, eta_hits, eta_total | pk(queue_id, hour_start), idx(business_id, hour_start) | 2 (written), 5 (read) |
| `ratings` | id, token_id, business_id, queue_id, user_id, lane (`regular`/`priority`), experience (1–5), service (1–5), created_at, reply_text, reply_at, reply_by (held per-rating replies; unused since the owner replaced them with one business note, 2026-12-06, kept so nothing is dropped). Replaces the older `reviews` (stars + text) row, superseded 2026-10-18. Migration `0009_step6_ratings`. | unique(token_id), idx(business_id, created_at) | 6 |
| `business_notes` | business_id, text (≤ 280), updated_at, updated_by — the business's one public note (owner decision 2026-12-06); clearing deletes the row. Migration `0010_business_notes`. | pk(business_id) | 6 |
| `crowd_counters` | id, business_id, label, token_hash (hex SHA-256; the token is shown once and never stored), group_size (real 1–3, default 1), service_points (int ≥ 1, default 1), created_at, revoked_at. Migration `0013_crowd_counters` (crowd counter demo, 2026-12-09); `0014_crowd_wait` (2026-12-10) added group_size and service_points and dropped quiet_max and busy_max (§12). | unique(token_hash), idx(business_id) | demo |
| `crowd_readings` | business_id, count, crowd_wait_min (real, computed when posted), counter_id, updated_at — one row per business; written only when count, crowd wait or counter change, or as a heartbeat at most every 2 min. Migration `0013`; `0014` added crowd_wait_min and dropped level (the level is read-time, §12). | pk(business_id) | demo |
| `rating_summary` | business_id, lane, count, experience_sum, service_sum, updated_at — +1 in the same batch as each rating; rebuilt from `ratings` (last 90 days) by the daily cron. The map and the business page read it instead of aggregating `ratings`. | pk(business_id, lane) | 6 |

**Settings JSON** (`queues.settings_json`, validated by a shared zod schema with defaults): `joinRadiusM` 150, `walkinQuotaPct` 50, `reservationFeePaise` 2000, Priority Pass (2026-10-18, all business-set, no platform limits): `priorityEnabled` false, `priorityFeePaise` 10000 (pass and upgrade price), `priorityPerRegular` N (whole number ≥ 1; the form prefills 2 when switched on; replaces the old "0 = off"), `priorityDailyCap` null (no cap), `priorityValidityMin` 0 (= today; else hours to days), `priorityCancelRefundPct` 50, `upgradeMinSavingMin` 5; `businessSharePct` 70, `graceMinutes` 10, missed-turn rejoin (R1, decided 2026-10-18): `rejoinDelayMin` 15 (penalty in minutes of service, turned into people at rejoin time, §9.4), `lateWindowMin` 15 (null = no limit; "I'm here" after the window → end of the line); `cancelWindowMin` 15, `counters` 1, `maxSize` 300, `serviceMinutesHint` 5, `triageDailyCap` 5, `paidPerUserCap` 2 (retired 2026-10-30, INC-065: still accepted and stored, never read; one active ticket per person per queue applies to paid reservations), `ticketValidityMin` 0 (C4: 0 = until the queue closes; else 1 h … 7 days from joining, presets 1 h, 2 h, 4 h, 8 h, 1 day, 2 days, 7 days in the app; max 10 080). Changing settings increments `settings_version`; the QueueDO receives the new settings and applies them to **new** tokens only (a token's `expires_at` is fixed at join).

**Step 4 data (2026-10-18):** token state `BOOKED`, `tokens.checked_in_at` (check-in or upgrade time), `tokens.session_id` empty while BOOKED (the pass gets its session and P number at check-in), `payments.device_hash`, `payments.refund_paise`.

**Migration 0005 (fix batch):** `tokens.device_hash`, `tokens.expires_at`, `free_lane_strikes.device_hash` (+ index), `devices.device_hash`, `queue_snapshots.in_service`. All nullable or defaulted, so the old Worker keeps working against the migrated D1 (migrate first, then deploy).

**Listed on the map** is derived, not stored: `status = active` AND the business has a pin AND at least one non-archived queue (BIZ-07). Responses include `listed: boolean` and, for owners, `missingForListing: ("pin" | "queue")[]`.

**Business hours** (`hours_json`): `{ mon: [{ from: "09:00", to: "13:00" }, ...], ... }` — multiple ranges per day, empty array = closed.

**Migrations:** Drizzle `drizzle-kit generate` → SQL files in `drizzle/migrations` → `wrangler d1 migrations apply DB --env <env> --remote`. Migrations are forward-only; demo data can be wiped (`npm run demo:reset -- --env demo --wipe-all`).

---

## 9. The Live Queue: QueueDO

One Durable Object per queue, addressed by `idFromName(queueId)`. All operations on a queue are serialized through it, which is what makes numbering atomic without locks.

### 9.1 Sessions

A **session** is one open→close cycle (normally one day). Opening a queue starts a session (`sessionId`), numbers restart at 1, and closing ends it (remaining tokens expire, paid ones are refunded). Analytics and history keep the `sessionId`.

**Auto-close (B20, INC-047).** An open (or paused) session closes by itself at `autoCloseAt(hours, openedAt)` (shared `hours.ts`): 30 min after the end of the **last** hours range of the IST day the session opened; if it opened after that (or on a closed day), at 23:59 IST of that day; never sooner than 30 min after opening. The DO keeps the business hours in `meta.hours` (sent by the Worker on open/queue create, on every hours edit, and by the 15-min cron) and closes on its own alarm; the cron (`modules/queue/auto-close.ts`, ≤ 40 open queues per run, stalest snapshot first) hands each open queue its hours and closes overdue sessions — the safety net for DOs that never got the hours (sessions opened before this code). The console shows a warning from 15 min before (`ConsoleState.autoCloseAt`); each **Keep open** (`POST /v1/queues/:id/keep-open`, staff) sets `keep_open_until = max(autoCloseAt, now) + 1 h`. Auto-close runs exactly the manual close (`closeCore`), including the C4 carry-over. Paid tokens it ends get `payment` outbox items (D1 `refund_due` / `forfeited`); the 15-min `refunds` cron makes the Razorpay refunds (Step 4).

**Ticket validity and carry-over (C4).** With `ticketValidityMin > 0` a token gets `expires_at = joinedAt + validity`. The alarm ends WAITING tokens whose validity ran out as `EXPIRED` / `validity` (also while the queue is closed). On close (manual or auto) a WAITING token with `expires_at > now` is **not** ended: it is marked `carried`, keeps its number, its old `sessionId` and its sort key, and stays WAITING in the DO (and in D1) while the queue is closed. Because sort keys only grow, carried tokens are at the front of their class when the next session opens, in their original order; triage still goes first. New tokens of the new session start at #1 (no clash: the D1 unique key includes the session). The console and ticket show a "Kept" marker; a carried token's overnight wait is not counted as a wait/ETA sample. CALLED and GRACE tokens end on close as before. Until-close tickets (`ticketValidityMin = 0`, the default) behave exactly as before.

**Priority holders at close (C6, decided 2026-10-18).** Checked-in priority tokens never carry over, even with a multi-day pass window: on close (manual, auto, or while paused) they end and get a full refund. BOOKED passes are not part of any session; they stay BOOKED until checked in or until their window ends (then `EXPIRED` / `validity`, no refund). The credit counter resets to 0 when a session opens.

### 9.2 DO storage (its own SQLite)

| Table | Contents |
|---|---|
| `meta` | key/value: queueId, businessId, sessionId, status (`closed`/`open`/`paused`), nextNumber per series, nowServing, settings JSON + version, EWMA mean/variance, lastCallAt, pausedSince, pausedTotalMs, lastNextUndo, hours (B20), keepOpenUntil (B20), priorityCredits (Step 4) |
| `tokens` | id, number, series, class, method, userId, state, sortKey, joinedAt, calledAt, counter, graceUntil, paymentOrderId, alertFlags, deviceHash (C2), expiresAt (C4), carried (C4) — schema v2 adds the last three with `ALTER`s; Step 4 adds checkedInAt, the `BOOKED` and `MISSED` states, missedAt and the `rejoined` flag |

**Now serving** (coordinator report 2026-10-16, INC-048; phone review 3, 2026-12-06): the CALLED token called last; null when nobody is at a counter or the queue is closed. (The earlier fallback to the last SERVED token, `lastServed`, showed "Now 4" 40 min after #4 was served; schema v5 drops it.) It is recomputed after every change, so a called token that leaves, is skipped, misses its turn or is undone stops showing at once. Snapshot, token views and console all read the same value.
| `intervals` | recent Next-to-Next intervals (last ~50) for the median used in outlier capping |
| `outbox` | id, kind (`d1_write` / `push`), payload JSON, attempts, nextAttemptAt |
| `hourly` | counters for the current IST hour (flushed through the outbox) |
| `claim_fails` | user_id, at — wrong claim tries (EXT-01, Step 6, schema v6); rows older than 10 min are pruned on the next try |

### 9.3 Token states

```text
BOOKED (Priority Pass, paid) ─check-in (GPS)─► WAITING (priority lane, P number)
   ├─cancel before check-in─► CANCELLED (refund at priorityCancelRefundPct)
   └─window ends───────────► EXPIRED (end reason `validity`, no refund)

WAITING ─next─► CALLED ─served─► SERVED
   │              └─no-show─► GRACE ─admit─► CALLED (front)  ─served─► SERVED
   │                              └─timer─► MISSED ─"I'm here" (once)─► WAITING (within lateWindowMin: behind
   │                                           │                          ceil(rejoinDelayMin ÷ avgServiceMin) ≥ 1;
   │                                           │                          after it: end of the line)
   │                                           └─close / business limit─► EXPIRED (+ strike if free walk-in; never carried over, R4)
   │            (a rejoined ticket that misses again: GRACE ─timer─► EXPIRED, + strike if free walk-in)
   ├─upgrade (paid)► WAITING (same token, priority lane at the upgrade time)
   ├─leave───────► LEFT
   ├─cancel──────► CANCELLED (refund decided by the Worker)
   ├─validity ran out (C4) ► EXPIRED (end reason `validity`)
   └─queue closed► EXPIRED   (unless still valid: carried over, stays WAITING; never for checked-in priority, C6)
```

Terminal: `SERVED`, `EXPIRED`, `LEFT`, `CANCELLED`. A token is **active** while `BOOKED`, `WAITING`, `CALLED`, `GRACE` or `MISSED`.

**MISSED and rejoin (decided 2026-10-18, Step 4; HLD §5.2 has the full rules and edge cases).** Same for walk-ins and remote joiners.
- No-show → GRACE with the existing `grace_started` alert (no new alert at grace start). Admit during GRACE → served right after the current person.
- GRACE timer → `MISSED`, not `EXPIRED` (`missedAt = now`). A MISSED token is out of the live order and is not counted as waiting. One `missed` push is sent (R3, §11). During GRACE the ticket shows a large server-corrected countdown "Come now — m:ss left" (the token view carries `graceUntil`).
- "I'm here" = `POST /v1/tokens/:id/rejoin { lat, lng, accuracy, mocked }` → the same GPS walk-in check as joining (location never stored; mocked rejected, R4) → DO `rejoin(tokenId, userId)` → `WAITING`. Position (R1, decided 2026-10-18): if `now − missedAt ≤ lateWindowMin` (or `lateWindowMin` is null), behind K WAITING tokens with K = max(1, ceil(`rejoinDelayMin` ÷ avgServiceMin)), where avgServiceMin is the queue's EWMA interval (cold start: `serviceMinutesHint`); fewer than K waiting → the end. After the window → the end of the line. K is taken at the moment of the rejoin. **Once per ticket** (a `rejoined` flag on the token). Simultaneous rejoins are ordered by the server receive time of a successful check (the DO serializes them).
- A missed priority or triage holder rejoins inside their own class range (the skip class rule, G1; R4). MISSED tokens never carry over at close, even with a multi-day `ticketValidityMin`: they expire at close (R4).
- Second miss (a rejoined token's GRACE ends), or no rejoin by queue close (or the business limit) → `EXPIRED`. Free walk-ins also get one no-show strike (existing rule: 3 in 30 days block free joins for 7 days, per user and per device hash). Paid tokens (remote, priority) get no strike: losing the fee is the penalty (C5, 2026-10-18).
- Only the owner's rejoin moves a token back. Staff never reposition it.
- Paid tokens: forfeit only when the token expires and the person never arrived. Served (even after a rejoin) = the fee paid for holding the place. Business cancel or early close → refund. Priority money rules: §10.5.
- Replaces the dropped idea "NEXT calls only checked-in people". Check-in is used only for rejoin after MISSED and for Priority Pass activation.

**BOOKED, check-in and upgrade (decided 2026-10-18, Step 4; HLD §5.2).**
- A pass is created only by `confirmPayment` (verify or webhook), never from the client alone. DO `book(...)` → `BOOKED`, no number, no session, not in the live order, not counted as waiting.
- Check-in = `POST /v1/tokens/:id/checkin { lat, lng, accuracy, mocked }` → the walk-in GPS check within `joinRadiusM` (mocked rejected, location never stored; a counter-QR photo alone is not enough) → DO `checkIn(tokenId, userId)` → `WAITING` in the priority lane, `checkedInAt = now`, next P number of the current session, signed ticket re-issued. Allowed only while the queue is open and the pass window is valid. After check-in the window no longer applies.
- Upgrade = `POST /v1/tokens/:id/upgrade` → Razorpay order → `confirmPayment` → DO `upgrade(tokenId)`: the same token moves into the priority lane at the upgrade time. Only from `WAITING`; if the token is no longer WAITING when the payment confirms → automatic full refund.
- One active token per user per queue (BOOKED counts). Buying a pass while holding a WAITING token is an upgrade, never a second token.

### 9.4 Order and "people ahead"

`sortKey = classRank * 1e15 + sequence * 1024`, where `classRank` is 0 for triage, 1 for priority, 2 for regular, and `sequence` increases per allocation (for remote reservations: at payment confirmation). The gaps of 1024 let a skip take a key between two neighbours; when a gap is used up, the waiting list is renumbered (`ordering.ts`).
- **People ahead** = `COUNT(*) WHERE state = 'WAITING' AND sortKey < mine`, using an index on `(state, sortKey)`. This is exact after leaves, cancels and skips, and fast for thousands of tokens, so the Fenwick tree from the early design isn't needed.
- **Priority limit** (superseded 2026-10-18 by the lane + credit rule below): a priority token's sequence was pushed back so that at most 1 priority entry is served per `priorityPerRegular` regular tokens.
- **Priority lane (decided 2026-10-18, Step 4).** Priority tokens are numbered in their own series (P1, P2…, `series = 'P'`). Their `sequence` is taken at check-in (or upgrade), so the lane is ordered by check-in time, not purchase time. Whether an upgraded token keeps its R number or takes a P number is an engine detail to settle in Step 4.
- **Next rule (credit counter).** `next` picks: triage head; else the priority-lane head if `priorityCredits ≥ N`; else the regular head; else (no regulars) the priority head. Each regular call does `credits = min(credits + 1, N)`; a priority call does `credits −= N` (never below 0). Triage calls change nothing. A regular call that ends as No-show still counts. `undoNext` restores the credit value from before the call. Credits start at 0 when a session opens (C1). Staff cannot call a chosen priority person; only `next` decides.
- **People ahead with the priority lane on.** For a priority token: triage ahead + priority tokens ahead in the lane + the regular calls still needed before each of those is due. For a regular token: a range (C3). Low = regulars ahead + triage + the priority calls that the credit rule will make for holders **already checked in**. High = as if every N-th call goes to priority (regulars ahead × (1 + 1/N), rounded up). Shared function in `packages/shared`, used by the DO, the purchase preview ("priority ~X · regular ~Y · save ~Z") and the upgrade offer (hidden below `upgradeMinSavingMin`). The load-test people-ahead invariant (§19.1) must use the same rule (Step 4 work).
- **Skip** (decided 2026-10-18, replaces "after the next N waiting tokens, N = 3") gives the token a new sequence behind K = max(1, ceil(`rejoinDelayMin` ÷ avgServiceMin)) WAITING tokens of its own class range, or the end if fewer wait. Same K and same avgServiceMin as the R1 rejoin (EWMA Next interval blended with the prior of §9.6: the 4-week average service time, or the configured service time with too few samples). K is fixed at the moment of the skip. The class rule (G1) stays.
- **Rejoin after MISSED** (R1, decided 2026-10-18) uses the same key mechanics and the same K as Skip: behind K WAITING tokens within the late window, else the end of the line (§9.3). Example: 3 min per person → behind 5; 30 min per person → behind 1. MISSED tokens are excluded from people ahead. When a called token becomes No-show or MISSED, nobody else's people-ahead changes. On a rejoin, only tokens behind the insert point get +1.

### 9.5 RPC interface (called only by the Worker)

| Method | Effect | Notes |
|---|---|---|
| `init(queueId, businessId, settings)` | Store identity + settings | Idempotent |
| `updateSettings(settings, version)` | New settings for new tokens | Ignores older versions |
| `open()` / `close()` | Start/end a session | `close` returns paid tokens to refund |
| `pause()` / `resume()` | Pause state, paused time excluded from ETA | |
| `allocate({ method, userId, cls, paymentOrderId?, deviceHash? })` | New token at the end of its class | Checks: open, not full, one active free token per user, a paid reservation only when the user has no active ticket here (`already_in_queue` + `tokenId`, INC-065; `paidPerUserCap` retired), **one active free walk-in per device hash (C2, `device_in_queue`)**, walk-in quota for `remote`. **Idempotent by `paymentOrderId`.** |
| `setHours(hours)` · `keepOpen()` · `autoCloseCheck(hours)` | B20 auto-close: store hours; push the auto-close 1 h later; cron safety net | `keepOpen` fails `invalid_state` when closed or hours unknown |
| `checkQuota(userId)` | Can a remote reservation be made right now? | Used before creating a Razorpay order: open, not full, no active ticket of the user here (any active state incl. BOOKED/MISSED → `already_in_queue` + `tokenId`), remote quota |
| `next(counter)` / `undoNext()` | Call the next token; undo within 30 s | Records interval. Step 4: picks by the credit rule (§9.4); undo restores the credits. |
| `book({ userId, paymentOrderId, deviceHash, validUntil })` | New Priority Pass in `BOOKED` (Step 4) | Only from `confirmPayment`. Checks: priority on, daily cap, one active token per user. **Idempotent by `paymentOrderId`.** |
| `checkIn(tokenId, userId)` | `BOOKED` → `WAITING` in the priority lane (Step 4) | Worker runs the GPS check first. Fails `invalid_state` if closed or the window ended. |
| `upgrade(tokenId, paymentOrderId)` | `WAITING` regular → priority lane at upgrade time (Step 4) | Idempotent by `paymentOrderId`; fails `invalid_state` if not WAITING (→ refund). |
| `skip(tokenId)` / `noShow(tokenId)` / `admit(tokenId)` / `served(tokenId)` | Staff actions | |
| `rejoin(tokenId, userId)` | "I'm here" after MISSED (Step 4) | Worker runs the GPS check first. Once per ticket; fails `invalid_state` otherwise. |
| `leave(tokenId, userId)` / `cancel(tokenId, userId)` | Customer actions | `cancel` returns whether a refund applies (inside cancel window) |
| `insertTriage()` | Free staff-only triage token | Daily cap |
| `addPerson(name)` | Staff "Add a person": a regular ticket with no account | Same refusals as a walk-in |
| `claim(checkCode, userId)` | EXT-01 (Step 6): the one active unowned staff-made ticket with this code (this session's or carried over) gets an owner | 5 wrong tries per user in 10 min → `rate_limited`; `already_claimed`, `invalid_state` (ended), `already_in_queue`, `conflict` (two such tickets share the code); a claimed ticket counts as the user's one free ticket here |
| `getToken(tokenId)` / `getState()` | Read live state | Used by token screen and console |
| `fetch(request)` | WebSocket upgrade for live updates | Hibernation API |

Every mutating method updates the token row, recalculates the wait estimate, enqueues outbox items, broadcasts to sockets and reschedules the alarm **within the same call**.

### 9.6 Wait estimate

- Each `next` records `interval = now − lastCallAt − pausedDuring`. Values are capped at 5× the median of the last 50 intervals; with fewer than 3 intervals so far, at 5× the prior (below) instead (2026-12-18: before, the first interval of a queue had no cap at all, and the demo room's was 8.5 h). No interval is recorded when the called token joined (or checked in) after the last call: the counter was free, so the gap measures an arrival, not a service (phone review 3, 2026-12-06).
- `ewma = α·interval + (1−α)·ewma` (α = 0.3), with matching exponentially weighted variance.
- **Prior (owner decided 2026-12-06):** the queue's **4-week average service time**, the same number as the stats card's "Avg service" but per queue: `SUM(sum_interval_ms) ÷ SUM(intervals)` over `analytics_hourly` rows of the last 28 days (one primary-key range read). The DO has no D1 access, so the Worker reads it when the queue **opens** (`openQueue` → `initQueueDO(…, now)` → `init({ serviceAvg })`) and the DO keeps it in `meta.service_avg` (no schema bump: a new key with a default). Queues open daily (B20 auto-close), so it is at most a day old; no cron push (it would cost a DO call per open queue every 15 min out of the cron's call budget). With fewer than 20 intervals in 28 days (`ETA_AVG_MIN_SAMPLES` = `STATS_MIN_SAMPLES`, the stats card's own bar) the prior is `serviceMinutesHint` from settings (`etaPriorMinutes`).
- **Cold start:** before 3 intervals exist, the per-person time is the prior.
- **Warm (2026-12-06):** per-person time = `(n·ewma + 5·prior) ÷ (n + 5)` (n = intervals so far; the prior weighs 5 intervals), never below max(1 min, 25% of the prior). A few quick calls in a row (no-show, mis-tap, test) can't drag the estimate to seconds. Skip/rejoin K (§9.4) uses the same per-person time (`currentRate`). **σ** is the EWMA's standard deviation, but never above the per-person time (`ETA_MAX_SIGMA_SHARE` = 1, 2026-12-18). Why: the mean is blended and floored, the variance was not. After one long interval, quick calls pull the EWMA mean to seconds (the per-person time sits at its floor) while the variance shrinks only by 0.7 per interval and even grows at first; the demo room showed σ 604 s with a 1-min per-person time after 23 intervals, and "0 min – 10 h 8 min" with 5 ahead two days earlier.
- For a token with `k = peopleAhead + 1`: `expectedCall = now + k·mean − elapsed`; range = `k·mean ± 1.28·σ·√k`, low clamped to "now". `elapsed` is the active time since the last call **only while a token is CALLED**, and at most 75% of one mean. With nobody at a counter nothing is subtracted (before 2026-12-06 the time since a call 40 min earlier was, and 3 waiting read "under a minute").
- **With the priority lane on (C3, 2026-10-18):** `k` is a range (§9.4); the low end of the wait uses the low `k`, the high end the high `k`. Regulars also see "Priority lane on · 1 in N".
- **Be-back-by** = expected call − 5 min buffer. **Leave-home-by** = expected call − (straight-line distance ÷ 20 km/h) − 10 min buffer.
- The math lives in `packages/shared` (pure functions) so the app can display consistent values; the DO is the source of the numbers it sends.
- ETA accuracy for analytics: when a token is called, record whether the call time fell inside the range shown at join.
- **Crowd chain (2026-12-10, §12):** a crowd counter's wait uses this per-person time, read back from the D1 snapshot (midpoint ÷ (waiting + 1)) without a DO call; the shown wait of a place with a fresh crowd reading is max(this queue wait, the crowd wait).
- **One wait text everywhere (B19, INC-046/049).** Every surface (map pill, card, list, business page, join screen, console; the ticket for its own range) formats the DO's range with the shared `live-text.ts`: the midpoint as "~N min". A summary's durations are measured at its `updatedAt`, so `waitRangeAt` ages them the way the DO's estimate ages: only while someone is at a counter (`inService` > 0), and by at most 75% of one per-person time (per-person ≈ midpoint ÷ (waiting + 1)); with nobody at a counter not at all. A 30 s old snapshot and the live summary give the same text, and a queue where staff stopped calling never counts down to "under a minute" (phone review 4, 2026-12-06: 86 waiting, snapshot 2 h old, shown as "< 1 min" and ranked first, because the age was subtracted without a floor). **Stale:** a summary with people waiting (or someone at a counter) unchanged for max(30 min, 2 per-person times) is stale (`waitIsStale`); "Shortest waits near you" and sort-by-wait put stale queues after every fresh known wait (`waitSortKey`). The server does not refresh snapshots on the cron: the aged numbers already equal the DO's, and a refresh would hide the staleness (`updated_at` is the last real change). With 0 waiting: "No wait" when nobody is at a counter, "Next in ~N min" when someone is (`inService`, now in `QueueLiveSummary`, `MapQueue` and `queue_snapshots.in_service`).

### 9.7 Single-alarm scheduler

A DO has one alarm. The scheduler computes the earliest of:
- the next grace expiry,
- the next snapshot flush (only while the queue changed since the last flush; at most every 30 s),
- the next outbox retry,
- the next "head back now" alert time for any token,
- the hourly analytics flush (top of the IST hour),
- the next ticket validity end (C4),
- the auto-close time of the open session (B20),

and calls `setAlarm(earliest)`. `alarm()` handles everything due, then reschedules. Alarms survive DO restarts.

### 9.8 Outbox (DO → D1 and push)

The DO never writes to D1 or sends pushes inline in a way that could be lost. Instead it writes an **outbox row in its own storage in the same operation** as the state change, then drains the outbox immediately (best effort) and again on the alarm (retry with backoff: 5 s, 30 s, 2 min, 10 min, then every 30 min).

Two drains, each chained (never two at once of the same kind):
- **Rows** (`token_upsert` + `snapshot`): ≤ 50 items per **D1 batch**, each batch bounded by an 8 s timeout (idempotent, so a late success plus a retry is harmless). A mutating RPC waits for this drain — at most 5 s — so the caller's D1 token row normally exists when the response arrives (the Worker's `GET /v1/tokens/:id` reads D1 first).
- **Side** (`push`, `analytics`, `strike`): runs in the background (`ctx.waitUntil`) after the row drain queued before it, so tickets and strikes always find their token row. Pushes per round (≤ 25) go together: one device lookup, one Expo call, one ticket write. The alarm and `flushOutbox()` (tests, load-test reset) await both.

Before an inline drain the alarm is set no earlier than the first backoff (5 s) for the new items — a safety net in case the drain dies, not a second drain racing it. RPCs and drains slower than 1 s log their phase timings (`queue-do.slow-rpc` / `queue-do.slow-drain`: op, queue id, ms, counts — no user data); the Worker logs slow joins as `queue.join.slow` (D1 / checkJoin / allocate ms).

| Outbox kind | Target | Idempotency |
|---|---|---|
| `token_upsert` | D1 `tokens` | upsert by token id, guarded by a per-token `rev` that only goes up (never move backwards) |
| `snapshot` | D1 `queue_snapshots` | upsert by queue id with `updated_at` guard |
| `analytics` | D1 `analytics_hourly` | additive upsert keyed by (queue_id, hour_start); each outbox item applied once (outbox id inserted into `outbox_receipts` in the same batch) |
| `strike` | D1 `free_lane_strikes` | insert with outbox id as row id |
| `forfeit` / `refund_request` | Worker payments service (via D1 `payments` status + cron pickup) | payment status transitions are idempotent |
| `push` | Expo Push API | dedupe by (token id, alert kind) flag set before sending |

### 9.9 Live updates (WebSocket protocol)

- The app opens `wss://…/v1/queues/:queueId/live?tokenId=…` (or `?console=1` for staff) with `Authorization: Bearer <Firebase ID token>` on the upgrade request — never a token in the URL (§23). The Worker authorizes, then forwards the upgrade to the DO.
- Hibernation API: `ctx.acceptWebSocket(ws, ["t:<tokenId>" | "console"])`; the attachment stores `{ kind, tokenId }`.
- Server → client messages (`protocol.ts`, `LiveMessage` zod union in shared):
  - `{ type: "token", token: TokenView }` — personal state: number, state, peopleAhead, nowServing, etaLow/High, beBackBy, counter (leaveHomeBy is computed by the app)
  - `{ type: "queue", console: ConsoleState }` — full state for staff consoles
  - `{ type: "pong" }` — reply to the client's `{"type":"ping"}` heartbeat (every 30 s), sent by the Hibernation auto-response
- Clients reconnect with backoff and always refetch `GET /v1/tokens/:id` after reconnecting (TOK-02, TOK-03). The socket is a fast path, never the only path.
- **Ordering:** every `TokenView` carries `rev`, the token's own revision (the same counter that guards D1 upserts; it goes up on every change of that token, never down). Socket messages, HTTP answers and refetches can arrive out of order, so the app keeps the view with the highest `rev` (`newerTokenView` in shared; equal rev → the incoming view, which has a fresher position/ETA). A left or ended ticket therefore never flips back to WAITING.
- Fan-out: on each change, sockets for tokens within the first ~20 positions get an update immediately; others at most every 30 s (they don't need every Next).

---

## 10. Payments (Razorpay, test mode)

### 10.1 Payment states

```text
created ──(captured, verified)──► captured ──► allocated
   │                                  │            ├──► refunded   (cancel in window, queue closed)
   │                                  │            └──► forfeited  (no-show expired)
   │                                  └──(allocation impossible)──► refunded (quota race)
   ├──(failed)──► failed
   └──(30 min unpaid)──► expired
```

### 10.2 Flow

1. **Create order** `POST /v1/queues/:id/orders { kind }` — `requireRegistered`; DO `checkQuota`; amount from queue settings; create Razorpay order (receipt = our payment id); insert `payments` row `created` with `expires_at` = now + 30 min. For `kind: priority` (and `POST /v1/tokens/:id/upgrade`, kind `upgrade`) the body carries `deviceHash`; the Worker checks priority on, not sold out, 1 pass per account **and** per device hash per queue per IST day (`pass_limit`), and stores `device_hash` on the payment (§10.5).
2. **App pays** with Razorpay Checkout using the order id.
3. **Client confirmation** `POST /v1/payments/verify { orderId, paymentId, signature }` — verify `HMAC_SHA256(orderId|paymentId, keySecret)`; then `confirmPayment(orderId, paymentId)`. The signature alone is not money: `confirmPayment` fetches the payment from Razorpay; not captured (and not capturable) → `409 invalid_state` with `details.paymentStatus`, nothing recorded.
4. **Webhook** `POST /v1/webhooks/razorpay` — verify `X-Razorpay-Signature` = `HMAC_SHA256(rawBody, webhookSecret)` **on the raw body before parsing**; dedupe by event id in `webhook_events`; `payment.captured` / `order.paid` / `payment.authorized` → `confirmPayment(...)` with the signed payment entity; `refund.processed` → mark refund done; `refund.failed` → back to `refund_due` (§10.6). An unknown order is logged and answered 200.
5. **`confirmPayment`** (shared by 3, 4, the 15-min recovery and the daily reconcile; idempotent): only a Razorpay `captured` payment counts; an `authorized` one of the order's amount is captured first (Capture API). The order's first captured payment becomes its payment: D1 status → `captured`; DO `allocate(... paymentOrderId)` (priority: `book`, upgrade: `upgrade`); on success → `allocated` + token id; on `quota_full`/`queue_closed`/… → refund via API → `refunded`. Ledger rows are written in one D1 batch with the status change. Any other captured payment on the order, or one of the wrong amount, is a stray (§10.6), refunded in full.
6. **Cancel** (`TOK-05`/`PAY-07`): DO `cancel` says whether the window applies → Refunds API → `refunded`.
7. **Forfeit**: DO expiry of a paid token → outbox → payment `forfeited` + ledger `forfeit`, `business_share`, `platform_share`.
8. **Queue closed**: DO `close` returns paid active tokens → refunds.

### 10.3 Ledger rules

- **Capture:** `capture +amount`, `business_share +amount×pct`, `platform_share +rest` (rounded so the shares add up exactly).
- **Refund:** `refund −amount`, plus negative `business_share` and `platform_share` entries reversing the capture split.
- **Forfeit:** a `forfeit` marker entry (amount 0); the capture split stands — the business keeps its share.
- Business earnings = sum of its `business_share` entries in the period.
- **Ledger only for now:** every payment lands in Qpeer's Razorpay account, and the business share (demo 70%) is never paid out. Step 7 moves it to Razorpay Route transfers to the business's linked account (decided 2026-11-14, §23).
- Never update or delete ledger rows. Corrections are new rows.

### 10.4 Reconciliation (cron, daily)

- Payments `captured` for more than 10 minutes without a token → retry `confirmPayment`, else refund and flag.
- Payments `created` past `expires_at` → `expired`.
- Fetch Razorpay payments for the last day (test mode) and compare with D1: every captured or authorized payment that is not its order's recorded payment goes through `confirmPayment` (missed capture → ticket or refund; second payment or wrong amount → stray refund); log mismatches.
- **Every 15 min** (`recover_orders`, G3): captured payments without a ticket for 2+ min are confirmed again; our orders still `created` / `failed` / `expired` from the last 2 h (≤ 15 per run, the one checked longest ago first) are looked up with `GET /orders/:id/payments` and any paid attempt is confirmed. So a lost webhook plus a dead phone costs ≤ 15 min, not a day.
- **Call budget** (INC-064): every scheduled run shares one budget of 40 outbound calls (each Razorpay call and each `refund_issued` push), see §14. Recovery, refunds and the daily scan stop cleanly when it is used up and the next run continues; an order lookup that did not happen is not rotated, so it is asked first next time. In the daily run the provider scan comes before reconcile's own due-refunds step.

### 10.5 Priority Pass and upgrade money rules (decided 2026-10-18, Step 4)

| Case | Payment | Ledger |
|---|---|---|
| Served | `allocated` stays; fee kept | capture split stands (demo 70/30) |
| Customer cancels a BOOKED pass | `refunded` (partial) at `priorityCancelRefundPct` (default 50) via the Refunds API, `refund_paise` set | `refund −refund_paise` + reversing shares in proportion |
| Never checked in by the end of the window | `forfeited` | `forfeit` marker |
| Checked in, missed, never rejoined | `forfeited` (no no-show strike, C5) | `forfeit` marker |
| Checked in, queue closed before serving (also closed while paused, C6) | `refunded` (full), automatic | full refund entries |
| Business cancels or closes early | `refunded` (full), automatic | full refund entries |
| Upgrade confirmed after the token left WAITING | `refunded` (full), automatic | full refund entries |

- Checked-in priority tokens never carry over; `close` returns them for a full refund (C6).
- **Anti-misuse:** the pass is tied to the buyer's account (no transfer). `payments.device_hash` is recorded for `priority` and `upgrade`, and the 1-pass-per-queue-per-day rule is checked per user and per device hash. This extends the C2 device-hash rule, which so far ignored paid flows. Every call is logged with its time (audit for staff favouritism).

### 10.6 Payment edge cases (review of 2026-10-29)

A **stray** is a captured Razorpay payment that buys nothing: a second captured payment on an order already paid by another one, or a payment of the wrong amount. It gets its own `payments` row (`id = stray_<razorpay payment id>`, the order's kind, its real amount, `reason` `duplicate_payment` or `amount_mismatch`, `razorpay_order_id = <order id>:<payment id>` so the order's own row stays unique), a capture split and a full refund that reverses it. It nets to zero in the ledger and shows in both payment histories. Refunds hold a 2-min lease on `refund_retry_at` (no two refunds at once); after a failure the same column holds the backoff (next 15-min run, then 15 min, 30 min, 1 h … 6 h) and `refund_attempts` counts failures; from the 3rd failure on each one logs `refund_stuck` (error, alert on it). A live refund with our receipt is reused; a refund is capped at the captured amount minus Razorpay's other live refunds of the payment.

Tests are in `apps/api/test/payments-edge.test.ts` (names quoted in short).

| Situation | Behaviour | Test |
|---|---|---|
| Verify of an `authorized` payment (auto-capture off) | Captured via the Capture API, then the ticket | "verify of an authorized payment …" |
| Verify with a valid signature, payment failed at Razorpay | `409 invalid_state` (`details.paymentStatus`), nothing recorded | "verify with a valid signature of a failed payment …" |
| Razorpay unreachable at verify | `502 payment_provider_error`, nothing recorded; a retry works | "verify while Razorpay is unreachable …" |
| Webhook `payment.authorized` | Captured and confirmed; the later `payment.captured` is a no-op | "webhook payment.authorized …" |
| Authorized for a wrong amount | Never captured (Razorpay releases the hold), error log | "authorized for an amount other than the order's …" |
| Two captured payments on one order (UPI retry) | One ticket; the other is a `duplicate_payment` stray, refunded in full | "UPI retry: two captured payments …" |
| The duplicate seen again (verify, webhook, reconcile) | One refund only; its verify answers with the order's ticket | "the duplicate seen again …" |
| Two payments confirmed at the same time | One ticket, one capture set, one refund | "two captured payments confirmed at the same time …" |
| Verify and webhook of one payment at the same time | One ticket, one capture ledger set | "concurrent verify + webhook …" |
| Webhook lost and no verify (phone died) | 15-min `recover_orders` confirms it | "webhook lost and the app never verified …" |
| Authorized payment found by the 15-min run | Captured, then the ticket | "an authorized payment found by the 15-min run …" |
| Order expired, payment captured late | Confirmed (ticket, or full refund if impossible) by webhook or the 15-min run | "order expired …" (2 tests), "a late capture whose ticket can no longer be made …" |
| Order older than 2 h | Left to the daily reconcile, which confirms it | "orders older than 2 h …" |
| Webhook for an order not in D1 | Logged, `200` (no retry storm); confirmed by the 15-min run once the row exists | "webhook for an order we don't know …" |
| DO made the ticket, D1 `allocated` update failed | Payment stays `captured`; the next run/verify completes it, same ticket | "DO made the ticket but the D1 status update failed …" |
| Captured amount ≠ order amount | `amount_mismatch` stray, actual amount refunded in full, error log; the order stays unpaid | "captured amount ≠ order amount …" |
| Order asked again, its payment captured but unconfirmed | Confirmed now; `409 already_in_queue` with `details.tokenId` | "order requested again while its payment is captured …" |
| Captured payment stuck without ticket, order asked again | Finished now; `409 already_in_queue` | "a captured payment stuck without its ticket …" |
| Unpaid order asked again | Same order returned (no paid attempt at Razorpay) | "an unpaid order …" |
| Pass already booked / upgrade already paid | `409 already_in_queue` with the ticket id | "Priority Pass already booked …", "Skip ahead already paid …" |
| `payment.failed`, then a retry succeeds on the same order | One ticket | "payment.failed, then a retry succeeds …" |
| `refund.failed` | Back to `refund_due`; the 15-min run makes a new refund; one live refund | "refund.failed → back to refund_due …" |
| Webhook replay, same event id | No effect | "webhook replay with the same event id …" |
| Refunds keep failing | Backoff; no attempt before it ends; `refund_stuck` after 3 failures | "refunds keep failing …" |
| Two refund attempts at once | One Razorpay refund | "two refund attempts at the same time …" |
| Refund larger than captured, or after a manual refund | Capped at what is left | "a refund asked for more than captured …" |
| Partial % refund of an odd fee | Whole paise; refund and reversed shares add up exactly | "partial % refund of an odd fee …" |
| Logs | Ids and codes only: no signature, body, token or secret | "verify, webhook and refund logs …" |

**One active ticket per person per queue, paid reservations included** (owner, 2026-10-18; enforced for reservations 2026-10-30, INC-065). A reservation order when the user already has any active ticket in the queue (BOOKED, WAITING, CALLED, GRACE or MISSED) → `409 already_in_queue` with `details.tokenId` (the app opens that ticket). If such a ticket appears between the order and the payment, `confirmPayment` gets `already_in_queue` from the DO and refunds the payment in full (reason `already_in_queue`). `paidPerUserCap` is retired: the settings schema still accepts and stores it, nothing reads it. A free walk-in while holding a paid reservation is still allowed (§23, "Walk-in while holding a pass").

| Situation | Behaviour | Test |
|---|---|---|
| Reservation already allocated (app lost the answer), Pay again | `409 already_in_queue` + `tokenId`, no new Razorpay order | "reservation already allocated by the webhook …" |
| Free ticket or booked pass, then a reservation order | `409 already_in_queue` + that ticket's id | "a free ticket or a booked Priority Pass also blocks …" |
| Active ticket made after the reservation order, then paid | Refunded in full, reason `already_in_queue`; the other ticket untouched | "an active ticket made after the order was created …" |

Partial refunds are whole paise: the outbox's `refund_paise = CAST((amount_paise × pct) / 100 AS INTEGER)` (D1 binds the percentage as a REAL; before 2026-10-29 a 33 % refund of ₹99.99 stored 3299.67, INC-062).

---

## 11. Notifications

- `devices` holds Expo push tokens per user (upsert on app start and on token change; removed on sign-out) — ALR-02.
- Sending: the DO outbox calls the Expo Push API (`https://exp.host/--/api/v2/push/send`) in batches of up to 100, stores ticket ids in `push_tickets`; an hourly cron checks receipts and deletes `DeviceNotRegistered` tokens.
- Alert kinds (ALR-03): `head_back`, `next`, `called`, `grace_started`, `refund_issued`, `queue_paused`, `queue_closed`. Each is sent at most once per token (flag set in the DO before sending). `grace_started` ("you were called, come now") is also the alert for the missed-turn flow; there is no new alert at grace start.
- `missed` (R3, decided 2026-10-18, Step 4): sent once when a token becomes MISSED: "You missed your turn. Tap I'm here when you arrive."
- Android channel `queue-alerts` (high importance) is created by the app; the payload names it.

---

## 12. Map and Discovery

- `GET /v1/map?minLat&minLng&maxLat&maxLng[&category][&openNow=1][&limit]` (any signed-in user) → **one** D1 statement (`modules/map/service.ts`): a CTE picks listed businesses (status `active`, has pin, ≥ 1 active queue) inside the box through `idx(status, lat, lng)`, nearest to the box centre first, `limit + 1` rows; the outer select joins their active queues and `queue_snapshots`. `limit` defaults to 200 (max 300); `truncated: true` tells the app to zoom in. Each box side may be at most 1.5° (else 400 `invalid_input`). `openNow` is evaluated in SQL with **the same rule as the badge** (B16, INC-043): some active queue's snapshot is open and not paused, whatever the hours; so the limit applies after the filter. `isOpenNow` in responses still reports the hours (information only); the app shows "Open (after usual hours)" when a queue is open outside them (shared `openLook`). `GET /v1/queues/:id` adds `business.isOpenNow` and `business.todayHours` for the join screen. Response `MapResponse { items: MapBusiness[], truncated, serverTime }`; no user-specific data. The request log records the path only, never the box.
- Business detail `GET /v1/businesses/:id` → profile + queues with snapshots + `isOpenNow` + `todayHours` + `stats` (MAP-05: `servedCount`, `avgWaitMs` = Σwait/waits, `avgServiceMs` = Σinterval/intervals, `etaAccuracyPct` = eta_hits/eta_total, over the last 28 days of `analytics_hourly`; each average null below 20 samples). **MAP-06 visibility:** members always get `stats`; non-members get it once the business has been listed for 14 days (`businesses.first_listed_at`) or when the owner set `publicStats` (`PATCH /v1/businesses/:id { publicStats }`), otherwise `stats: null`.
- `GET /v1/queues/:id` exposes `joinRadiusM` to everyone (the only public queue setting). Step 4 adds the public Priority Pass fields: `priority: { enabled, perRegular, feePaise, soldOut }` for the "Priority lane on · 1 in N" label.
- **Ratings (decided 2026-10-18, built in Step 6, 2026-12-06).** `POST /v1/tokens/:id/rating { experience: 1–5, service: 1–5 }` → 201 `{ rating }` (owner of a `SERVED` token, guests included; within 3 days of being served; once per token: `unique(token_id)` → 409 `already_rated`; not served or too late → 409 `invalid_state`; someone else's ticket → 404). The row stores the ticket's lane (`priority` for Priority Pass and upgraded tickets, else `regular`). When D1 hasn't caught up with the call yet, the Worker asks the QueueDO for the token's state. `GET /v1/tokens/:id` adds `rating: { given, rateUntil }` for the owner of a served ticket; `GET /v1/me/tokens` adds `rateUntil` and `rated`. **Numbers:** over the last 90 days, from `rating_summary`. Map items carry `rating: { experienceAvg, count } | null` = regular customers' experience only (the one number on map rows, Home rows and search results). `GET /v1/businesses/:id` carries `ratings: { windowDays, regular, priority }` (RT1 split; a lane is null until it has 5 ratings, RT2) and `note: { text, updatedAt } | null`, the business's one public note. Stars only, no text. **Business side:** `GET /v1/businesses/:id/ratings` (owner and staff) → every lane's count (averages still need 5) + the newest 20 ratings (no rater). **Business note (owner decision 2026-12-06, replaces per-rating replies):** `PUT /v1/businesses/:id/note { text ≤ 280 after trimming }` (owner; staff 403, others 404; guests 403 `registration_required`) → `{ note }`; empty text clears it (`note: null`). Table `business_notes` (one row per business: text, updated_at, updated_by; migration `0010_business_notes`). `POST /v1/ratings/:id/reply` is gone; the `ratings.reply_*` columns stay, unused (no destructive migration). There is no delete — §23.
- **Claim code (EXT-01, decided 2026-12-06, Step 6; code alone since the follow-up of the same day).** `POST /v1/queues/:id/claim { checkCode }` (registered users; guests 403 `registration_required`, as for a Priority Pass) → `{ token }` with its signed ticket. The person scanned the queue's QR, so the queue is known and the slip's code alone names the ticket: check codes are unique among a queue's active tickets (the DO redraws on a collision when it issues one, index `tokens_check_code_idx`, storage schema v7). The QueueDO looks up the code among the queue's active tickets (this session's and carried-over ones) and this session's ended ones: the one active **staff-made** ticket with no owner gets `user_id` = the caller (same place in the line; alerts go to the caller's devices from now on; the D1 row's `user_id` is filled once by the outbox upsert, never replaced). Two active unowned staff tickets with one code (issued before codes were unique) → 409 `conflict` "show the slip at the counter", never a guess, not counted as a wrong try. An old build's `number` field is accepted and ignored for one release. Wrong code → 404 with `details.triesLeft`; 5 wrong tries per person per queue in 10 min (DO table `claim_fails`, storage schema v6) → 429 `rate_limited` with `details.retryAt` (counted even for the right code then). Already on a phone (or a phone ticket) → 409 `already_claimed`; ended → 409 `invalid_state`; the caller already holds a ticket here → 409 `already_in_queue`. The same person claiming again gets the ticket again. The check code itself is unchanged: it still works at the counter (staff rejoin, ticket check).
- **Business approval (pilot, owner 2026-12-07; VER-05/06).** `businesses.verification` is `pending` (default for every new business), `verified` or `rejected` (+ `verification_note`, `verified_at`, `verified_by` = the admin's email; migration 0011 set every business that existed then to `verified`). **Discovery shows only `verified`** businesses: the map statement filters `biz.verification = 'verified'`, and search, Home "Shortest waits", kind-tile counts and every list of open places are built from the map payload. Pending and rejected businesses work fully through direct links: queue QR / `q/[id]` join, `GET /v1/queues/:id`, `GET /v1/businesses/:id`, console, Insights (`isListed` is unchanged). Members see `verification` and (rejected) `verificationNote` in `BusinessView`. `POST /v1/businesses/:id/ask-review` (owner): rejected → pending (the note stays for the admin); pending → no change; verified → 409 `invalid_state`. Load-test owners' businesses start `verified` (the run checks them on the map); the demo seeds and the local seed-map (`/v1/dev/seed-map`) create `verified` businesses.
- **Admin page (pilot).** `/admin` (outside `/v1`, no Firebase token) serves one HTML page with a little vanilla JS (`modules/admin/`): tab Businesses (pending, then rejected, then verified; newest first; 50 per page; name, category, address, Google Maps link to the pin, owner name/phone/email, created date, active queues; Approve, Reject with a required reason (3–200 characters, asked inline), Back to pending (confirmed inline); "Changed since approval" with Looks fine — redesign and change tracking 2026-12-08, §23) and tab Sign-ups (totals, newest first, CSV download with formula cells defused). JSON at `/admin/api/businesses[?page][&status]`, `POST /admin/api/businesses/:id/{approve,reject,pending,changes/reviewed}`, `/admin/api/signups[?page]`, `/admin/api/signups.csv`. **Sign-in (owner 2026-12-08, replaces Cloudflare Access):** `GET /admin` is a static shell with no data: a "Sign in with Google" button and the public Firebase web config (`ADMIN_FIREBASE_API_KEY`, `ADMIN_FIREBASE_AUTH_DOMAIN` (empty → `<FIREBASE_PROJECT_ID>.firebaseapp.com`), `FIREBASE_PROJECT_ID`, optional `ADMIN_FIREBASE_APP_ID`) in a `<script type="application/json">` block; with an empty API key it only says "Admin sign-in is not configured". The page loads the Firebase Web SDK 13.4.0 as ES modules from `www.gstatic.com`, signs in with `GoogleAuthProvider` + `signInWithPopup` (`signInWithRedirect` when the popup is blocked), shows the email and a Sign out button, and calls the JSON routes with `Authorization: Bearer <getIdToken()>` (the SDK refreshes the token); the CSV is fetched the same way and saved from a Blob (no token in a URL). **Every `/admin/api/*` request** needs a Firebase ID token checked by the Firebase verifier the app uses (§17: issuer/audience = `FIREBASE_PROJECT_ID`, Google's keys) — never the demo or load-test verifiers, in any env — with `firebase.sign_in_provider` `google.com`, `email_verified` exactly `true` and the lowercased `email` in `ADMIN_EMAILS`. Anything else is 403 `forbidden` with no detail (unknown `/admin/api` paths too; other unknown `/admin/*` pages 404). Failures count per IP (`adminAuthIp`, §15): past the limit the IP gets 429 without its token being checked. Actions must be `application/json` from the same origin (no cross-site form posts). Every `/admin` response is `no-store`, `X-Frame-Options: DENY`, `Referrer-Policy: no-referrer`; the page CSP is `default-src 'none'; script-src 'self' 'nonce-…' https://www.gstatic.com https://apis.google.com; style-src 'nonce-…' https://fonts.googleapis.com; font-src https://fonts.gstatic.com; connect-src 'self' https://identitytoolkit.googleapis.com https://securetoken.googleapis.com https://www.googleapis.com; frame-src https://<authDomain> https://www.openstreetmap.org; img-src 'self' data:; base-uri 'none'; form-action 'none'; frame-ancestors 'none'` (the Auth SDK's popup/redirect flow loads Google's gapi loader from apis.google.com and frames `https://<authDomain>/__/auth/iframe`; the Google account chooser is a popup window, never framed, so accounts.google.com is not listed).
- **Waitlist (pilot).** `POST /v1/waitlist` (public, for the product page on Cloudflare Pages) `{ email, isBusiness?, businessName?, businessType?, city?, whatsapp?, source?, website? }` → always 200 `{ ok: true }` (never says whether the email was known). Email trimmed + lowercased, one row per email in `waitlist` (a second sign-up updates the row; empty fields keep earlier values). `website` is a hidden honeypot: filled → 200, nothing stored. Bad input → 400 `invalid_input`. CORS: `OPTIONS` and `POST` only, `Access-Control-Allow-Origin` echoed for origins in `WAITLIST_ORIGINS` (exact, or a one-label wildcard `https://*.<project>.pages.dev`; `*` and `*.pages.dev` are ignored). 5 per IP per hour (§15).
- **Crowd counter (demo, 2026-12-09, branch `feat/crowd-demo`).** A camera box at a business (the demo: `tools/crowd-counter`, YOLOX-tiny on a laptop; frames stay in its memory) posts head counts. `POST /v1/crowd { count: int 0–10000 }` with `Authorization: Bearer <counter token>` (`qpc_` + 256 random bits, base64url); not a Firebase route — the token is the only credential (`modules/crowd`, mounted before the auth middleware). Unknown, malformed or revoked token → 401 `unauthorized`; 1 reading per 1 s per counter (`crowdCounter`, §15) → 429 `rate_limited`; bad body → 400. **Crowd → wait → level, one chain (owner 2026-12-10, branch `feat/crowd-wait`, migration `0014_crowd_wait`; replaces the per-counter `quiet_max`/`busy_max` limits, which meant nothing in the real world: "9 people = Quiet" at a hospital, and a pin could read "Packed · No wait"):**
  1. people ahead = `ceil(count ÷ group_size)` — `crowd_counters.group_size` (real 1–3, default 1): people per customer, e.g. companions at a clinic;
  2. crowd wait (min) = people ahead × per-person minutes ÷ `crowd_counters.service_points` (int 1–20, default 1: counters serving the room at once), rounded to 0.1. Inputs are clamped (group 1–3, per-person 0–120, points a whole 1–20), so a bad value never divides by zero;
  3. shown wait = **max**(the app queue's own wait, the crowd wait); a tie goes to the queue;
  4. level = from the shown wait: **Quiet `< 10` min, Busy `10 ≤ w ≤ 30`, Packed `> 30`** (9.9 Quiet, 10 Busy, 30 Busy, 30.1 Packed; constants in `packages/shared/src/crowd.ts`).
  - **Computed at write time** in `POST /v1/crowd`, so `/v1/map` reads one number. **Per-person minutes** (no QueueDO call): the token lookup is one statement that also joins the business's active queues, their `queue_snapshots` row and `json_extract(settings_json, '$.serviceMinutesHint')`. An open queue's snapshot range is the DO's wait for a new joiner, (waiting + 1) per-person times, so midpoint ÷ (waiting + 1) = the DO's current blended rate (§9.6: EWMA + 4-week average, or the hint); while someone is at a counter the DO has already taken up to 75% of one per-person time off, so it is then a lower bound (the same rule as `live-text`'s per-person time). Several open queues → their average. No open queue with a range → the average hint of the active queues; no queue → 5 min. Note: a queue's per-person time is Next-to-Next, so a queue called from several counters already includes them; set `service_points` for counters the app queue doesn't see (walk-ins served at other windows).
  - `crowd_readings` stores `count`, `crowd_wait_min`, `counter_id`, `updated_at` (the `level` column is gone: the level depends on the queue's wait at read time). One upsert writes only when the count, the crowd wait or the counter changed, or when the row is ≥ 2 min old (heartbeat). The answer `{ count, crowdWaitMin, shownWaitMin, level, waitSource, stored }` carries the same shown wait and level the app shows for the place right now (its snapshots summarised as the map does), so the counter's own screen agrees with the phone.
  - **Read side:** `/v1/map` items (a `LEFT JOIN crowd_readings` in the one map statement) and `GET /v1/businesses/:id` carry `crowd: { count, crowdWaitMin, updatedAt } | null` — null without a reading or when it is older than 5 min (counter offline) — and the combined view `shownWaitMin` (number | null), `level` (`quiet`/`busy`/`packed`, null without a fresh crowd: a place without a counter shows its queue wait alone, as before) and `waitSource` (`"queue"` | `"crowd"` | null). The queue side is the map summary (`summarizeQueues`: the open, not paused queue with the shortest wait; waiting over all queues) through `waitMinutes` (`live-text.ts`: 0 for "No wait", the aged midpoint otherwise, null when nobody can join). Both are pure functions in `packages/shared` (`businessShownWait`), so the app computes the same at its own `now`, and B19 holds: when the crowd drives, every surface says the same "~N min".
  - **Admin:** `GET /admin/api/businesses/:id/crowd-counters` (newest first + the latest reading, even stale), `POST …/crowd-counters { label, groupSize?, servicePoints? }` → 201 `{ counter, token }` (token shown once; `groupSize` 1–3, default 1; `servicePoints` whole 1–20, default 1), `POST …/crowd-counters/:counterId/revoke` (also deletes the reading that counter wrote). The admin page's "Crowd counter" block (end of a business's details) asks "People per customer" and "Service points", lists them, shows the reading as "Now 24 people · crowd wait ~32 min".
  - **App** (JS only): the map pin says "~32 min wait · Packed" (or "No wait · Quiet", "Paused · Busy"); result rows say "Open · about 32 min" with a level tag ("Packed") and the quiet note "estimated from crowd" while the crowd drives; Home "Shortest waits" rows show the shown wait and the tag and sort by it; the business page says "~32 min wait · Packed" with "estimated from crowd · ~24 here · updated 1 min ago" under it, and its queue lines say "Open · about 32 min"; the join screen's hero says "~32 min wait" (from the cached map list's crowd) instead of "No wait". The demo build refreshes the map every 5 s (`EXPO_PUBLIC_MAP_POLL_MS`). D1 cost: about 1 rate-limit write per reading plus a reading write on change (4 demo counters: a few thousand rows per hour of demo at most).
  - **Migration 0014:** adds `group_size`, `service_points`, `crowd_wait_min`; deletes the old readings (live data, rewritten within seconds); drops `quiet_max`, `busy_max` and `crowd_readings.level` with SQLite `ALTER TABLE … DROP COLUMN` (D1 supports it; none of them is indexed). The pre-0014 Worker reads those columns, so on an env that runs it (demo), apply 0014 and deploy back to back: in between, `/v1/map` and `POST /v1/crowd` fail.
- **Bluetooth gate (stage 1 demo, owner approved 2026-12-14, branch `feat/ble-gate-stage1`, migration `0015_ble_gate`).** A receiver at a service room's door (the demo: the laptop, `tools/crowd-counter/ble_gate`, `bleak`) hears QPeer beacons: service data under the 128-bit UUID `fd32458a-cc90-47d9-917e-7b8c98725d47` (`QPEER_BLE_SERVICE_UUID`, shared `ble.ts`) holding an 8-character ASCII id. It smooths the RSSI itself (3 s exponential average; near above −65 dBm for 2 s; gone below −80 dBm or unheard for 30 s, 20 s in demo mode) and sends only events. `POST /v1/ble/events { beaconId, type: "arrived" | "seen" | "left", rssi?, at? }` (`seen`: stage 2 ids only, see "Id switch" below) with `Authorization: Bearer <receiver token>` (`qpb_` + 256 bits; only its SHA-256 in `ble_receivers`; wrong/revoked → 401; 120 per minute per receiver, `bleReceiver`), `GET /v1/ble/state` (60 per minute, `bleState`) for its screen. The Worker maps the id to a ticket of the receiver's queue in **one** function, `resolveBeacon(queueId, beaconId)`: stage 1 reads `ble_bindings` (beacon id primary key → token id, `expires_at`; made by the demo seed); stage 2 adds rotating ids from a per-ticket secret there (next bullet). Unknown ids and ids of another queue's tickets → `unknown_beacon`, no change. QueueDO (schema v8: `tokens.arrived_at`, `here_at`, meta `early_call`, hourly `ble_arrived`/`ble_left`): `arrived` on a CALLED ticket sets `arrived_at` (at the counter = the ticket check) and marks any earlier arrived CALLED ticket served; on a WAITING ticket that got the early call while someone arrived is still CALLED it serves that person, then auto-next; any other WAITING ticket is only noted (`here_at`). `left` on an arrived CALLED ticket → SERVED. **Auto-next** (queue setting `autoNext`, default false; admin page switch or `PATCH /v1/queues/:id`, no app switch yet) runs the same code as Next after a served from the gate. **Early call:** an arrival schedules `arrived_at + 0.2 ×` the per-person time (§9.6) on the single alarm; then the next WAITING ticket in call order gets `come_now` ("You're next · #N" / "Come to the door now."), once per ticket (alert bit 256); no state change. Console tokens carry `arrivedAt`/`hereAt`, the console `earlyCall`. Admin: `GET|POST /admin/api/businesses/:id/ble-receivers`, `POST …/ble-receivers/:id/revoke`, `POST /admin/api/queues/:id/auto-next { autoNext }`, block "Bluetooth gate". Demo: `POST /v1/demo/ble/seed { reset, bind }` / `npm run demo:ble-seed` ("Demo · Eye Clinic Room 1", `demoBusinessId(201)`); guide `tools/crowd-counter/BLE_DEMO.md`.
- **Bluetooth gate stage 2, slice 1: server (owner approved 2026-12-14, branch `feat/ble-stage2-server`, migration `0016_ble_stage2_secret`).** The QPeer app will advertise a rotating id itself (slices 2–3); the server side:
  - **Per-ticket secret.** 16 random bytes (hex) in `tokens.beacon_secret`, in the QueueDO (schema v9) and in D1 (the outbox `token_upsert`; `COALESCE`, never replaced). Made when a ticket gets an owner: walk-in and reservation (`allocate` with a user), Priority Pass at booking (kept through check-in), claim of a staff-made slip (the claim adds it). Staff "Add a person" and urgent cases have none until claimed. Carry-over keeps the row, so the secret. Only the **owner's** views carry `beacon: { secret, epochSec: 0, windowSec: 300, serviceUuid }` (`TokenView.beacon`, schema `BleBeacon`): the owner's HTTP answers (join, claim, check-in, rejoin, upgrade, leave/cancel by the owner, `GET /v1/tokens/:id` when the caller is the DO's owner, the payment answer to its payer) and the owner's token socket (`authorizeLive` checks the owner). Staff answers (add person, urgent case, staff rejoin, staff `GET /v1/tokens/:id`), console, map and everyone else: never. An ended ticket's view has no beacon. Never logged. Since slice 3 only in a queue with a live receiver; an owner view without a beacon says `beaconOff: true` (never `beacon: null`: app builds before 1.0.1 know an object only and would refuse the whole ticket).
  - **Rotating id** (shared `beaconIdFor`, `ble.ts`): 8 bytes = `0x51 0x50` ("QP", a fixed tag for receivers) + the first 6 bytes of HMAC-SHA256(secret, window), window = ⌊(unix s − epochSec) ÷ 300⌋ as an 8-byte big-endian unsigned integer. 300 s is my estimate (tune it). Two HMAC implementations behind one `HmacSha256` type: the shared `beaconIdFor` is pure JS (`@noble/hashes`, already in the app for device hashes) and is what the app calls; the Worker uses Web Crypto (`apps/api/src/lib/beacon.ts`). A test checks both give the same bytes, plus a fixed vector (secret `00112233…eeff`, window 5 901 234 → `5150bb9a1704acca`).
  - **Wire format** (`BleBeaconId`): the receiver sends 8 ASCII characters when every byte is A–Z/0–9 (`QPDEMO01`), else 16 lowercase hex characters. `ble_gate` keeps tagged ids byte-exact (never upper-cases them) and shows rotating ids shortened (`5150…acca`) on its page and in its log.
  - **Resolver.** `resolveBeacon(env, queueId, beaconId, now)` stays the one place: an id with the QP tag first goes to the queue's QueueDO (`QueueDO.resolveBeacon(idHex)`), which compares it with the ids of its **active tickets that have a secret**, current window first, then outward: −1, +1, −2, −3 (`acceptedWindows`, `BLE_WINDOWS_BEHIND` = 3, `BLE_WINDOWS_AHEAD` = 1), on the DO's clock; −4 and +2 fail. One window either way is clock skew; the two more behind are for a phone whose id switch runs late (1.0.2, 2026-12-18: an Oppo with Android 16 took the service's wake lock away and sent one id for 18 minutes), so an id up to 15 minutes old still resolves (the orchestrator's choice, an estimate). The answer carries the window the id belongs to, not the current one, so the id switch rule below compares ids' own windows. Only that queue's tickets are candidates, so another queue's beacon is `unknown_beacon`. Ids are cached in DO memory per (secret, window) (`BeaconIdCache`; windows older than −3 are dropped): at most 5 HMACs per active ticket per window, the first event of a window pays them. Accepting older ids also means a recorded id can be replayed for 20 minutes instead of 10. Then the stage 1 static binding (`ble_bindings`, ASCII ids only) as the fallback for the demo.
  - **Id switch.** The receiver can't link a phone's old id to its new one; only the server can. It keeps the newest window heard per ticket (`tokens.beacon_window`, the window of the id, not the time it was heard) and ignores `left` for an older one: a late phone's stale id that goes quiet after its new id was heard is an id switch, not a leave. A phone with a strong signal sends `arrived` again with its new id. A weak one (in a bag at −70 dBm, kept present by the hysteresis) never would, so the receiver sends **`seen`** for a rotating id that is not near but stays above −80 dBm for 2 s: once, and again only after a `left`. `QueueDO.seen` changes no ticket state, count or early call. For a ticket already present (CALLED with `arrived_at`, or WAITING with `here_at`) it notes the window and answers `present`; for anyone else it notes nothing and answers `ignored`. After `seen` the receiver always sends `left` when that id goes (below −80 dBm or unheard for the leave time), whatever the answer was, so a lost answer can't leave a person at the counter for ever; `left` for someone who is not present does nothing. All events go through one first-in-first-out outbox, so `seen` for the new id (about 2 s after the switch) normally reaches the server before `left` for the old one (30 s after, 20 s in demo mode). A `seen` that fails (offline, 429, 5xx) is sent again after 5 s while the id is still heard. Static demo ids never send it; older receivers without it work as before. All phones switch at the same moment, on a minute boundary, and each costs two events in that minute, so `bleReceiver` is 120 per minute (50 phones, an estimate, + 20 spare). Limit: two receivers on one queue don't know of each other, so a `left` from either one counts.
  - **Wake messages** (`BleWakeKind`, `BleWakeData` in shared): silent, high-priority data-only Expo pushes through the same outbox/push pipeline (§9.8, §11): `{ to, data, priority: "high", contentAvailable: true }`, no `title`/`body`/`sound`/`channelId`. Expo documents a message with only `data` as a headless background notification for the app's `registerTaskAsync` task, also when the app is terminated (iOS needs `contentAvailable`; Android: FCM high priority). [unverified on a phone: slice 3 checks that nothing is shown.] `data`: `{ kind: "ble_start", v: 1, tokenId, queueId, placeName }` or `{ kind: "ble_stop", v: 1, tokenId, queueId, state }`. `ble_start`: a ticket with a secret and an owner that is ≤ 3 from the front of the call order (`BLE_START_PEOPLE_AHEAD`), or CALLED / in GRACE, whichever comes first (checked in `afterChange`), once (alert bit 512, not reset by skip/rejoin). `ble_stop`: the ticket ends (SERVED, LEFT, CANCELLED, EXPIRED: in `change()`), once (bit 1024), for every ticket with a secret and an owner, also when no start went out. Undo of a served clears both bits (start again now, stop again at the next end). A user without devices gets nothing (no device found); ownerless tickets queue nothing. Wake pushes get `push_tickets` rows like alerts (receipts, dead devices). Since slice 3 only a queue with a live receiver sends them, and two stops do not end the ticket: at close (a carried-over ticket stays WAITING) and when the last receiver is revoked, every started ticket gets `ble_stop` and both bits are cleared, so the next open or a new receiver can start it again.
- **Bluetooth gate stage 2, slice 3: the app (branch `feat/ble-stage2-app`, app 1.0.1).** A customer with a ticket walks to the counter and is checked in with the phone in the pocket, also with the app closed.
  - **Server: only queues with a live receiver.** The secret is still made for every owned ticket; `beacon` and the wakes need the QueueDO meta flag `ble_receiver`. The DO reads it from D1 itself (`syncBleReceiver`: a live row in `ble_receivers`), one check at a time, so the last check started decides and two receivers on one queue need no counting. It runs after a receiver is created or revoked and at every open (which heals a missed call); a failed read keeps the last answer. A DO from before the flag reads it once at its next start, so existing receivers need no re-seeding. No D1 migration. Turned on: owner sockets get the beacon at once, others at the next view, and the start wake goes to those who qualify.
  - **Background task** (`apps/mobile/src/lib/ble-task.ts`, loaded by the app's own entry `index.ts` before `expo-router/entry`, so it exists in a headless start). Payload on Android (expo-notifications 57, `RemoteMessageSerializer.toBundle`): the raw FCM message, `{ notification: null, data: { dataString, body, … }, … }`, our `data` as a JSON string in both `data.body` and `data.dataString`. `parseBleWake` (shared) reads it and tolerates other nestings. `ble_start` starts from the saved ticket with no network call; only a ticket saved without its secret is fetched, once, 4 s at most.
  - **One decision** (shared `ble-checkin.ts`: `decideBle`, pure and tested; carried out by `apps/mobile/src/lib/ble-checkin.ts`, `reconcile`). It compares the tickets saved on the phone with the running service: at every saved view, at app start, when the app comes back, and on each wake. Start: CALLED, GRACE, or WAITING with ≤ 3 before (`peopleAhead` is the place in the same predicted call order the server's wake uses) while the queue is not closed. A wake newer than the saved view wins over it. Keep: once on, a ticket skipped further back or missed stays on until it ends. Stop: ended, no beacon in a fresh view, queue closed, sign-out. At start and on return the app also asks the server about these tickets, so a lost `ble_stop` is made up for. Two tickets: called first, then fewest before.
  - **Schedule:** 36 windows (3 h, an estimate) are handed over at once, since nobody extends them with the app dead; capped at the validity end of a ticket that is not called yet. A running schedule is replaced when the new one lasts 30 min longer.
  - **Stop in the notification** counts for that ticket until the person turns it on again on the ticket screen. The native side keeps the note on disk (the app may be dead), JS moves it to its own storage.
  - **Views:** `newerTokenView` keeps a known beacon when a newer view of the same active ticket does not mention it; `beaconOff` (or null) drops it. The secret is saved with the ticket in the app's private storage.
  - **Ticket screen:** from 3 before or called, one row with one action (permission, then Bluetooth, in one tap; settings; turn on again) or one quiet line. It never asks by itself, and the counter code and the staff work as before.
  - **App 1.0.2 (2026-12-18, Oppo CPH2757, Android 16).** (1) The beacon service switches ids from an AlarmManager alarm too (`BeaconAlarmReceiver`; exact when "Alarms & reminders" is allowed, else inexact; both allowed while idle), and at screen on and clock changes, because ColorOS took the service's wake lock away and the Handler timer stopped (module README, "Window switching"). (2) Every way to get a ticket asks for notifications like a join does (`askForAlertsAfterJoin`, once per ticket in an app run): join, claimed slip, paid reservation or pass, pass check-in, "I'm here" after a miss. Without permission there is no push token, so no wake message.
  - **Strict phones: background activity (2026-12-18, Oppo CPH2757, app 1.0.2, JS only).** With the app's battery setting on Oppo's default "Smart mode", ColorOS froze the app with the screen off: the id stopped changing, the phone went silent for 21 s, and the gate served a person still at the counter. With "Allow background activity" it passed: 24 min, every id switch on time, longest silence 15 s. That setting puts the app on Android's exemption list (`dumpsys deviceidle whitelist` shows `user,com.qpeer.app`; with Smart mode it did not), so `isIgnoringBatteryOptimizations()` tells the app whether it is on, at least on Oppo. The ticket screen therefore shows a note `background` (shared `bleNote`) on strict brands (shared `STRICT_BATTERY_BRANDS`, by `Build.MANUFACTURER`/`BRAND`: Oppo, Realme, OnePlus, vivo, iQOO, Xiaomi, Redmi, POCO, Huawei, Honor; only Oppo measured; Samsung passed with defaults) while the app is not exempt and the check-in applies: after the permission and Bluetooth notes, instead of "on". Row "Let your phone check you in", action "Open settings" (the app's own settings page; the battery entry is there); Oppo, Realme and OnePlus get the menu path, other brands a general sentence. It is read again when the app comes back, and turns into the "on" line once exempt. It never asks by itself and blocks nothing. The one-time "Let alerts arrive on time" sheet is not shown while this row asks. The walk-away time stays 30 s.
- Snapshots are at most ~30 s old (MAP-02); the app polls the visible area every 30 s while the map is visible (`EXPO_PUBLIC_MAP_POLL_MS` overrides it; only the `demo` EAS profile sets it, to 5000).
- Geohash is stored for later (clustering on the server, larger areas); v1 uses the bounding box only.
- Dev only: `POST /v1/dev/seed-map` / `POST /v1/dev/unseed-map` (registered user; 404 unless `ENVIRONMENT` is `local`) create/delete 8 "Demo · " businesses (11 queues) around Jammu, owned by the fixed user `seed-map-owner`, ids prefixed `5eed0000-` (queues `5eed0001-`). Seeding is idempotent, opens every queue and tops each up to a few triage tokens so the map shows waiting counts.

---

## 13. Analytics

- The DO counts joins, leaves, served, no-shows, cancels, waits, intervals and ETA hits per IST hour in its `hourly` table, and flushes to `analytics_hourly` through the outbox at the end of each hour and on queue close.
- Insights (`/v1/businesses/:id/analytics?range=7|28`) are computed **on read** with SQL aggregates over `analytics_hourly` — no rollup tables in v1. Step 5: one D1 batch (hourly sums of the range and the period before it, first analytics hour, queue list) feeds the shared pure `buildAnalytics` (`packages/shared/src/insights.ts`); earnings come from `ledger_entries` the same way (§23 "Decided in Step 5").
- No customer identities in analytics tables.

**Crowd footfall, week by week, counter use (2026-12-18, migration 0017, brief `.orch/briefs/insights-crowd-analytics.md`).** All new `AnalyticsResponse` fields are optional (`weeks`, `utilisation`, `crowd`), so app 1.0.0 still parses the answer.
- **Open time.** The DO's `hourly` table has `open_ms` (DO schema v11): time open and not paused in each IST hour. `afterChange` books the time since `open_booked_at` into the hours it covers (`bookOpenTime`), then moves the mark to now while open or clears it; `closeCore` books before its flush. An open queue wakes at each IST hour start (`openBook` due time), so an idle open hour is still booked and flushed. D1 `analytics_hourly.open_ms` is nullable: rows and outbox items from before it are NULL = unknown, never 0 (upsert `CASE WHEN excluded.open_ms IS NULL …`). An open queue starts counting at its first change after the deploy. The SQL sums an hour's `open_ms` only when every queue's row of that hour has one.
- **Counter use** (`utilisation`): busy share = served × time per person ÷ open time, over the hours with known open time, capped at 100 %. Time per person is the average gap between calls while someone was waiting (`sum_interval_ms ÷ intervals`), so with several counters at one queue it is about service ÷ counters and the share is per counter; several queues add their open time. An open hour = at least 30 min open; idle = open with nobody served; `quietest` = the weekday × hours most often idle (up to 3). Weak spots: every service is taken as average length; a served-while-paused (gate) counts; the hour a deploy happens undercounts open time.
- **Crowd history.** Table `crowd_hourly` (business, IST hour): samples, sum and peak of the count, sum and peak of the crowd wait, and for samples taken while a queue was open the count and the people waiting in QPeer (sum of open queues' `queue_snapshots.waiting`, read with the counter). Written in the same D1 batch as `crowd_readings` by `POST /v1/crowd`: the first post of an hour and then one post a minute at most (`CROWD_SAMPLE_MS`, `last_sample_at`) add a sample; a post above the hour's peak count or peak wait only raises the peak; any other post writes nothing. Measured on local D1: an hour of posts every 2 s (1,800) wrote 62 rows (60 samples, 1 peak, the insert's index row). So ≈ 60 rows an hour per business, ≈ 1,000–1,500 a day for a counter on 17–24 h, against 100k a day on the free plan. No images, no per-person data. Revoking a counter keeps the history; the demo reset deletes it.
- **Crowd section** (`crowd`, null without camera data in the range; the camera counts the whole place, so also with a queue filter): average people present (over the camera's minutes), most at once (any post, with its hour), crowd wait average and most, camera hours, a weekday × hour strip of average present, `queueSharePct` = people waiting in QPeer ÷ people counted at the same samples with a queue open (≥ 30 samples), `visitorsPerDay` = person-minutes counted ÷ (average wait + time per person) ÷ days with camera data (≥ 180 samples; an **estimate** by Little's law; QPeer waits can be spent away from the room, so the stay is overstated and visitors understated), and at most one sentence on the most crowded 2-hour window (≥ 600 samples, 1.5 × the average hour, like the busiest-hours one). The camera counts people present at a moment, never unique visitors: the app says "people here", never "visitors" or "footfall".
- **Week by week** (`weeks`): the 7-day blocks of the range (the earnings "By week" blocks): served, average wait (≥ 20 waits) and average present.
- **Demo data.** `generateDemoHistory` gives every open hour a row with its open time from the opening ranges, and, per `DemoCrowdProfile`, one camera hour per open hour: present = QPeer waiting (Little's law, wait time ÷ 1 h) × people per customer ÷ QPeer share (± 15 %), at least the people waiting; its own random stream, so the queue rows are unchanged. Catalogue businesses use per-category defaults; the 4 crowd demo businesses get history through `POST /v1/demo/seed/history` with `crowdIndex` (run by `scripts/demo/crowd-seed.ts`).

---

## 14. Scheduled Jobs (`scheduled()`)

| Schedule | Job |
|---|---|
| every 15 min (`*/15 * * * *`) | `auto_close` (B20): hand open queues their hours, close overdue sessions (safety net for the DO alarm, §9.1); `expire_orders`: unpaid orders past 30 min → `expired`; `recover_orders` (G3, §10.4): confirm paid orders of the last 2 h whose webhook was lost (≤ 15 per run) and captured payments without a ticket; `refunds`: make the Razorpay refunds of `refund_due` payments whose backoff is over (≤ 40 per run) |
| hourly | check Expo push receipts; prune dead push tokens |
| daily 03:00 IST (`30 21 * * *`) | `reconcile` (§10.4): expire orders, retry captured-without-token, compare Razorpay's captured payments of the last day, due refunds, flag paid tokens without a payment; delete `webhook_events` older than 30 days. `rating_summary` (Step 6): rebuild the summary from the ratings of the last 90 days (one batch; ~2 writes per business and lane with ratings) |

Each env registers only the quarter-hour trigger; it also runs the hourly jobs at minute 0 and the daily jobs at 21:30 UTC, in the same invocation (INC-056).

**Call budget per run (INC-064).** The Workers free plan allows 50 external subrequests per invocation, cron runs included (D1 and Durable Object bindings don't count). `runScheduled` gives one run one `CallBudget` of `CRON_CALL_BUDGET` = **40**, shared by all its jobs: every Razorpay call counts (`withBudget`), and so does the `refund_issued` push of a refund (skipped when nothing is left). The other 10 are headroom for the hourly push-receipt call and later additions. Order: `recover_orders` (paid, no ticket) → `refunds` → `reconcile`. At 21:30 UTC the quarter-hour jobs may spend at most 40 − `RECONCILE_RESERVE` (15) = 25, so the daily provider scan always gets its calls. A job stops before a call it can't pay for (a refund needs 2 left, an order lookup 1); a call the budget refuses throws `BudgetSpent`, which is never a provider failure (no refund attempt counted, no backoff, no error log; a refund lease is given back). Job results carry `deferred` (left for the next run), and the run logs one `info` line `call_budget_used_up` with `limit`, `used` and `deferred` per job, only when something was deferred. HTTP requests carry no budget. Tests: `apps/api/test/payments-budget.test.ts`.

Cron handlers are thin and call the same services as the API, so they are tested the same way.

---

## 15. Rate Limiting

- Queue-level limits are enforced by the DO itself (one active free token per user per queue, no paid reservation next to another active ticket, max size, triage cap).
- Endpoint-level limits (NFR-11, built for the pilot 2026-12-07, `src/lib/rate-limit.ts`): a **D1 fixed-window counter**, table `rate_limits(key PK, window_start, count, expires_at)` (migration 0011), one `INSERT … ON CONFLICT DO UPDATE … RETURNING count` per check (one row write); a hit in a newer window restarts the count; refused hits count too. Over the limit → **429 `rate_limited`** with `details.retryAt` = end of the window (epoch ms). The hourly cron job `rate_limits` deletes counters whose window ended.

  | Limit | Key | Max |
  |---|---|---|
  | `joinUser` | join + claim per user per queue; "I'm here" (`/tokens/:id/rejoin`) per user per ticket | 10 / minute |
  | `joinIp` | join + claim + "I'm here" per IP (`CF-Connecting-IP`) | 30 / minute |
  | `businessCreate` | `POST /v1/businesses` per user (counted after the body is valid) | 3 / day |
  | `queueCreate` | `POST /v1/businesses/:id/queues` per business | 10 / day |
  | `deviceRegister` | `POST /v1/me/devices` per user | 20 / hour |
  | `waitlistIp` | `POST /v1/waitlist` per IP | 5 / hour |
  | `adminAuthIp` | failed `/admin/api` sign-ins per IP (only failures count; past the limit every request from the IP is 429) | 30 / 10 min |
  | `crowdCounter` | `POST /v1/crowd` per crowd counter (counted after the token resolves) | 1 / 1 s |

  Not limited: admin actions, load-test and demo-simulator tokens (many users behind one machine), and per-IP checks when there is no `CF-Connecting-IP` (local tools, tests). The join check runs in parallel with the join's first D1 reads, so it adds no round trip. **Why not the Workers Rate Limiting binding:** it counts only over 10 s or 60 s, per Cloudflare location and approximately, and its free-plan availability is not documented; the day and hour windows above need a stored counter anyway, and one mechanism is simpler to test (tests move the clock). Cost: about 1 D1 row write per limited request (free plan 100k/day).
- OTP and sign-in abuse are handled by Firebase.

---

## 16. Observability

- One JSON log line per request (`ts, requestId, method, path, status, ms, userId, code`), plus `level: "error"` lines from `onError`, the DO (with `queueId`) and cron jobs.
- **Never log:** Firebase tokens, Razorpay secrets or signatures, raw webhook bodies, exact walk-in coordinates (log only the distance and accuracy).
- `wrangler tail --env demo` (or `--env production`) for live logs. Every error response carries `requestId`, which the app shows (PLT-09).

---

## 17. Configuration and Secrets

| Name | Kind | Where |
|---|---|---|
| `ENVIRONMENT` | var | `local` / `demo` / `loadtest` / `production`. Every test-only feature checks an allow-list of names, so `production` and any unknown name (including the deleted `dev`) get none of them (dev routes: local; demo key + routes: local/demo; load-test key, routes, recorded pushes: loadtest; DO test clock: local). Tested in `test/production.test.ts`. |
| `FIREBASE_PROJECT_ID` | var | `qpeer-f6dbe` |
| `RAZORPAY_KEY_ID` | **secret** | test key id; returned to the app in order responses, never bundled (Step 4 decision: all three Razorpay values are secrets) |
| `RAZORPAY_KEY_SECRET` | **secret** | `wrangler secret put` per env; `.dev.vars` locally |
| `RAZORPAY_WEBHOOK_SECRET` | **secret** | same |
| `EXPO_ACCESS_TOKEN` | **secret** (optional) | only if Expo push security is enabled |
| `LOADTEST_JWKS` | **secret** (`loadtest` env only) | public JWK set of the load-test signing key; ignored unless `ENVIRONMENT` is exactly `loadtest` |
| `DEMO_JWKS` | **secret** (`demo`, Step 5) | public JWK set of the demo-tools key (`npm run demo:gen-key` → `secrets/demo-jwks.public.json`); ignored unless `ENVIRONMENT` is `demo` or `local` (§19.2) |
| `TICKET_SIGNING_KEY` | **secret** (optional, per env) | C3: Ed25519 private JWK with `kid` (`npm run ticket-keys:gen` → gitignored `secrets/ticket-signing-key.json`, the demo key; production has its own: `npm run ticket-keys:gen -- --env production --app` → `secrets/ticket-signing-key.production.json`, public key added to the app's bundled set). Without it nothing is signed (`signedTicket: null`, empty `/v1/ticket-keys`); a broken value logs `ticket-sign` errors and also disables signing — joins never fail because of it. Never logged. |
| `TICKET_PUBLIC_KEYS` | var (optional) | C3 rotation: extra public JWK set still served by `/v1/ticket-keys` |
| `PAYMENTS_ENABLED` | var | Pilot (2026-12-07): `"true"` takes payments (demo, loadtest, local); anything else is off (production: `"false"`). Off → order and upgrade routes 403 `payments_off`, map fees null, `GET /v1/health` says `paymentsEnabled: false` |
| `ADMIN_FIREBASE_API_KEY` | var | `apiKey` of the "QPeer admin" Firebase web app (public, not a secret); empty → the `/admin` page says sign-in is not configured |
| `ADMIN_FIREBASE_AUTH_DOMAIN` | var | its `authDomain`; empty → `<FIREBASE_PROJECT_ID>.firebaseapp.com`; must be a bare host (else not configured) |
| `ADMIN_FIREBASE_APP_ID` | var | its `appId` (optional) |
| `ADMIN_EMAILS` | **secret** | comma list of admin Google emails (kept out of the repo); empty → `/admin/api` is 403 for everyone |
| `WAITLIST_ORIGINS` | var | comma list of origins allowed to `POST /v1/waitlist` (exact, or `https://*.<project>.pages.dev` for preview deployments) |
| `DB` | D1 binding | per env |
| `QUEUE` | DO binding | per env |

`.dev.vars.example` lists every name. Config is read through `env.ts` and validated with zod at first use; a missing value is a 500 `internal` with a clear log line (as done for `FIREBASE_PROJECT_ID`).

---

## 18. Environments and Deployment

| Env | Worker | D1 | Purpose |
|---|---|---|---|
| `local` | `wrangler dev` / tests | local SQLite | development, tests |
| `demo` | `qpeer-api-demo` | `qpeer-demo` | phone testing, Razorpay test webhook, seeding, the demo (Step 5) |
| `loadtest` | `qpeer-api-loadtest` | `qpeer-loadtest` | simulated-user load & correctness runs (Step 3.5, §19.1) |
| `production` | `qpeer-api-production` | `qpeer-prod` | the pilot (2026-12-07): payments off, no test-only routes or keys; secrets in NOTES.md Environments |

The old `dev` env (Worker `qpeer-api-dev`, D1 `qpeer-dev`) was deleted on 2026-12-10 (§22); `demo` took over its uses.

Every env has one `*/15` cron: demo + loadtest + production = 3 of the free plan's 5 per account (INC-056). Never `wrangler deploy` without `--env` (it would create a fifth Worker `qpeer-api` with its own cron).

Deploy order for a change touching both: **migrate D1 first, then deploy the Worker** (new code may read new columns; old code ignores them). DO storage changes are applied lazily inside the DO (`CREATE TABLE IF NOT EXISTS` / versioned `ALTER`s in `storage.ts`, keyed by a schema version in `meta`).

---

## 19. Testing

| Layer | How |
|---|---|
| Pure logic (ETA, ordering, fee split, geo, hours) | Vitest unit tests in `packages/shared` and `src/queue/*` |
| Services + routes | Vitest + Workers pool: real local D1 and DOs, migrations applied in setup, signed test tokens (local RS256 key) |
| QueueDO | Call RPC methods directly through stubs; control time with an injectable clock; run alarms with the test helpers |
| Concurrency | `Promise.all` of parallel joins/payments → assert unique numbers, one allocation per order |
| Payments | Razorpay HTTP calls behind an interface; tests use a fake that records calls; signature tests with known vectors |
| Contract | Every response in tests is parsed with its shared zod schema |

Every requirement ID that has backend behaviour gets at least one test named after it (`it("QUE-03: people ahead excludes left tokens", …)`), so coverage can be traced back to the checklist.

### 19.1 Load test (Step 3.5)

A separate `loadtest` Worker + D1 is driven by a Node simulator (`scripts/loadtest/`, Node 24 type stripping, no dependencies) with hundreds of virtual users. It never touches `demo` or `production`, creates no Firebase users and sends no real pushes.

- **Test-only auth** (`middleware/loadtest-auth.ts`): only when `ENVIRONMENT === "loadtest"` **and** the `LOADTEST_JWKS` secret is set, a token whose issuer is `qpeer-loadtest` is verified against that JWK set (RS256, issuer/audience `qpeer-loadtest`, `exp`/`iat`/`sub` required; Firebase-shaped claims `sub`, `firebase.sign_in_provider`, `phone_number`). Every other token, and every token in every other environment, goes to the Firebase verifier, so a load-test token is 401 there even if the secret were set by mistake. Firebase tokens keep working on the loadtest Worker. A JWK set holding a private key is a config error (500).
- **Recording push sender** (`expo-push.ts` `loadtestTransport`): in `loadtest`, sends never call Expo; each message gets an ok ticket `loadtest-<uuid>`, so `push_tickets` holds one row per send (token, kind). Receipts are always ok.
- **Helper routes** `GET /v1/loadtest/stats` (push counts per token+kind, analytics rows, snapshots, per-queue DO status/waiting/outbox backlog), `GET /v1/loadtest/queues/:id/audit` (DO `auditTokens()` dump + D1 token rows), `POST /v1/loadtest/reset` (closes every queue, then — once every DO outbox is empty — wipes the D1 tables; 409 while draining). All 404 unless `ENVIRONMENT=loadtest` **and** the caller was verified by the load-test key. ≤ 40 queues per request (subrequest limit).
- **Simulator**: refuses any base URL but `https://qpeer-api-loadtest.qpeer-api.workers.dev` (or `--local` wrangler dev) and checks `/v1/health` says `loadtest`. Owners create businesses around Jammu with 2 queues (grace 1 min), customers (anonymous + some phone-registered, most with a fake push device) join in a burst and spread out, with a few too-far / mocked / no-fix / double-join probes; 40 % hold a WebSocket, the rest poll; some leave. Staff loops per queue: Next every 5–40 s (scaled for short runs), skip, no-show → admit, served, undo, triage, pause/resume. Map clients poll `/v1/map`. Every request takes one unit of a hard budget (default 15 000; the load phase stops early to leave room for the checks).
- **Invariant checker** (after a 35 s quiet period, then again after closing every queue and draining): D1 tokens == DO tokens; numbers unique and gap-free per session+series; snapshot == DO; `/v1/map` summary == Σ queues == DO; people-ahead exact (DO rank and sampled `GET /tokens/:id`); WebSocket clients converge (a mismatch is re-checked against a fresh audit after 3 s, twice, because grace expiries keep changing the DO after the load stops); queue order (triage first, untouched regulars FIFO, console positions 1..n); people-ahead never rises without a skip/triage/undo; terminal states never move back except Undo; analytics totals == simulator log and final states; pushes deduplicated and every called token alerted once; rejection codes; no unexpected responses; no join coordinates in a `wrangler tail` capture (`--tail-log`). Reports go to `scripts/loadtest/reports/<timestamp>.md|.json`.
- **Step 4 work (2026-10-18):** with the priority lane on, "people-ahead exact" and the queue-order check must follow the credit rule and the C3 range (§9.4), using the same shared function as the DO.

### 19.2 Demo tools (Step 5)

`scripts/demo/` (Node 24 type stripping, no dependencies; HTTP client and budget shared with the load test) seeds, drives and resets the demo data on `demo` (or a local `wrangler dev`) only.

- **Target guard (DEM-06):** `--env demo` picks a fixed URL (`https://qpeer-api-demo.qpeer-api.workers.dev`), `--local` only `http://127.0.0.1:8787`; any other `--base-url` is refused, and `/v1/health` must report the same environment before the first write. Every request takes one unit of a hard budget.
- **Auth (`middleware/demo-auth.ts`):** tokens with issuer/audience `qpeer-demo`, RS256, verified against the `DEMO_JWKS` secret only when `ENVIRONMENT` is `demo` or `local`; in `loadtest` and anywhere else they reach the Firebase verifier and get 401. The verified uid is `demo:<sub>`: Firebase uids never contain `:`, so a demo token can never act as a real account, and every simulated user is findable by the prefix. Simulated users register no push devices, so they never get pushes.
- **Helper routes (`modules/demo`):** 404 unless the environment is demo/local **and** the caller came through the demo key. `POST /v1/demo/seed {businessIndex, ownerPhones}` (one catalogue business, its queues — DO initialised, not opened — and owners: the demo owner plus registered accounts with those phone numbers), `POST /v1/demo/seed/history {businessIndex, weeks 4–8, seed}` (replaces that business's synthetic `analytics_hourly`, payments and ledger rows in one D1 batch; multi-row literal INSERTs of generated values only), `GET /v1/demo/queues`, `POST /v1/demo/queues/:id/priority-pass` (book + check in on the DO without Razorpay, demo queues only), `POST /v1/demo/reset {wipeAll}` (close + flush the demo queues, 409 while outboxes drain; then delete rows scoped by the `de30000x-` ids and `demo:` users; `wipeAll` only on `demo`/`local`). One request per business keeps each request to a handful of D1 statements (free plan per-request limits).
- **Data (`packages/shared/src/demo-data.ts`):** 12 made-up businesses in real Jammu neighbourhoods, all five categories, 15 queues (5 with the priority lane on). Deterministic generator: weekday factors per category, morning peak and lunch dip, +30 % trend over the history, waits ~20 % shorter by the end, no-shows 6–9 %, leaves ~5 %, ETA hits 74–88 %; ~3 % of joins pay a reservation (₹20) and ~1 % a pass (₹100) on priority queues: 82 % allocated, 10 % refunded (pass: 50 %), 8 % forfeited, with the ledger rows `confirmPayment` / `recordRefunded` / the forfeit outbox would write (same ids, 70/30 split). Only terminal payment statuses, so no cron job ever calls Razorpay for them.
- **Cost:** 6 weeks ≈ 5,300 analytics rows, ~900 payments, ~3,100 ledger rows (≈ 10k rows written per seed, the same again per reset); D1 free plan allows 100k rows written per day.
- **Crowd counter demo (2026-12-09):** `POST /v1/demo/crowd/seed { index: 1–4 }` (demo key) creates or repairs one of 4 crowd businesses around Residency Road, Jammu (ids `demoBusinessId(100 + n)`, so the reset deletes them; approved, hours 06:00–23:00 daily, one queue, opened), revokes the business's earlier counters and makes a new one, answering the token once. Crowd chain (2026-12-10): each place has real-world settings in `CROWD_DEMO_CATALOG` (`modules/demo/catalog.ts`): its queue's `serviceMinutesHint` and its counter's group size and service points — OPD hall 4 min / 1.5 / 1, corner store 4 / 1 / 1, passport line 3 / 1.2 / 2, bus stand 2 / 2 / 1 — tuned so each dashboard tile crosses a level in every loop of its clip. A re-run also updates an existing business, its queue's name and settings (new settings version, so the QueueDO republishes its snapshot) and the counter settings. `npm run demo:crowd-seed -- --env demo` / `--local` calls it for all 4 and writes `QPEER_API_URL` and `CROWD_TOKEN_1…4` to the gitignored `tools/crowd-counter/.env.demo` (tokens never printed). The reset also deletes `crowd_counters` and `crowd_readings` of demo businesses (and every row with `wipeAll`).
- **Simulator:** opens N demo queues as the demo owner; customers arrive with exponential gaps (`--joins-per-min`), join at the business pin (made-up walk-ins), some leave, staff call Next every `--next-every` s ± 40 %, some called people are marked no-show, a few take a Priority Pass. Ctrl+C or `--minutes` stops it; `--close-at-end` closes the queues.

---

## 20. API Catalogue (v1)

`A` = any signed-in user (anonymous OK), `R` = registered, `S` = staff of the business, `O` = owner, `P` = public, `D` = `local` env only (`wrangler dev`).

| Module | Method + path | Auth | Purpose (checklist) |
|---|---|---|---|
| Platform | `GET /v1/health` (+ `paymentsEnabled`, pilot) | P | PLT-02 |
| Pilot | `POST /v1/waitlist` · `OPTIONS /v1/waitlist` (CORS) | P | product page sign-ups |
| Pilot | `GET /admin` · `/admin/api/businesses` · `POST /admin/api/businesses/:id/{approve,reject,pending,changes/reviewed}` · `/admin/api/signups` · `/admin/api/signups.csv` | page: none (static shell); API: Firebase ID token, Google provider, verified email in `ADMIN_EMAILS` (§12) | VER-05/06 |
| Business | `POST /v1/businesses/:id/ask-review` | O | VER-06 (rejected → pending) |
| Platform | `GET /v1/ticket-keys` (public JWK set, `Cache-Control: max-age=3600`) | P | C3 offline ticket check |
| Identity | `GET /v1/me` · `PATCH /v1/me` (displayName) | A | IDN-06 |
| Identity | `POST /v1/me/devices` · `DELETE /v1/me/devices/:pushToken` | A | ALR-02 |
| Business | `POST /v1/businesses` · `GET /v1/me/businesses` | R | BIZ-01, BIZ-09, BIZ-15 |
| Business | `GET /v1/businesses/:id` | A | public detail + `isOpenNow`, `todayHours`, `stats` (MAP-05/06), `crowd` + `shownWaitMin`/`level`/`waitSource` (crowd chain, §12); members get extra fields |
| Business | `PATCH /v1/businesses/:id` (profile, pin, hours, `publicStats`) | O | BIZ-02, BIZ-04, BIZ-05, MAP-06 |
| Business | `POST /v1/businesses/:id/deactivate` · `/activate` | O | BIZ-08 |
| Queues | `POST /v1/businesses/:id/queues` · `PATCH /v1/queues/:id` (name, settings) · `POST /v1/queues/:id/archive` | O | BIZ-10–12 |
| Queues | `GET /v1/queues/:id` (public info + live summary + `joinRadiusM`) | A | JON-03 |
| Console | `POST /v1/queues/:id/{open,close,pause,resume,next,undo-next,triage,keep-open}` | S | BIZ-13, QUE-05–12, B20 |
| Console | `POST /v1/queues/:id/tokens/:tid/{skip,no-show,admit,served}` | S | QUE-06, QUE-08 |
| Console | `GET /v1/queues/:id/console` (full live state) | S | console screen |
| Join | `POST /v1/queues/:id/join` `{ lat, lng, accuracyM, mocked, deviceHash? }` → `TokenView` with `signedTicket` | A | JON-04–07, C2, C3 |
| Tokens | `GET /v1/me/tokens?status=active\|recent` | A | TOK-06 |
| Tokens | `GET /v1/tokens/:id` · `POST /v1/tokens/:id/leave` · `POST /v1/tokens/:id/cancel` | A (owner of token) | TOK-01, TOK-05 |
| Tokens | `POST /v1/tokens/:id/rejoin` · `POST /v1/tokens/:id/checkin` `{ lat, lng, accuracy, mocked }` | A (owner of token) | QUE-23, PRI-03 (Step 4) |
| Tokens | `POST /v1/tokens/:id/upgrade` `{ deviceHash }` → Razorpay order | R (owner of token) | PRI-05 (Step 4) |
| Tokens | `POST /v1/tokens/:id/rating` `{ experience, service }` (1–5 each) | A (owner of a served token) | RAT-01, RAT-03 (Step 6) |
| Claim | `POST /v1/queues/:id/claim` `{ checkCode }` → `{ token }` | R | EXT-01 (Step 6) |
| Ratings | `GET /v1/businesses/:id/ratings` · `PUT /v1/businesses/:id/note` `{ text }` → `{ note }` | S (read) · O (note) | RAT-02, RAT-05 (Step 6) |
| Live | `GET /v1/queues/:id/live` (WebSocket) | A | TOK-02 |
| Map | `GET /v1/map?minLat&minLng&maxLat&maxLng[&category][&openNow=1][&limit]` (items: `crowd: { count, crowdWaitMin, updatedAt } \| null`, `shownWaitMin`, `level`, `waitSource`, §12) | A | MAP-01–04, NFR-04 |
| Payments | `POST /v1/queues/:id/orders` `{ kind: reservation\|priority, deviceHash? }` · `POST /v1/payments/verify` · `GET /v1/me/payments` (orders and `/tokens/:id/upgrade`: 403 `payments_off` while `PAYMENTS_ENABLED` is not `"true"`) | R | PAY-01–05, PAY-11, PRI-02 |
| Payments | `GET /v1/businesses/:id/payments` (net shares from the ledger) | O | PAY-11 (business side) |
| Payments | `POST /v1/webhooks/razorpay` | P (signature) | PAY-04, PAY-07 |
| Priority | `GET /v1/queues/:id/priority-preview` | A | PRI-02 honest preview |
| Console | `POST /v1/queues/:id/rejoin-for-customer` `{ label, checkCode } \| { signedTicket }` | S | QUE-29 (R2) |
| Loadtest | `POST /v1/loadtest/queues/:id/priority-pass` (book + check in without Razorpay) | loadtest key only | §19.1 |
| Insights | `GET /v1/businesses/:id/analytics?range=7\|28[&queueId=]` | S | INS-01–06, INS-08 (Step 5) |
| Insights | `GET /v1/businesses/:id/earnings?range=7\|28[&limit&cursor]` | O | INS-07, INS-08 (Step 5) |
| Demo | `POST /v1/demo/seed` · `POST /v1/demo/seed/history` · `GET /v1/demo/queues` · `POST /v1/demo/queues/:id/priority-pass` · `POST /v1/demo/reset` · `POST /v1/demo/crowd/seed` | demo key only (demo/local) | DEM-01–06 (Step 5, §19.2) |
| Crowd | `POST /v1/crowd { count }` → `{ count, crowdWaitMin, shownWaitMin, level, waitSource, stored }` | counter token (`Bearer qpc_…`) | crowd counter demo, crowd chain (§12) |
| Pilot | `GET /admin/api/businesses/:id/crowd-counters` · `POST /admin/api/businesses/:id/crowd-counters { label, groupSize?, servicePoints? }` · `POST /admin/api/businesses/:id/crowd-counters/:counterId/revoke` | admin (as `/admin/api`) | crowd counter demo (§12) |
| Dev | `GET /v1/dev/queue-ping/:id` | D | debugging |
| Dev | `POST /v1/dev/seed-map` · `POST /v1/dev/unseed-map` (registered) | D | map testing before Step 5 |

Every request/response pair has a named zod schema in `packages/shared` (e.g. `CreateBusinessBody`, `BusinessDetail`, `TokenView`, `MapResponse`).

---

## 21. Free-Plan Limits and How We Stay Inside Them

Check current numbers on Cloudflare's pricing pages; these are the constraints that shape the design:

| Limit (free plan) | Design response |
|---|---|
| Short CPU time per request (milliseconds) | No heavy work in requests; Firebase keys cached; analytics computed with SQL, not JS loops |
| Daily request limit | App polls the map every 30 s only while visible; live updates use WebSockets (hibernating) |
| D1 rows written per day | User upsert writes only on change; snapshots throttled to 30 s; analytics hourly, not per event |
| Durable Object requests/duration | Hibernating sockets; one alarm per queue; batched fan-out |

---

## 22. Decisions Log

| Decision | Why |
|---|---|
| Epoch milliseconds everywhere | One unit across D1, DO, API and app; no time-zone parsing bugs |
| Plain fetch + shared zod schemas instead of Hono RPC client | Keeps Cloudflare types out of the mobile build |
| SQL `COUNT` instead of a Fenwick tree | DO SQLite with an index is exact and fast enough; less code to get wrong |
| Outbox in the DO for D1 writes and pushes | A crash or D1 hiccup can't lose a token record, analytics or an alert |
| Sessions per open→close cycle | Numbers restart daily; history and analytics stay clean |
| `confirmPayment` shared by client verify and webhook | Whichever arrives first wins; the other is a no-op |
| Ledger append-only with split entries | Earnings and reconciliation are simple sums |
| Fixed time zone `Asia/Kolkata` in v1 | Demo city is Jammu; multi-zone support later |
| Crowd → wait → level, one chain (owner 2026-12-10): crowd wait = ceil(count ÷ group size) × per-person minutes ÷ service points; shown wait = max(queue wait, crowd wait); level from the shown wait (Quiet < 10 min ≤ Busy ≤ 30 min < Packed) | Per-counter head-count limits meant nothing in the real world (9 people is not Quiet at a hospital), and the level and the wait came from different places ("Packed · No wait"). One number now drives both, in shared pure functions the server and the app call alike |
| Crowd wait computed at write time (`POST /v1/crowd`), per-person minutes from D1 snapshots and settings, no QueueDO call | Keeps `/v1/map` a single cheap statement; the snapshot range already holds the DO's blended rate (§9.6, §12) |
| Level only with a fresh crowd reading | A place without a counter keeps showing its queue wait alone, as before; the level is the counter's feature |
| `dev` env deleted (owner 2026-12-10): Worker `qpeer-api-dev` and D1 `qpeer-dev` removed; remote envs are now `demo`, `loadtest` and `production`, plus `local` (`wrangler dev`). `dev` dropped from every allow-list (demo key and routes: demo/local; dev routes: local only); the app's default API URL and the eas `development`/`preview` profiles point at demo; demo scripts take `--env demo` or `--local` | The owner keeps one test env (demo) and production. Fewer Workers to deploy and migrate, one cron trigger freed. Dated entries below that mention dev are history |

## 23. Open Questions (decide in the step named)

| Question | Step |
|---|---|
| Razorpay Route availability in test mode (split in ledger only if not) | 4 |
| Priority Pass rules — decided by the owner 2026-10-18 (below), built in Step 4. | done |
| R2 staff "Rejoin for customer" with a ticket check code — decided by the owner 2026-10-18 (below), built in Step 4. | done |
| Unverified businesses: hidden from the map, or shown with an "Unverified" label? — decided by the owner 2026-12-07: hidden until approved on the admin page (below). | done |

### Decided in Step 2

| Question | Decision |
|---|---|
| WebSocket auth | The client sends `Authorization: Bearer <Firebase ID token>` on the upgrade request (React Native's WebSocket supports headers). Tokens are never accepted in the URL. The Worker authorises (token owner, or staff with `?console=1`) and forwards only the upgrade to the DO. |
| Rate limiting | Only the queue-level caps in the DO for now (one active free token per user per queue, max size, one active ticket per person for paid reservations (was a paid cap, INC-065), triage cap). Endpoint limits (NFR-11) are deferred; `TODO(NFR-11)` marks the join route. |
| Skip semantics | The skipped token is re-sequenced behind the next **3** waiting tokens, or to the end if fewer remain. A skipped CALLED token re-enters behind the first 3 waiting. *Superseded 2026-10-18: Skip uses the rejoin delay (§9.4, "Skip uses the rejoin delay" below).* |
| Heartbeat | Client sends `{"type":"ping"}` every 30 s; the DO's Hibernation auto-response answers `{"type":"pong"}` without waking the object (no server pings, no alarm wake-ups). |
| Console live message | `{ type: "queue", console: ConsoleState }` (full state) instead of only status/nowServing/waiting, so the console never refetches after a push. |
| D1 token upsert guard | A per-token `rev` that only goes up (instead of a state order), because admit (GRACE → CALLED) and undo move states "backwards" legitimately. |
| Snapshot wait range | `queue_snapshots.eta_low_ms/eta_high_ms` and `QueueLiveSummary.waitLowMs/waitHighMs` are **durations** for a new joiner (absolute times would go stale in an idle snapshot). |
| Staff joining their own queue | Allowed: owners/staff may walk-in join as customers (one phone plays both roles in device tests; staff of small businesses queue too). |
| Free-lane block | 3 no-shows (grace expiry of a free walk-in) within 30 days → `users.free_lane_blocked_until` = last strike + 7 days. |

### Decided in Step 3

| Question | Decision |
|---|---|
| "Listed for 14 days" (MAP-06) | `businesses.first_listed_at`, set the first time the BIZ-07 rule holds (pin set, queue created, activation) and never cleared, so a short deactivation doesn't restart the clock. Existing businesses were backfilled with their first active queue's `created_at`. |
| Stats thresholds | Each average needs ≥ 20 samples (waits, intervals, ETA checks); `servedCount` is always returned. |
| Map ordering under the limit | Nearest to the box centre first (equirectangular distance), so a truncated result keeps the middle of the view. |
| Dev environments | Dev routes answer only when `ENVIRONMENT` is `local` or `dev` (was "not demo"). |

### Decided in Step 3.5

| Question | Decision |
|---|---|
| How to load-test without many phones | A separate `loadtest` Worker + `qpeer-loadtest` D1 and a Node simulator (§19.1); `dev`/`demo` data is never touched. |
| Auth for virtual users | A locally generated RS256 key; its public JWK set is the `LOADTEST_JWKS` secret of the loadtest env only. The verifier is chosen by issuer, and only when `ENVIRONMENT === "loadtest"` and the secret exists — everywhere else the code path is unreachable (tests cover `local`/`dev`/`demo`/unknown). No Firebase users are created. |
| Pushes under load | Recorded, never sent: fake ok tickets `loadtest-<uuid>` in `push_tickets`, counted per (token, kind) by `/v1/loadtest/stats`. |
| Request budget | Hard cap per run (default 15 000, max 50 000) counted client-side, because the free plan allows ≈ 100k Worker requests a day. |
| Reset | Close every queue, wait until every DO outbox is empty, then wipe the D1 tables — otherwise a late outbox write would re-create rows after the wipe. |
| Loadtest helper reach | 404 unless the environment is `loadtest` **and** the caller's token was verified by the load-test key (a Firebase user on that Worker can't call them). |
| Outbox drain cost (findings F1/F2) | Batched per round (§9.8): rows in one D1 batch, pushes in one send. Per-item round trips made a burst of 25 joins wait ~3 s for one shared serial drain, and a close/pause with ~100 tokens took 5–13 s. Round 2 (G2): pushes/analytics/strikes moved off the RPC path into a background drain; RPCs wait only for their D1 rows, bounded at 5 s (one ~20 s join per full run had already created its token, so the stall was after allocation, in the shared drain). |
| Out-of-order token views (H1) | `TokenView.rev` + "keep the highest rev" in the app, instead of reading GET from the DO only (it already does) or making every RPC wait longer: a socket message sent just before a leave can still arrive after the leave's answer, and only a version on the view fixes that for every path (socket, leave/join answer, refetch). |
| Load-test client network (H2) | Requests that never got a connection after the client's retries are reported as "client network" and fail the run only above 1 % of requests. Timeouts, 5xx, broken connections on non-idempotent calls and bad bodies still fail "No unexpected responses". A staff action with a lost answer (not `connect`) counts as "may have happened" for the order/monotonic/undo/push checks. |
| Skip across classes (G1) | A skip only moves a token back. A skipped triage token may go behind lower classes ("behind the next 3 people"; since 2026-10-18 behind K people, §9.4); a skipped regular/priority token never lands inside a higher class's range (it goes to the head of its own class at most), so later triage arrivals still go ahead of it. |
| `canceled` alarm events | Benign: an alarm the platform had started to dispatch was overridden by a later `setAlarm`/`deleteAlarm` before our handler ran (CPU 0). The alarm is re-derived from durable storage on every reschedule and every handler step is atomic + idempotent, so nothing is lost or applied twice. Fewer of them now that inline drains don't arm a 250 ms alarm. |
| Simulator timeouts | Connection failures (Node fetch gives up connecting after 10 s) are retried in the client and reported separately; a lost join answer is retried once and `409 already_in_queue` (with `details.tokenId`) is accepted as the token, like the app's "open ticket". Whole-request timeouts (20 s) still fail the run. |

### Decided in the fix batch (2026-10-16, branch `feat/fix-batch-rebuild`)

| Question | Decision |
|---|---|
| "Open" (B16, INC-043) | The queue state decides whether a customer can join; hours are information. Labels from shared `openLook`: "Open now", "Open (after usual hours)", "Paused", "Queue not open" (closed inside hours), "Closed now". `openNow=1` = some queue open and not paused (same as the badge). |
| Auto-close (B20, INC-047) | 30 min after the day's last hours range; opened outside hours (or on a closed day) → 23:59 IST of the opening day (a business working off-hours keeps the evening and taps Keep open past midnight); never sooner than 30 min after opening. DO alarm closes on time; the 15-min cron is the safety net. Keep open = +1 h per tap from the current auto-close time (`meta.keep_open_until`, reset on open/close). Owner can't switch auto-close off in v1. |
| Wait text (B19, INC-046/049) | One helper (`waitText`/`waitSummary`): "No wait", "Next in ~N min", "N waiting · ~N min"; the midpoint of the DO's range, aged by the snapshot's `updatedAt`. The ticket formats its own range the same way. |
| Now serving (INC-048) | Called token called last, else the last served this session, else none. A token that left/was skipped/missed its turn while called never shows. |
| Device hash (C2, INC-042) | SHA-256(ANDROID_ID + fixed public salt `qpeer-device-v1:`), computed on the phone (`@noble/hashes`); only the hash travels and is stored (D1 tokens/strikes/devices, DO tokens). Second free walk-in on the same phone in the same queue: same account → `already_in_queue` + tokenId; other account → `device_in_queue` (no token id: it belongs to someone else). 3 no-shows per device hash in 30 days block free joins (read at join, 7 days after the last). Missing hash = old rules. Paid/remote/staff flows ignore it (superseded 2026-10-18 for Priority Pass purchases and upgrades: the hash is recorded and limited there, §10.5). |
| Signed ticket (C3) | Ed25519 (Workers WebCrypto `Ed25519` works in workerd and the test pool; ES256 not needed). Text `QPT1.<b64url payload>.<b64url sig>` (~370 chars): `{v, q, t, n, s, c, sid, iat = joinedAt, exp = expiresAt ?? joinedAt + 24 h, kid}`; deterministic, so GET returns the same ticket. Signed on join and `GET /v1/tokens/:id` for active tokens only, never on socket messages (the app keeps it). Verified on the phone with `@noble/curves` (bundled public keys + cached `/v1/ticket-keys`); the console's "Verify a ticket" also reads the live status when online. No key → no ticket, nothing breaks. |
| Ticket validity + carry-over (C4) | `ticketValidityMin` (0 = until close). Carried tokens keep number, session id and place — no reissue (the customer's number and signed ticket stay valid), "Kept" marker in console and ticket. Expired-by-time → `EXPIRED` / `validity` via the alarm, also while closed. Carried waits are not wait/ETA samples. Carry-over needs no new numbering rule because sort keys only grow. |
| App storage (C1) | `@react-native-async-storage/async-storage` 2.2.0 (SQLite on Android, no config plugin, async API fast enough for a preload at start) over `expo-sqlite/kv-store` (sync reads, but a bigger native library for a few small keys). One `lib/storage.ts`: typed keys with zod schemas and a version per key; anything unreadable reads as missing. Saved: ticket views (+ signed ticket, ended ones for 24 h, ≤ 30), battery-tip dismissal, console queue, map filters/sort/view, last camera (not the user's position), ticket public keys. |
| Offline (B13, INC-040) | Degrade, never block: one slim strip ("Offline — showing saved info", Retry); last views stay; server actions disabled with "You're offline. This needs internet." (`Button needsNetwork`); ticket shows "Last updated N min ago"; map shows "The map needs internet" with the saved active tickets; console greyed "Offline — actions paused". Offline detection stays request-based (no NetInfo). |

### Decided 2026-10-18 (owner): missed turn and late arrival (A, built in Step 4)

| Question | Decision |
|---|---|
| Called, not present | Staff tap No-show → GRACE (`graceMinutes`) with the existing `grace_started` alert. Staff keep calling others; nobody is blocked. |
| Arrives during GRACE | Admit → served right after the current person (no place lost). |
| GRACE ends | New state `MISSED` (not `EXPIRED`), out of the live order. Ticket text: "You missed your turn. When you're here, tap I'm here to rejoin." |
| "I'm here" | `POST /v1/tokens/:id/rejoin` with the same GPS walk-in check as joining (location never stored) → WAITING, placed by the R1 rule below (first written as "behind the next 3, the Skip rule"; revised 2026-10-18). Once per ticket. Simultaneous rejoins ordered by the server receive time of a successful check. |
| Second miss / no rejoin | A rejoined ticket that misses again, or a MISSED ticket not rejoined by queue close (or the business limit) → `EXPIRED` + one no-show strike for free walk-ins only (existing rule: 3 in 30 days block free joins for 7 days, per user and per device hash). The strike is now taken at this expiry, no longer at the end of GRACE. Paid tickets get no strike (C5, 2026-10-18). |
| Who moves a ticket | Only its owner, by rejoining. Staff never reposition it. |
| People ahead | No change for others when a called ticket becomes No-show or MISSED. On a rejoin, only tokens behind the insert point get +1. |
| Remote fee | Kept only if the ticket expires and the person never arrived. Served (even after a rejoin) = the fee paid for holding the place. Refunded if the business cancels or closes early. |
| "NEXT calls only checked-in people" | Dropped (presence tracking is unreliable). Check-in is used only for rejoin after MISSED and for Priority Pass activation. |
| Misuse and edge cases | Owner's table in HLD §5.2 (late on purpose, repeat misses, reinstall, many queues, "I'm here" from home, wrong No-show, too few waiting, simultaneous rejoins, dead phone, didn't hear the call). |

### Decided 2026-10-18 (owner): missed-turn refinements R1, R3, R4 (built in Step 4)

| Question | Decision |
|---|---|
| R1 Rejoin position (revised, decided) | Two business settings; the penalty is minutes of service, not people. `rejoinDelayMin` (default 15): the engine turns it into people with the queue's own service-time estimate (EWMA interval; `serviceMinutesHint` at cold start): behind K = max(1, ceil(rejoinDelayMin ÷ avgServiceMin)) WAITING tokens, or the end if fewer wait. Example: clinic 3 min/person → behind 5; salon 30 min/person → behind 1. `lateWindowMin` (default 15; the business can raise it or set null = no limit): "I'm here" within the window after MISSED → the K rule; after the window → the end of the line. Replaces the fixed "behind 3" of A4. Skip uses the same K (row below). |
| Skip uses the rejoin delay (decided 2026-10-18) | A staff Skip moves the token behind the same K = max(1, ceil(`rejoinDelayMin` ÷ avgServiceMin)) WAITING tokens of its own class range, or the end if fewer wait. Same avgServiceMin as R1. K is fixed at the moment of the skip. The class rule (G1) stays: a skipped regular/priority token never lands inside a higher class's range; a skipped triage token may go behind lower classes. Replaces the Step 2 "behind the next 3". |
| R3 Missed alert + grace countdown | One push when a ticket becomes MISSED: kind `missed`, "You missed your turn. Tap I'm here when you arrive." The ticket screen in GRACE shows a large live countdown "Come now — m:ss left" on the server-corrected clock (the Step 2 grace card, made prominent). |
| R4 Engine details | MISSED tickets never carry over at close, even with multi-day `ticketValidityMin` (they expire at close). A missed priority/triage holder rejoins within their own class range (the skip class rule, G1). "I'm here" rejects mocked locations like join. Analytics count served-after-rejoin as served and misses as no-shows, and leave away time out of wait statistics. |

### Decided 2026-10-18 (owner): staff-assisted rejoin R2 (built in Step 4)

| Question | Decision |
|---|---|
| R2 Staff-assisted rejoin (dead phone) | Every ticket gets a 4-character **check code** at allocation, shown under its number, for example "#14 · K7P2". Unambiguous alphabet (no 0/O, 1/I/L). Stored on the token (DO + D1) and included in the signed ticket. After MISSED, staff "Rejoin for customer" needs the ticket number + check code, or a valid signed-QR scan when the phone works. Same once-only rule and same position rule as R1. If the person knows neither, staff serve them as a new walk-in (later: Add person). Staff still never reposition by choice. |

### Decided 2026-10-18 (owner): Priority Pass "flexible pass" and upgrade (B, built in Step 4)

Replaces the "Proposed 2026-10-18 … Priority Pass (B)" table of the same day (default N = 3, `ticketValidityMin` window, GPS-or-counter-QR check-in, partial refund "still open") and "VIP: pay to skip". Both superseded 2026-10-18. HLD §5.2 has the customer-facing text.

| Question | Decision |
|---|---|
| Model | No time slots. A paid pass for one queue that enters the line when the holder arrives. Per-business setting, OFF by default. |
| Buy | Signed-in, non-anonymous only. Price and validity window set by the business (default "today"; hours to days). Honest preview before paying: "Priority holders wait about X min · regular wait about Y min · you save about Z min". Token created only after server-side confirmation (verify + webhook); no confirmation → no token. |
| BOOKED | New state: paid, not in the line, holder anywhere (§9.3). |
| Check-in | GPS within `joinRadiusM` (the walk-in check; a counter-QR photo alone is not enough; mocked rejected) → WAITING in the priority lane, ordered by check-in time. After check-in the window no longer applies; the holder stays until served or the queue closes. |
| Numbers | Own series P1, P2… (§9.4). |
| Missed turn | Same rules as everyone: Grace → Missed → one rejoin → Expired. |
| Upgrade (v1, main revenue path) | A WAITING ticket shows "Skip ahead for ₹X, about N min faster". Paying moves the same ticket into the priority lane at the upgrade time (no check-in). Only WAITING tickets (not CALLED/GRACE/MISSED). One active ticket per person per queue: buying a pass while holding a ticket upgrades it, never a second ticket. |
| Next rule | Engine-enforced; staff cannot pick a priority person. Triage first (daily cap); else the priority head if due; else the next regular. Due = credit counter: +1 per regular call, −N per priority call, capped at N (no burst after a quiet period). No priority waiting → regulars as normal. No regular waiting → the priority head is called at once, even if not yet due (owner, 2026-10-30; engine `nextLane`, load-test fairness counts only contested calls, INC-066). |
| Settings | All business-set, no platform limits: on/off (default OFF), price, ratio N (any whole number ≥ 1, 1-in-1 allowed; the form prefills 1-in-2 when switched on), optional daily sales cap ("Sold out"), validity window, cancel refund % (default 50). |
| What regulars see | "Priority lane on · 1 in N" on the business page, join screen and ticket. People ahead and wait include expected priority calls (shared estimate + load-test invariant updated in Step 4). |
| Money | Served → kept, split business/Qpeer (demo 70/30). Customer cancels before check-in → refund at the business's % (default 50). Never checked in by the end of the window → no refund. Checked in, missed, never rejoined → no refund. Checked in but the queue closed before serving them, or the business cancels or closes early → full refund, automatic (§10.5). |
| Anti-misuse | Pass tied to the buyer's account (no transfer). 1 pass per account per queue per day, and the device hash recorded on purchases and upgrades so the same phone can't buy a second pass with another account (C2 rule extended to paid priority). Check-in needs GPS (a fake check-in only leads to Grace → Missed for the faker). Every call logged with its time (audit for staff favouritism). |
| No platform cap (owner's reasoning) | Businesses decide. Public ratings penalise unfair use: regulars rate low, reputation drops on the map, customers switch to alternatives. |
| Fit | OPD, government offices, labs, service centres, salons. Doctors with long fixed sessions need time-slot appointments: a separate later feature, not v1. |
| Later option | A customer "Running late" button that moves the person back N places by choice, before being called. |

### Decided 2026-10-18 (owner): clarifications C1–C6

The owner agreed the orchestrator's points.

| Question | Decision |
|---|---|
| C1 Credit counter | Starts at 0 when a session opens (the first priority holder waits N regular calls; no instant jump at opening). Triage calls add no credit. Regular calls add credit even if they end as No-show. Undo of Next also undoes the credit change. |
| C2 Upgrade offer | Hidden when the estimated saving is below a threshold (`upgradeMinSavingMin`, default 5 min). Never "save ~0 min" next to a price. |
| C3 Regular estimate | A range. Low = current estimate counting only priority holders already checked in. High = as if every N-th call goes to priority. The load-test checker uses the same rule. |
| C4 Ticket QR | The signed ticket QR carries the first name + last 4 phone digits only (signed, not encrypted). Staff see the full name in the console when online. |
| C5 Strikes | Paid/remote tickets that miss get no no-show strike; losing the fee is the penalty. Strikes stay for free walk-ins only (answers the earlier open question; A table above, §9.3 and HLD §5.2 / §6.4 aligned). |
| C6 Close | A queue that closes while paused counts as "closed before serving": every checked-in priority holder gets a full refund. Checked-in holders never carry over to the next day (refund instead), even with multi-day validity. |

### Decided 2026-10-18 (owner): ratings (Step 6 extra)

Replaces the older `reviews` idea (one per served token within 7 days, stars + text), superseded 2026-10-18.

| Question | Decision |
|---|---|
| Who rates | Every SERVED customer, in the app. |
| What | Two ratings, 1–5 stars each (0–5 until Step 6; see below): customer experience and service quality. |
| Where shown | Map, business card, business page (where people choose a queue). |
| Why | Completes the fairness loop: a business that favours priority too much gets rated low by regulars and loses customers. |
| Data | `ratings` table (§8), `POST /v1/tokens/:id/rating` (§12). The lane is stored per rating. Stars only, no text. |
| RT1 Split by lane (decided 2026-10-18) | Show "Regular customers 2.1★ · Priority customers 4.8★" next to "Priority lane on · 1 in N", so a blended average can't hide unfairness. |
| RT2 Integrity (decided 2026-10-18) | Only a served ticket can rate, once per ticket. Ratings shown only after at least 5 ratings (counted per lane, since RT1 shows lanes apart). The business cannot delete ratings. *Replies superseded 2026-12-06: one public note from the business instead (table below).* |

### Decided 2026-12-06 (owner) and built in Step 6 (branch `feat/step6-claim-ratings`) — claim code and ratings

Owner decisions: the claim code is the staff slip's check code; ratings stars only (no tags), asked ride-app style on the Done screen, a "Rate your visit" card on Home and the past ticket for 3 days; map and cards show one number (regular customers' experience); the business page the full split. Calls made while building (owner may revisit):

| Question | Call | Why |
|---|---|---|
| Star range | 1–5; the server rejects 0 | A star rating needs at least one star; "0" can't be tapped and would only drag averages down by mistake. |
| Rating window | Last 90 days (`RATING_WINDOW_DAYS`) | Honest and current: an old bad month doesn't stick forever, a business can't coast on old praise. |
| Aggregates | `rating_summary` table, +1 per rating in the same batch, rebuilt daily over 90 days | Ratings are written rarely, the map is read all the time: one summary row per business/lane read by the map costs far fewer D1 reads than aggregating `ratings` per map request, for one extra write per rating (~2 writes per business/lane/day for the rebuild). |
| Rate window | 3 days after serving, server-enforced | Same as the "Rate your visit" card; keeps ratings about a remembered visit. |
| Change a rating | No (v1) | Simple and unambiguous; a short edit window can come later if people ask. |
| Replies | *Superseded by the owner 2026-12-06 (follow-up):* no per-rating replies; **one public note from the business** (≤ 280 characters), shown under the ratings as "Note from <business> · 3 Dec"; the owner writes, changes or clears it in Insights ("Edit note"), staff see it read-only. Table `business_notes`; the unused `ratings.reply_*` columns stay. | One note says what the business wants everyone to know (a new counter, new hours) without hanging off one anonymous star rating. |
| Claim: code alone (owner 2026-12-06, follow-up) | The slip's check code alone, after scanning the queue QR; codes unique among the queue's active tickets (redrawn on a collision, up to 20 draws); a duplicate issued before that rule → 409 `conflict`, never a guess | The queue is known from the QR, so one field is enough; refusing a duplicate can't hand one person another's ticket, and the slip still works at the counter. |
| Business page averages (owner 2026-12-06, follow-up) | The "Last 4 weeks" card (avg wait, avg service, "waits usually as shown") left the customer page, and with it the owner's "Show public stats" switch; the live queue line is the only wait answer there. The averages stay in Insights. `GET /v1/businesses/:id` still returns `stats` (MAP-06 rules) for older builds. | Two answers to "how long?" on one page disagreed; the live one is the one that's right now. |
| Public numbers from the start | Ratings are public as soon as a lane has 5, independent of the 14-day stats rule (MAP-06) | The 5-per-lane rule already protects small samples. |
| Claim: code after claiming | Unchanged; it stays the check code at the counter. Single use = the ticket has an owner. | Slip and phone keep agreeing; staff rejoin by number + code still works. |
| Claim: wrong tries | 5 per person per queue per 10 min, stored in the QueueDO (`claim_fails`) | Codes are 4 of 31 characters (~920k); a few tries can't find one, and the DO is the queue's single writer (no D1 writes). |
| Claim: who | Registered users only (guests sign in first) | The ticket becomes the account's, like a Priority Pass. |
| Haptic tick | RN `Vibration.vibrate(10)` + `android.permission.VIBRATE` | `expo-haptics` is not installed (no network installs); needs a native rebuild. |

### Built in Step 4 (2026-10-29, branch `feat/step4-backend`) — engine details and readings to confirm

| Question | Built as |
|---|---|
| Upgrade number | An upgraded ticket keeps its number (e.g. `14`) and its signed ticket stays valid; `lane: priority` marks it. Passes get P1, P2… at check-in. |
| Lanes | The lane is the sort-key rank (0 triage, 1 priority, 2 regular). `next` and people-ahead use the shared `priority.ts` (`nextLane`, `callOrder`, `regularPeopleAhead`, `priorityPeopleAhead`); the console lists waiting tokens in predicted call order. A skipped triage token that lands in a lower lane is called from that lane. |
| Credits | Change by the lane called from (+1 regular, −N priority, 0 triage); stored in DO meta, saved in the undo record, reset at open. |
| BOOKED in D1 | `session_id = ''`, `number = 0`; the unique (queue, session, series, number) index is partial (`WHERE session_id <> ''`, migration 0006). |
| Close money | Every paid token a close ends is refunded in full, except a MISSED one at a normal close, which is forfeited. A manual close inside the posted hours counts as "closing early" (MISSED fees refunded too); auto-close never does. Business deactivate / queue archive = "the business cancels": BOOKED passes refunded, nothing carries over. |
| Money path | The DO never calls Razorpay: it writes `payment` outbox items (applied with the token rows) that set D1 `refund_due` (with `refund_paise`) or `forfeited` + a ledger `forfeit` marker. The Worker makes the refund right after a close/cancel; the 15-min cron catches the rest. Refunds are idempotent by receipt = our payment id. |
| Ledger ids | Deterministic (`capture:<id>`, `capture_business:<id>`, `refund:<id>`, `forfeit:<id>`…) with `ON CONFLICT DO NOTHING`. |
| Split | Platform constant `DEMO_BUSINESS_SHARE_PCT = 70`, stored per payment (`business_share_pct`); the queue setting `businessSharePct` is not used. |
| Reservation cancel window | Refund when cancelled at least `cancelWindowMin` before the estimated call (HLD §9 text), not "within N min of joining". |
| Sales cap / pass limit | Passes and upgrades both count for the daily cap and for "1 per account and phone per queue per day" (refunded ones too). An unpaid order of the same user is returned again. |
| Upgrade offer | The server refuses an upgrade order below the saving threshold (`invalid_state`, `details.reason = saving_below_threshold`). |
| Walk-in while holding a pass | `already_in_queue` (one active ticket per person); a remote reservation still doesn't block a walk-in (unchanged). |
| WAITING validity end | A paid reservation whose C4 validity runs out is refunded; a MISSED one expires as a no-show; a BOOKED pass past its window is forfeited. |
| K guard | `avgServiceMs` below 1 s counts as 1 s (no division by zero). |
| Audit log | Every call, skip, rejoin, check-in, booking and upgrade logs `queue-do.audit` with its time (ids/labels only). |
| C4 names | Signed ticket: `cc` (check code), `fn` (first name ≤ 20 chars, non-ASCII escaped), `p4`. `GET /console` adds `holderName` from D1; sockets never carry names. |

### Decided in Step 5 (2026-11-14, branch `feat/step5-insights`) — owner may revisit

| Question | Built as |
|---|---|
| Who sees Insights | Analytics: owner **and staff** (they run the queue). Earnings: **owner only** (money; same as the Step 4 payments list); staff get 403, non-members 404. |
| Range | `range=7|28`: IST midnight `range−1` days ago up to now (today is partial). "Previous" = the same length just before, **up to the same time of day**, so a half day is never compared with a whole one. |
| Averages | Same math as MAP-05 (shared `statAverages`): totals need 20 samples, a day's average 3, else null ("—"). No-show % = no-shows ÷ (served + no-shows). Abandonment ("gave up") = (left + cancelled) ÷ joins. |
| Peak hours | Average joins per weekday × IST hour (each weekday divided by how often it occurs in the range); `fromHour`/`toHour` frame the hours with any joins. |
| Insights (INS-06) | At most 3, fixed order, each with a threshold so thin data says nothing: busiest 2-hour window (≥ 30 joins and ≥ 1.5× the average busy hour), waits shorter/longer (≥ 20 waits each side, ≥ 1 min and ≥ 10 %), no-shows up/down (≥ 30 outcomes each side, ≥ 20 % relative and ≥ 2 points), served more/fewer (≥ 30 each side, ≥ 15 %). |
| Earnings list | Money **events** from the ledger, not payment rows: capture (+fee, split), refund (−amount, reversed split), forfeit (marker, 0). An event belongs to a payment by the deterministic ledger id prefix. The list of a range adds up exactly to its totals (a payment captured before the range and refunded in it shows only the refund). The Step 4 Payments screen stays the full payment history; Insights links to it. |
| Forfeits | `forfeitedPaise` = fees of no-show payments (information; the capture split already counts them). |
| Empty state (INS-08) | `hasData` / `firstDataAt` = any `analytics_hourly` (or ledger) row ever for the business. |
| Demo data | `scripts/demo` + demo-key routes (§19.2). Demo auth on **dev too** (namespaced `demo:` uids, scoped deletes), so the simulator also works on dev; `wipeAll` only on `demo`. Seeded passes from the simulator have no payment row (no Razorpay), so they don't show in Earnings. |
| Offline | The app keeps the last 6 Insights answers (analytics + first earnings page) per account/business/range/queue and shows them with "Saved … ago" when offline. |

Recorded note, not a rule: **RT3** for a monopoly provider (the only hospital nearby), ratings don't move customers but remain public evidence for oversight.

### Decided 2026-11-14 (owner): Step 7 verification and payouts

Decided by the owner, 2026-11-14 (side chat). Built after Step 6, in test mode. HLD §6.8 has the full text.

| Question | Decision |
|---|---|
| Problem | Anyone can create a fake business and pin. Every payment lands in Qpeer's Razorpay account; the business share (demo 70%) is only a ledger number, never paid out (§10.3). |
| Payouts | Razorpay Route. Each business gets a linked account. On each paid ticket the business share is transferred to it; Qpeer keeps the rest; Razorpay settles to the business's bank. A refund reverses the transfer. |
| Why Route | Qpeer must not hold or pay out funds itself (payment-aggregator rules). Have the legal side checked before a real launch. |
| Before the build | The owner enables Route on the Razorpay test account. |
| Identity | Delegated to Razorpay KYC (PAN, bank, business proof). An activated linked account counts as identity-verified. No separate Qpeer document review for paying businesses. |
| Location check | The owner taps "Verify location" at the pin: the walk-in GPS check, mocked locations rejected, the location never stored. |
| Reports | "Report this business" button, plus the Step 6 ratings. Several reports hide the business until Qpeer reviews it. |
| Free-only businesses | For a business that never takes payments (for example a government hospital): a document photo stored privately (for example Cloudflare R2) and a manual Qpeer admin review. Needs an admin role and a small review screen. |
| Account webhooks | Listen to Razorpay account webhooks. Linked account suspended or needing more KYC → payments off, Verified badge removed. |
| Unverified / new | Free walk-in via QR works; payments off; hidden from the map (recommended; open question above). |
| KYC activated + location verified | Free walk-in works; payments on; listed with a Verified badge. |
| Free-only, document approved + location verified | Free walk-in works; payments off; listed with a Verified badge. |
| Suspended (Razorpay) or report threshold reached | Free walk-in works only if not suspended; payments off; hidden until reviewed. |
| Earnings | The Earnings screen shows real transfer and settlement status instead of ledger-only numbers. |
| Existing data (owner, 2026-11-14) | Businesses created before Step 7 (dev and demo) stay unverified; no migration rule. The database starts clean at the real release. *Replaced 2026-12-07 for the map rule: migration 0011 sets every existing business to `verified`, so dev and demo keep showing (below).* |

### Decided 2026-12-07 (owner): pilot release (branch `feat/pilot-1`)

A scoped pilot with known clinics before Step 7: the APK is sideloaded from a QR → download page (no Play Store).

| Question | Decision |
|---|---|
| Payments | Off at the start. Worker var `PAYMENTS_ENABLED` per env (`"true"` on dev/demo/loadtest; production `"false"`; a missing value is off). Off: every route that starts a payment (reservation / Priority Pass order, Skip ahead upgrade) answers 403 `payments_off`; verify, refunds, webhooks, cancels and existing paid tickets keep working. The map sends no fees (`reserveFeePaise`/`priorityFeePaise` null). The app learns the switch from `GET /v1/health` (`paymentsEnabled`, called at startup and on every return to the foreground: the cheapest payload the app always loads, no D1) and hides everything about money (§12 and the app's `payments-switch.ts`). |
| Verification | VER-05/06 built for the pilot as "pending → approved on the admin page" (§12): new businesses are `pending`, hidden from discovery, fully usable through direct links; the admin approves or rejects with a reason; the owner can ask for another review. Approved shows nothing (no Verified badge yet). Step 7's KYC, location check and reports come later. |
| Admin page | `/admin` on the Worker. *Changed 2026-12-08 (below):* Google sign-in through the app's Firebase project + `ADMIN_EMAILS`, not Cloudflare Access; §12. |
| Sign-in | Google only in the app (`EXPO_PUBLIC_PHONE_SIGNIN`, default off in every build profile). Guests still join walk-in queues. The server still accepts phone accounts. |
| Waitlist | Email sign-ups (+ optional WhatsApp and business fields) from the product page stored on our server: `POST /v1/waitlist`, table `waitlist` (§12). CORS origins in `WAITLIST_ORIGINS`: exact origins plus one-label wildcards for a Pages project's previews. |
| Rate limits | NFR-11 built (§15): D1 fixed windows, not the Workers Rate Limiting binding (10/60 s windows only, per location, free-plan availability undocumented). |
| Later | "Any doctor" multi-queue balancing (one line served by several doctors' queues) is a future idea, not in the pilot. |

### Pilot part 2 (branch `feat/pilot-2`, 2026-12-07): production and over-the-air updates

| Question | Decision |
|---|---|
| Production Worker | `env.production` in `wrangler.jsonc`: Worker `qpeer-api-production` (`https://qpeer-api-production.qpeer-api.workers.dev`), D1 `qpeer-prod`, QueueDO, one `*/15` cron, `PAYMENTS_ENABLED="false"`, admin sign-in and waitlist vars empty until set. |
| Strictness | No code change was needed: every test-only gate was already an allow-list (§17 `ENVIRONMENT`), so `production` and unknown names are denied. `test/production.test.ts` pins it: demo and load-test tokens 401 even with both secrets set, every dev/demo/loadtest route 404 for a signed-in user, real Expo pushes, payments off, `/admin` closed until configured (page "not configured", `/admin/api` 403), demo and load-test tokens 403 on `/admin/api` in every env. |
| Ticket key | Production signs with its own Ed25519 key (`ticket-keys:gen -- --env production --app`); its public key joins the dev/demo key in the app's one bundled set (the bundle serves every build). Offline checks also match the queue id, so a dev-signed ticket cannot pass for a production queue's ticket without the dev private key. |
| App build | EAS profile `production`: APK, internal distribution (sideloaded), API = production Worker, phone sign-in off, package `com.qpeer.app` like every profile (Google sign-in is registered for it), so a demo and a production APK replace each other on one phone. |
| Updates | `expo-updates` + EAS Update. `runtimeVersion: { policy: "appVersion" }`: an update reaches only APKs of the same `version`; bump `version` with every native change. Not `fingerprint`: its hash covers the app config, which reads the `GOOGLE_SERVICES_JSON` path from the environment, so the builder's and the PC's hashes can differ and an update would match no APK. Check `ON_LOAD` with `fallbackToCacheTimeout: 0`: the app never waits for the network; a new update downloads in the background and runs from the next cold start; Profile → About shows "Update ready" with a restart. Channels per build profile: `production`, `demo`, `preview` (development: none). |
| Update env | `eas update` does not read the build profile's `env`, and EAS environment variables win over the shell. `npm run app:update -- --profile <p> --message "<m>"` takes channel, EAS environment and every `EXPO_PUBLIC_*` from `eas.json`, so an update never points at the wrong server. |

### Decided 2026-12-08 (owner): admin page behind Google sign-in (branch `feat/admin-google`)

| Question | Decision |
|---|---|
| Admin sign-in | No Cloudflare Access (Zero Trust may ask for a card). The admin page signs in with **Google through the app's existing Firebase project** (a "QPeer admin" web app in it) and the Worker keeps the server-side allow-list `ADMIN_EMAILS`. `GET /admin` is a data-free shell; every `/admin/api/*` call carries the Firebase ID token and passes only for provider `google.com`, `email_verified` true and an allowed email; demo, load-test, anonymous and phone tokens are always 403 (§12). The Access JWT check and its vars `ACCESS_TEAM_DOMAIN`/`ACCESS_AUD` are removed. |
| Config | Per-env vars `ADMIN_FIREBASE_API_KEY`, `ADMIN_FIREBASE_AUTH_DOMAIN`, `ADMIN_FIREBASE_APP_ID` (public web config, §17), secret `ADMIN_EMAILS`. The Worker host must be in Firebase Authentication → Authorized domains. |
| Redirect fallback | Used only when the popup is blocked. On a host other than the auth domain, browsers that block third-party storage (Safari, Firefox strict, Chrome with 3P cookies off) can lose the redirect result; if that bites, serve the auth helper from the Worker (Firebase "redirect best practices", option 3: proxy `/__/auth/*` to `<project>.firebaseapp.com` and set the auth domain to the Worker host). |
| Failed sign-ins | Counted per IP in D1 (`adminAuthIp`, 30 per 10 min, §15). |

### Decided 2026-12-08 (owner): changed since approval, admin page redesign (branch `fix/pilot-polish-1`)

| Question | Decision |
|---|---|
| Edits after approval | An **approved** business that changes its **name, category, address or map pin** stays approved and on the map, and each changed field is recorded in `business_changes` (migration `0012_pilot_business_changes`: `id`, `business_id`, `field` ∈ name/category/address/pin, `old_value`, `new_value` (pin = `"lat,lng"`, old null when there was none), `changed_at`, `changed_by` = the user id, `reviewed_at`, `reviewed_by`). One row per changed field per save; a value saved unchanged is no change. Hours, phone, queue names and queue settings are not tracked. Pending and rejected businesses are not tracked (the admin reviews them as a whole). |
| Review | `GET /admin/api/businesses` also returns `changed` (approved businesses with unreviewed changes, longest-waiting first, at most 50, each with its changes) and `counts.changed`. "Looks fine" = `POST /admin/api/businesses/:id/changes/reviewed` `{ until }` (marks changes saved up to the newest one the admin saw, so a later save still shows). Any approval decision (approve, reject, back to pending) marks all of the business's changes reviewed. Same Google-admin gate and same-origin JSON rule as the other actions. |
| List filter | `GET /admin/api/businesses?status=pending|verified|rejected` keeps one state (counts stay global). |
| Admin page look | Redesigned as QPeer's own tool: top bar with the app icon (data URI), views Businesses / Sign-ups, account initial with an email menu and Sign out; Mukta for UI text and Fraunces for page titles from Google Fonts; overview tiles (Pending review, Changed since approval, Approved, Rejected, Waitlist sign-ups) that filter the list; segmented filter + search (over the loaded page); a table that becomes stacked rows under 720 px; a detail drawer (full width on phones) with details, the pin in an OpenStreetMap embed plus "Open in Google Maps", the last decision and the changes since approval (pin as old/new map links); actions in the drawer with inline reason (reject) and inline "are you sure" (back to pending), a toast, and a re-fetch after every action. No `alert`/`prompt`/`confirm` (in-app browsers block them). CSP adds `https://fonts.googleapis.com` to `style-src`, `font-src https://fonts.gstatic.com`, `data:` to `img-src` and `https://www.openstreetmap.org` to `frame-src`. |
