import {
  type BusinessRole,
  type BusinessStats,
  type BusinessView,
  businessShownWait,
  type CreateBusinessBody,
  type CreateQueueBody,
  isOpenAt,
  type ListingRequirement,
  liveQueueRows,
  priorityInfo,
  type QueueInfoResponse,
  type QueueLiveSummary,
  QueueSettings,
  type QueueView,
  queueJoinUrl,
  type ServiceAverage,
  STATS_PUBLIC_AFTER_DAYS,
  STATS_WINDOW_DAYS,
  statAverages,
  summarizeQueues,
  todayHours,
  type UpdateBusinessBody,
  type UpdateQueueBody,
} from "@qpeer/shared";
import { and, asc, eq, gte, inArray, sql } from "drizzle-orm";
import type { Db } from "../../db/client";
import {
  analyticsHourly,
  type Business,
  businessChanges,
  businesses,
  businessMembers,
  type Queue,
  type QueueSnapshot,
  queueSnapshots,
  queues,
} from "../../db/schema";
import type { Bindings } from "../../env";
import { AppError, notFound } from "../../lib/errors";
import { geohash } from "../../lib/geo";
import { newId } from "../../lib/ids";
import { DAY_MS, toMs } from "../../lib/time";
import { findRole } from "../../middleware/guards";
import type { PaidOutcome } from "../../queue/queue-do";
import { businessCrowd } from "../crowd/service";
import { type PayEnv, refundOutcomes } from "../payments/service";
import { queueStub, unwrap } from "../queue/do-client";
import { businessNote, publicRatings } from "../ratings/service";

export const MAX_ACTIVE_QUEUES = 10;

export interface ServiceCtx {
  db: Db;
  now: number;
  /** For QueueDO calls (init, settings, close, live summary) and refunds on close. */
  env: Pick<Bindings, "QUEUE"> & Partial<PayEnv>;
}

/** Refunds after the business cancels (deactivate, archive): Step 4, §10.5. */
async function refundAfterClose(
  { db, now, env }: ServiceCtx,
  outcomes: PaidOutcome[],
): Promise<void> {
  if (outcomes.length === 0 || !env.DB) return;
  await refundOutcomes({ db, now, env: env as PayEnv }, outcomes);
}

// ---------- views ----------

function queueView(
  q: Queue,
  role: BusinessRole | null,
  live?: QueueLiveSummary | null,
): QueueView {
  const view: QueueView = {
    id: q.id,
    businessId: q.businessId,
    name: q.name,
    status: q.status,
    joinUrl: queueJoinUrl(q.id),
    createdAt: toMs(q.createdAt),
    updatedAt: toMs(q.updatedAt),
  };
  if (live !== undefined) view.live = live;
  // PRI-07: "Priority lane on · 1 in N" is public.
  view.priority = priorityInfo(QueueSettings.parse(q.settingsJson));
  if (role) {
    view.settings = QueueSettings.parse(q.settingsJson);
    view.settingsVersion = q.settingsVersion;
  }
  return view;
}

/** D1 map snapshot → live summary (QUE-18). */
export function snapshotSummary(s: QueueSnapshot): QueueLiveSummary {
  return {
    status: !s.isOpen ? "closed" : s.isPaused ? "paused" : "open",
    nowServing: s.nowServing,
    waiting: s.waiting,
    waitLowMs: s.etaLowMs,
    waitHighMs: s.etaHighMs,
    updatedAt: toMs(s.updatedAt),
    inService: s.inService,
  };
}

async function loadSnapshots(
  db: Db,
  queueIds: string[],
): Promise<Map<string, QueueLiveSummary>> {
  if (queueIds.length === 0) return new Map();
  const rows = await db
    .select()
    .from(queueSnapshots)
    .where(inArray(queueSnapshots.queueId, queueIds))
    .all();
  return new Map(rows.map((r) => [r.queueId, snapshotSummary(r)]));
}

/** BIZ-07: what is still missing before the business can be listed on the map. */
function missingForListing(b: Business, qs: Queue[]): ListingRequirement[] {
  const missing: ListingRequirement[] = [];
  if (b.lat === null || b.lng === null) missing.push("pin");
  if (!qs.some((q) => q.status === "active")) missing.push("queue");
  return missing;
}

/** Listed = active AND has a pin AND at least one non-archived queue. */
export function isListed(b: Business, qs: Queue[]): boolean {
  return b.status === "active" && missingForListing(b, qs).length === 0;
}

function location(b: Business) {
  return b.lat !== null && b.lng !== null ? { lat: b.lat, lng: b.lng } : null;
}

function businessView(
  b: Business,
  qs: Queue[],
  role: BusinessRole | null,
  snapshots: Map<string, QueueLiveSummary>,
  now: number,
): BusinessView {
  const visibleQueues = role ? qs : qs.filter((q) => q.status === "active");
  const view: BusinessView = {
    id: b.id,
    name: b.name,
    category: b.category,
    address: b.address,
    phone: b.phone,
    location: location(b),
    hours: b.hoursJson,
    isOpenNow: isOpenAt(b.hoursJson, now),
    todayHours: todayHours(b.hoursJson, now),
    status: b.status,
    listed: isListed(b, qs),
    myRole: role,
    queues: visibleQueues.map((q) =>
      queueView(q, role, snapshots.get(q.id) ?? null),
    ),
    createdAt: toMs(b.createdAt),
    updatedAt: toMs(b.updatedAt),
  };
  if (role === "owner") view.missingForListing = missingForListing(b, qs);
  if (role) {
    view.publicStats = b.publicStats;
    view.verification = b.verification;
    view.verificationNote =
      b.verification === "rejected" ? b.verificationNote : null;
  }
  return view;
}

/**
 * Sets `first_listed_at` the first time the business is listed (BIZ-07 rule in
 * SQL). Call after anything that can make a business listed: pin set, queue
 * created, activation. Never cleared (MAP-06 clock).
 */
async function markFirstListed(
  db: Db,
  businessId: string,
  now: number,
): Promise<void> {
  await db.run(sql`
    UPDATE ${businesses} SET first_listed_at = ${now}
    WHERE id = ${businessId} AND first_listed_at IS NULL
      AND status = 'active' AND lat IS NOT NULL AND lng IS NOT NULL
      AND EXISTS (
        SELECT 1 FROM ${queues} q
        WHERE q.business_id = ${businessId} AND q.status = 'active'
      )
  `);
}

/** MAP-06: non-members see stats after 14 days listed, or when the owner opted in. */
export function statsVisible(
  b: Business,
  role: BusinessRole | null,
  now: number,
): boolean {
  if (role) return true;
  if (b.publicStats) return true;
  return (
    b.firstListedAt !== null &&
    now - toMs(b.firstListedAt) >= STATS_PUBLIC_AFTER_DAYS * DAY_MS
  );
}

/**
 * MAP-05: public stats from `analytics_hourly` over the last 28 days, one
 * aggregate query on idx(business_id, hour_start).
 */
export async function businessStats(
  db: Db,
  businessId: string,
  now: number,
): Promise<BusinessStats> {
  const since = now - STATS_WINDOW_DAYS * DAY_MS;
  const row = await db
    .select({
      served: sql<number>`COALESCE(SUM(${analyticsHourly.served}), 0)`,
      sumWaitMs: sql<number>`COALESCE(SUM(${analyticsHourly.sumWaitMs}), 0)`,
      waits: sql<number>`COALESCE(SUM(${analyticsHourly.waits}), 0)`,
      sumIntervalMs: sql<number>`COALESCE(SUM(${analyticsHourly.sumIntervalMs}), 0)`,
      intervals: sql<number>`COALESCE(SUM(${analyticsHourly.intervals}), 0)`,
      etaHits: sql<number>`COALESCE(SUM(${analyticsHourly.etaHits}), 0)`,
      etaTotal: sql<number>`COALESCE(SUM(${analyticsHourly.etaTotal}), 0)`,
    })
    .from(analyticsHourly)
    .where(
      and(
        eq(analyticsHourly.businessId, businessId),
        gte(analyticsHourly.hourStart, since),
      ),
    )
    .get();
  const r = row ?? {
    served: 0,
    sumWaitMs: 0,
    waits: 0,
    sumIntervalMs: 0,
    intervals: 0,
    etaHits: 0,
    etaTotal: 0,
  };
  // Same math as the owner's Insights (shared `statAverages`).
  return {
    windowDays: STATS_WINDOW_DAYS,
    servedCount: r.served,
    ...statAverages(r),
  };
}

export async function loadQueues(
  db: Db,
  businessIds: string[],
): Promise<Queue[]> {
  if (businessIds.length === 0) return [];
  return db
    .select()
    .from(queues)
    .where(inArray(queues.businessId, businessIds))
    .orderBy(asc(queues.createdAt), asc(queues.id))
    .all();
}

export async function loadBusiness(
  db: Db,
  businessId: string,
): Promise<Business> {
  const b = await db
    .select()
    .from(businesses)
    .where(eq(businesses.id, businessId))
    .get();
  if (!b) throw notFound();
  return b;
}

async function viewFor(
  db: Db,
  businessId: string,
  role: BusinessRole | null,
  now: number,
): Promise<BusinessView> {
  const b = await loadBusiness(db, businessId);
  const qs = await loadQueues(db, [b.id]);
  return businessView(
    b,
    qs,
    role,
    await loadSnapshots(
      db,
      qs.map((q) => q.id),
    ),
    now,
  );
}

// ---------- businesses ----------

/**
 * BIZ-01: create a business; the creator becomes its owner. It starts
 * `pending` (VER-05, pilot 2026-12-07): it works through its QR code and
 * links at once and shows on the map once an admin approves it. Load-test
 * owners' businesses start approved (the run checks them on the map).
 */
export async function createBusiness(
  { db, now }: ServiceCtx,
  ownerUserId: string,
  body: CreateBusinessBody,
  opts: { autoVerify?: boolean } = {},
): Promise<BusinessView> {
  const id = newId();
  const at = new Date(now);
  const verified = opts.autoVerify === true;
  await db.batch([
    db.insert(businesses).values({
      id,
      ownerUserId,
      name: body.name,
      category: body.category,
      address: body.address,
      phone: body.phone ?? null,
      lat: body.location?.lat ?? null,
      lng: body.location?.lng ?? null,
      geohash: body.location ? geohash(body.location) : null,
      hoursJson: body.hours,
      status: "active",
      verification: verified ? "verified" : "pending",
      verifiedAt: verified ? at : null,
      verifiedBy: verified ? "loadtest" : null,
      createdAt: at,
      updatedAt: at,
    }),
    db.insert(businessMembers).values({
      businessId: id,
      userId: ownerUserId,
      role: "owner",
      createdAt: at,
      updatedAt: at,
    }),
  ]);
  return viewFor(db, id, "owner", now);
}

/** BIZ-09/BIZ-15: businesses the user is a member of, with role and queues. */
export async function listMyBusinesses(
  db: Db,
  userId: string,
  now: number,
): Promise<BusinessView[]> {
  const rows = await db
    .select({ business: businesses, role: businessMembers.role })
    .from(businessMembers)
    .innerJoin(businesses, eq(businesses.id, businessMembers.businessId))
    .where(eq(businessMembers.userId, userId))
    .orderBy(asc(businesses.createdAt), asc(businesses.id))
    .all();
  const qs = await loadQueues(
    db,
    rows.map((r) => r.business.id),
  );
  const snaps = await loadSnapshots(
    db,
    qs.map((q) => q.id),
  );
  return rows.map((r) =>
    businessView(
      r.business,
      qs.filter((q) => q.businessId === r.business.id),
      r.role,
      snaps,
      now,
    ),
  );
}

/**
 * Members see the full view; others only a listed business (else 404). Adds
 * the MAP-05 stats, hidden from non-members by the MAP-06 rule.
 */
export async function getBusinessForViewer(
  db: Db,
  businessId: string,
  userId: string,
  now: number,
): Promise<BusinessView> {
  const b = await db
    .select()
    .from(businesses)
    .where(eq(businesses.id, businessId))
    .get();
  if (!b) throw notFound();
  const role = await findRole(db, b.id, userId);
  const qs = await loadQueues(db, [b.id]);
  if (!role && !isListed(b, qs)) throw notFound();
  const view = businessView(
    b,
    qs,
    role,
    await loadSnapshots(
      db,
      qs.map((q) => q.id),
    ),
    now,
  );
  const [stats, ratings, note, crowd] = await Promise.all([
    statsVisible(b, role, now) ? businessStats(db, b.id, now) : null,
    // Step 6: public from the start; each lane hides itself under 5 (RT2).
    publicRatings(db, b.id),
    // The business's one public note (decided 2026-12-06).
    businessNote(db, b.id),
    // Crowd counter (demo 2026-12-09): null without one or when stale.
    businessCrowd(db, b.id, now),
  ]);
  view.stats = stats;
  view.ratings = ratings;
  view.note = note;
  view.crowd = crowd;
  // Crowd chain (2026-12-10): the same shown wait and level as the map item.
  const rows = liveQueueRows(view.queues);
  Object.assign(
    view,
    businessShownWait(
      { queues: rows, summary: summarizeQueues(rows), crowd },
      now,
    ),
  );
  return view;
}

/** A pin as stored in `business_changes`: "lat,lng", or null for no pin. */
function pinText(lat: number | null, lng: number | null): string | null {
  return lat === null || lng === null ? null : `${lat},${lng}`;
}

/**
 * "Changed since approval" (owner 2026-12-08): the fields of an approved
 * business an admin wants to see again when they change. Hours, phone and
 * queues are not tracked; a value saved unchanged is not a change.
 */
function trackedChanges(
  b: Business,
  patch: UpdateBusinessBody,
): {
  field: "name" | "category" | "address" | "pin";
  oldValue: string | null;
  newValue: string | null;
}[] {
  const out: ReturnType<typeof trackedChanges> = [];
  if (patch.name !== undefined && patch.name !== b.name) {
    out.push({ field: "name", oldValue: b.name, newValue: patch.name });
  }
  if (patch.category !== undefined && patch.category !== b.category) {
    out.push({
      field: "category",
      oldValue: b.category,
      newValue: patch.category,
    });
  }
  if (patch.address !== undefined && patch.address !== b.address) {
    out.push({
      field: "address",
      oldValue: b.address,
      newValue: patch.address,
    });
  }
  if (patch.location !== undefined) {
    const oldPin = pinText(b.lat, b.lng);
    const newPin = pinText(patch.location.lat, patch.location.lng);
    if (oldPin !== newPin) {
      out.push({ field: "pin", oldValue: oldPin, newValue: newPin });
    }
  }
  return out;
}

/** BIZ-02/04/05: partial update, including moving the pin. Caller is the owner. */
export async function updateBusiness(
  { db, now, env }: ServiceCtx,
  businessId: string,
  patch: UpdateBusinessBody,
  by: string,
): Promise<BusinessView> {
  const [before] = await db
    .select()
    .from(businesses)
    .where(eq(businesses.id, businessId))
    .limit(1);
  if (!before) throw notFound();
  const changes =
    before.verification === "verified"
      ? trackedChanges(before, patch).map((c) => ({
          id: newId(),
          businessId,
          ...c,
          changedAt: new Date(now),
          changedBy: by,
        }))
      : [];
  const set: Partial<typeof businesses.$inferInsert> = {
    updatedAt: new Date(now),
  };
  if (patch.name !== undefined) set.name = patch.name;
  if (patch.category !== undefined) set.category = patch.category;
  if (patch.address !== undefined) set.address = patch.address;
  if (patch.phone !== undefined) set.phone = patch.phone;
  if (patch.hours !== undefined) set.hoursJson = patch.hours;
  if (patch.publicStats !== undefined) set.publicStats = patch.publicStats;
  if (patch.location !== undefined) {
    set.lat = patch.location.lat;
    set.lng = patch.location.lng;
    set.geohash = geohash(patch.location);
  }
  const updated = await db
    .update(businesses)
    .set(set)
    .where(eq(businesses.id, businessId))
    .returning({ id: businesses.id });
  if (updated.length === 0) throw notFound();
  if (changes.length > 0) await db.insert(businessChanges).values(changes);
  if (patch.location !== undefined) {
    // BIZ-04: the map snapshot follows the pin immediately.
    await db
      .update(queueSnapshots)
      .set({ lat: patch.location.lat, lng: patch.location.lng })
      .where(eq(queueSnapshots.businessId, businessId));
    await markFirstListed(db, businessId, now);
  }
  if (patch.name !== undefined || patch.hours !== undefined) {
    for (const q of await loadQueues(db, [businessId])) {
      const stub = queueStub(env, q.id);
      if (patch.name !== undefined) {
        await stub.setLabels({ businessName: patch.name });
      }
      // B20: the auto-close follows the new hours at once.
      if (patch.hours !== undefined && q.status === "active") {
        await stub.setHours(patch.hours);
      }
    }
  }
  return viewFor(db, businessId, "owner", now);
}

/**
 * BIZ-08: deactivate/activate. Idempotent; `updated_at` only moves on a real
 * change. Deactivating closes every queue's live session (tokens expire).
 */
export async function setBusinessStatus(
  { db, now, env }: ServiceCtx,
  businessId: string,
  status: Business["status"],
): Promise<BusinessView> {
  await db
    .update(businesses)
    .set({ status, updatedAt: new Date(now) })
    .where(
      and(
        eq(businesses.id, businessId),
        sql`${businesses.status} <> ${status}`,
      ),
    );
  if (status === "inactive") {
    for (const q of await loadQueues(db, [businessId])) {
      // The business cancels: every paid token (BOOKED passes too) is
      // refunded in full and nothing carries over (§10.5, PAY-15).
      const r = unwrap(await queueStub(env, q.id).close({ business: true }));
      await refundAfterClose({ db, now, env }, r.paidTokens);
    }
  } else {
    await markFirstListed(db, businessId, now);
  }
  return viewFor(db, businessId, "owner", now);
}

/**
 * Pilot (2026-12-07): the owner fixed what the admin's note asked for and
 * asks for another look: `rejected` → `pending` (the note stays for the
 * admin). Pending already: nothing changes. Approved: 409 `invalid_state`.
 */
export async function askForReview(
  { db, now }: ServiceCtx,
  businessId: string,
): Promise<BusinessView> {
  const b = await loadBusiness(db, businessId);
  if (b.verification === "verified") {
    throw new AppError(409, "invalid_state", "This business is approved");
  }
  if (b.verification === "rejected") {
    await db
      .update(businesses)
      .set({ verification: "pending", updatedAt: new Date(now) })
      .where(
        and(
          eq(businesses.id, businessId),
          eq(businesses.verification, "rejected"),
        ),
      );
  }
  return viewFor(db, businessId, "owner", now);
}

// ---------- queues ----------

/** BIZ-10/12: new queue with default settings merged with the patch. Max 10 active. */
export async function createQueue(
  { db, now, env }: ServiceCtx,
  businessId: string,
  body: CreateQueueBody,
): Promise<QueueView> {
  const id = newId();
  const settings = QueueSettings.parse(body.settings ?? {});
  // One statement: the limit check and the insert cannot race each other.
  const result = await db.run(sql`
    INSERT INTO ${queues}
      (id, business_id, name, status, settings_json, settings_version, created_at, updated_at)
    SELECT ${id}, ${businessId}, ${body.name}, 'active', ${JSON.stringify(settings)}, 1, ${now}, ${now}
    WHERE (
      SELECT COUNT(*) FROM ${queues}
      WHERE business_id = ${businessId} AND status = 'active'
    ) < ${MAX_ACTIVE_QUEUES}
  `);
  if (result.meta.changes !== 1) {
    throw new AppError(
      409,
      "conflict",
      `A business can have at most ${MAX_ACTIVE_QUEUES} active queues`,
    );
  }
  await markFirstListed(db, businessId, now);
  const q = await loadQueue(db, id);
  await initQueueDO(db, env, q);
  return queueView(q, "owner");
}

/**
 * The queue's average time per person over the stats window (28 days), from
 * `analytics_hourly` (primary key (queue_id, hour_start)): the "Avg service"
 * of the stats card, per queue. Null without any interval.
 */
export async function queueServiceAverage(
  db: Db,
  queueId: string,
  now: number,
): Promise<ServiceAverage | null> {
  const row = await db
    .select({
      sum: sql<number>`COALESCE(SUM(${analyticsHourly.sumIntervalMs}), 0)`,
      n: sql<number>`COALESCE(SUM(${analyticsHourly.intervals}), 0)`,
    })
    .from(analyticsHourly)
    .where(
      and(
        eq(analyticsHourly.queueId, queueId),
        gte(analyticsHourly.hourStart, now - STATS_WINDOW_DAYS * DAY_MS),
      ),
    )
    .get();
  if (!row || row.n <= 0) return null;
  return { avgMs: Math.round(row.sum / row.n), samples: row.n };
}

/**
 * Gives the QueueDO its identity, names and settings. Idempotent. With
 * `now` (queue open) it also sends the 4-week average service time, the
 * wait estimate's prior (§9.6); without, the DO keeps the one it has.
 */
export async function initQueueDO(
  db: Db,
  env: Pick<Bindings, "QUEUE">,
  q: Queue,
  now?: number,
): Promise<void> {
  const [b, serviceAvg] = await Promise.all([
    loadBusiness(db, q.businessId),
    now === undefined ? undefined : queueServiceAverage(db, q.id, now),
  ]);
  const stub = queueStub(env, q.id);
  await stub.init({
    queueId: q.id,
    businessId: q.businessId,
    settings: QueueSettings.parse(q.settingsJson),
    settingsVersion: q.settingsVersion,
    queueName: q.name,
    businessName: b.name,
    ...(serviceAvg === undefined ? {} : { serviceAvg }),
  });
  // B20: the DO needs the hours for its auto-close.
  await stub.setHours(b.hoursJson);
}

export async function loadQueue(db: Db, queueId: string): Promise<Queue> {
  const q = await db.select().from(queues).where(eq(queues.id, queueId)).get();
  if (!q) throw notFound();
  return q;
}

/**
 * BIZ-11/12: rename and/or patch settings. `settings_version` goes up only when
 * the merged settings differ from the stored ones.
 */
export async function updateQueue(
  { db, now, env }: ServiceCtx,
  queueId: string,
  body: UpdateQueueBody,
): Promise<QueueView> {
  const q = await loadQueue(db, queueId);
  if (q.status === "archived") {
    throw new AppError(409, "invalid_state", "Archived queues can't be edited");
  }

  const set: Partial<typeof queues.$inferInsert> = {};
  if (body.name !== undefined && body.name !== q.name) set.name = body.name;
  if (body.settings !== undefined) {
    const current = QueueSettings.parse(q.settingsJson);
    const merged = QueueSettings.parse({ ...current, ...body.settings });
    if (JSON.stringify(merged) !== JSON.stringify(current)) {
      set.settingsJson = merged;
      set.settingsVersion = q.settingsVersion + 1;
    }
  }
  if (Object.keys(set).length === 0) return queueView(q, "owner");

  set.updatedAt = new Date(now);
  // Guard on the version we read so two concurrent patches can't both apply one bump.
  const updated = await db
    .update(queues)
    .set(set)
    .where(
      and(
        eq(queues.id, queueId),
        eq(queues.settingsVersion, q.settingsVersion),
      ),
    )
    .returning();
  if (updated.length === 0) {
    throw new AppError(
      409,
      "conflict",
      "The queue was changed at the same time; try again",
    );
  }
  const stub = queueStub(env, queueId);
  if (set.settingsJson && set.settingsVersion) {
    // Applies to new tokens only; the DO ignores versions it already has.
    await stub.updateSettings(set.settingsJson, set.settingsVersion);
  }
  if (set.name) await stub.setLabels({ queueName: set.name });
  return queueView(updated[0], "owner");
}

/** Active (WAITING/CALLED/GRACE) tokens in a queue, from its QueueDO. */
export async function countActiveTokens(
  env: Pick<Bindings, "QUEUE">,
  queueId: string,
): Promise<number> {
  return queueStub(env, queueId).countActiveTokens();
}

/** BIZ-11: archive a queue, only when nobody is waiting. Idempotent. Ends its session. */
export async function archiveQueue(
  { db, now, env }: ServiceCtx,
  queueId: string,
): Promise<QueueView> {
  const q = await loadQueue(db, queueId);
  if (q.status === "archived") return queueView(q, "owner");
  if ((await countActiveTokens(env, queueId)) > 0) {
    throw new AppError(
      409,
      "invalid_state",
      "The queue still has waiting tokens",
    );
  }
  // Archive = the business ends this queue: BOOKED passes are refunded (§10.5).
  const closed = unwrap(
    await queueStub(env, queueId).close({ business: true }),
  );
  await refundAfterClose({ db, now, env }, closed.paidTokens);
  const [updated] = await db
    .update(queues)
    .set({ status: "archived", updatedAt: new Date(now) })
    .where(eq(queues.id, queueId))
    .returning();
  return queueView(updated, "owner");
}

/**
 * JON-03: public queue info. Non-members get 404 unless the queue is active and
 * its business is listed.
 */
export async function getQueueInfo(
  { db, env, now }: ServiceCtx,
  queueId: string,
  userId: string,
): Promise<QueueInfoResponse> {
  const q = await db.select().from(queues).where(eq(queues.id, queueId)).get();
  if (!q) throw notFound();
  const b = await loadBusiness(db, q.businessId);
  const role = await findRole(db, b.id, userId);
  const listed = isListed(b, await loadQueues(db, [b.id]));
  if (!role && (!listed || q.status !== "active")) throw notFound();
  const settings = QueueSettings.parse(q.settingsJson);
  const live = await queueStub(env, q.id).getSummary();
  return {
    queue: queueView(q, role),
    business: {
      id: b.id,
      name: b.name,
      category: b.category,
      address: b.address,
      location: location(b),
      status: b.status,
      listed,
      isOpenNow: isOpenAt(b.hoursJson, now),
      todayHours: todayHours(b.hoursJson, now),
    },
    myRole: role,
    live,
    // The join screen shows the walk-in radius to everyone.
    joinRadiusM: settings.joinRadiusM,
    // Step 4 (§12): the public Priority Pass fields for "Priority lane on ·
    // 1 in N", the price and "Sold out". Other settings stay members-only.
    priority: {
      ...priorityInfo(settings),
      soldOut: live.priority?.soldOut ?? false,
    },
  };
}
