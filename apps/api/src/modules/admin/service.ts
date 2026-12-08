import {
  ADMIN_CHANGED_MAX,
  ADMIN_PAGE_SIZE,
  type AdminBusiness,
  type AdminBusinessesResponse,
  type AdminChangedBusiness,
  type AdminSignup,
  type AdminSignupsResponse,
  type BusinessCategory,
  type BusinessVerification,
  type TrackedBusinessField,
} from "@qpeer/shared";
import { notFound } from "../../lib/errors";

/*
 * Admin page queries (pilot, owner 2026-12-07). Raw SQL: one statement per
 * list, joins the owner's user row and counts active queues.
 */

interface BusinessRow {
  id: string;
  name: string;
  category: BusinessCategory;
  address: string;
  lat: number | null;
  lng: number | null;
  phone: string | null;
  verification: BusinessVerification;
  verification_note: string | null;
  verified_at: number | null;
  verified_by: string | null;
  created_at: number;
  owner_name: string | null;
  owner_email: string | null;
  owner_phone: string | null;
  queues: number;
}

const BUSINESS_SELECT = `
  SELECT b.id, b.name, b.category, b.address, b.lat, b.lng, b.phone,
         b.verification, b.verification_note, b.verified_at, b.verified_by, b.created_at,
         u.display_name AS owner_name, u.email AS owner_email, u.phone AS owner_phone,
         (SELECT COUNT(*) FROM queues q
           WHERE q.business_id = b.id AND q.status = 'active') AS queues
  FROM businesses b
  LEFT JOIN users u ON u.id = b.owner_user_id`;

function toAdminBusiness(r: BusinessRow): AdminBusiness {
  return {
    id: r.id,
    name: r.name,
    category: r.category,
    address: r.address,
    location:
      r.lat !== null && r.lng !== null ? { lat: r.lat, lng: r.lng } : null,
    phone: r.phone,
    ownerName: r.owner_name,
    ownerEmail: r.owner_email,
    ownerPhone: r.owner_phone,
    verification: r.verification,
    verificationNote: r.verification_note,
    verifiedAt: r.verified_at,
    verifiedBy: r.verified_by,
    queues: r.queues,
    createdAt: r.created_at,
  };
}

/**
 * Pending first, then rejected, then verified; newest first in each.
 * `status` keeps one state only; `decided` keeps approved and rejected.
 */
export async function listBusinesses(
  d1: D1Database,
  page: number,
  status?: BusinessVerification | "decided",
): Promise<AdminBusinessesResponse> {
  const one = status !== undefined && status !== "decided";
  const where =
    status === "decided"
      ? "WHERE b.verification IN ('verified', 'rejected')"
      : one
        ? "WHERE b.verification = ?3"
        : "";
  const [list, counts] = await d1.batch([
    d1
      .prepare(
        `${BUSINESS_SELECT} ${where}
         ORDER BY CASE b.verification WHEN 'pending' THEN 0 WHEN 'rejected' THEN 1 ELSE 2 END,
                  b.created_at DESC, b.id
         LIMIT ?1 OFFSET ?2`,
      )
      .bind(
        ADMIN_PAGE_SIZE + 1,
        page * ADMIN_PAGE_SIZE,
        ...(one ? [status] : []),
      ),
    d1.prepare(
      "SELECT verification, COUNT(*) AS n FROM businesses GROUP BY verification",
    ),
  ]);
  const rows = (list.results ?? []) as BusinessRow[];
  const byState = { pending: 0, verified: 0, rejected: 0 };
  for (const r of (counts.results ?? []) as {
    verification: BusinessVerification;
    n: number;
  }[]) {
    byState[r.verification] = r.n;
  }
  const changed = await listChanged(d1);
  return {
    items: rows.slice(0, ADMIN_PAGE_SIZE).map(toAdminBusiness),
    page,
    hasMore: rows.length > ADMIN_PAGE_SIZE,
    changed: changed.items,
    counts: { ...byState, changed: changed.total },
  };
}

interface ChangeRow {
  id: string;
  business_id: string;
  field: TrackedBusinessField;
  old_value: string | null;
  new_value: string | null;
  changed_at: number;
}

/** Unreviewed changes of an approved business (owner 2026-12-08). */
const UNREVIEWED = `c.reviewed_at IS NULL AND b.verification = 'verified'`;

/**
 * "Changed since approval": approved businesses with unreviewed changes,
 * the longest-waiting first, each with its changes oldest first.
 */
async function listChanged(
  d1: D1Database,
): Promise<{ items: AdminChangedBusiness[]; total: number }> {
  const [ids, total] = await d1.batch([
    d1
      .prepare(
        `SELECT c.business_id AS id, MIN(c.changed_at) AS first
           FROM business_changes c JOIN businesses b ON b.id = c.business_id
          WHERE ${UNREVIEWED}
          GROUP BY c.business_id ORDER BY first, c.business_id LIMIT ?1`,
      )
      .bind(ADMIN_CHANGED_MAX),
    d1.prepare(
      `SELECT COUNT(DISTINCT c.business_id) AS n
         FROM business_changes c JOIN businesses b ON b.id = c.business_id
        WHERE ${UNREVIEWED}`,
    ),
  ]);
  const list = ((ids.results ?? []) as { id: string }[]).map((r) => r.id);
  const n = ((total.results?.[0] ?? { n: 0 }) as { n: number }).n;
  if (list.length === 0) return { items: [], total: n };
  const marks = list.map((_, i) => `?${i + 1}`).join(",");
  const [biz, changes] = await d1.batch([
    d1.prepare(`${BUSINESS_SELECT} WHERE b.id IN (${marks})`).bind(...list),
    d1
      .prepare(
        `SELECT c.id, c.business_id, c.field, c.old_value, c.new_value, c.changed_at
           FROM business_changes c JOIN businesses b ON b.id = c.business_id
          WHERE ${UNREVIEWED} AND c.business_id IN (${marks})
          ORDER BY c.changed_at,
                   CASE c.field WHEN 'name' THEN 0 WHEN 'category' THEN 1
                     WHEN 'address' THEN 2 ELSE 3 END, c.id`,
      )
      .bind(...list),
  ]);
  const byId = new Map(
    ((biz.results ?? []) as BusinessRow[]).map((r) => [r.id, r]),
  );
  const items: AdminChangedBusiness[] = [];
  for (const id of list) {
    const row = byId.get(id);
    if (!row) continue;
    items.push({
      ...toAdminBusiness(row),
      changes: ((changes.results ?? []) as ChangeRow[])
        .filter((c) => c.business_id === id)
        .map((c) => ({
          id: c.id,
          field: c.field,
          oldValue: c.old_value,
          newValue: c.new_value,
          changedAt: c.changed_at,
        })),
    });
  }
  return { items, total: n };
}

/**
 * "Looks fine": the business's unreviewed changes saved up to `until` are
 * marked reviewed by this admin. 404 for an unknown business.
 */
export async function markChangesReviewed(
  d1: D1Database,
  id: string,
  until: number,
  by: string,
  now: number,
): Promise<AdminBusiness> {
  const business = await getAdminBusiness(d1, id);
  await d1
    .prepare(
      `UPDATE business_changes SET reviewed_at = ?3, reviewed_by = ?4
        WHERE business_id = ?1 AND reviewed_at IS NULL AND changed_at <= ?2`,
    )
    .bind(id, until, now, by)
    .run();
  return business;
}

export async function getAdminBusiness(
  d1: D1Database,
  id: string,
): Promise<AdminBusiness> {
  const row = await d1
    .prepare(`${BUSINESS_SELECT} WHERE b.id = ?1`)
    .bind(id)
    .first<BusinessRow>();
  if (!row) throw notFound();
  return toAdminBusiness(row);
}

/**
 * Approve, reject (with the reason) or put back to pending. Records who
 * decided and when. Approving clears the old reason; back to pending keeps
 * it so the next look still sees why it was rejected.
 */
export async function setVerification(
  d1: D1Database,
  id: string,
  to: BusinessVerification,
  by: string,
  now: number,
  note?: string,
): Promise<AdminBusiness> {
  const noteSql =
    to === "rejected"
      ? "verification_note = ?5,"
      : to === "verified"
        ? "verification_note = NULL,"
        : "";
  const stmt = d1
    .prepare(
      `UPDATE businesses SET verification = ?2, ${noteSql}
         verified_at = ?3, verified_by = ?4, updated_at = ?3
       WHERE id = ?1`,
    )
    .bind(
      ...(to === "rejected"
        ? [id, to, now, by, note ?? ""]
        : [id, to, now, by]),
    );
  // Any decision covers the whole business, so its changes count as reviewed.
  const [r] = await d1.batch([
    stmt,
    d1
      .prepare(
        `UPDATE business_changes SET reviewed_at = ?2, reviewed_by = ?3
          WHERE business_id = ?1 AND reviewed_at IS NULL`,
      )
      .bind(id, now, by),
  ]);
  if ((r.meta.changes ?? 0) === 0) throw notFound();
  return getAdminBusiness(d1, id);
}

interface SignupRow {
  email: string;
  is_business: number;
  business_name: string | null;
  business_type: string | null;
  city: string | null;
  whatsapp: string | null;
  source: string | null;
  created_at: number;
  updated_at: number;
}

function toSignup(r: SignupRow): AdminSignup {
  return {
    email: r.email,
    isBusiness: r.is_business === 1,
    businessName: r.business_name,
    businessType: r.business_type,
    city: r.city,
    whatsapp: r.whatsapp,
    source: r.source,
    createdAt: r.created_at,
    updatedAt: r.updated_at,
  };
}

const SIGNUP_SELECT = `SELECT email, is_business, business_name, business_type, city,
  whatsapp, source, created_at, updated_at FROM waitlist`;

export async function listSignups(
  d1: D1Database,
  page: number,
): Promise<AdminSignupsResponse> {
  const [list, totals] = await d1.batch([
    d1
      .prepare(
        `${SIGNUP_SELECT} ORDER BY created_at DESC, id LIMIT ?1 OFFSET ?2`,
      )
      .bind(ADMIN_PAGE_SIZE + 1, page * ADMIN_PAGE_SIZE),
    d1.prepare(
      "SELECT COUNT(*) AS n, COALESCE(SUM(is_business), 0) AS b FROM waitlist",
    ),
  ]);
  const rows = (list.results ?? []) as SignupRow[];
  const t = (totals.results?.[0] ?? { n: 0, b: 0 }) as { n: number; b: number };
  return {
    items: rows.slice(0, ADMIN_PAGE_SIZE).map(toSignup),
    page,
    hasMore: rows.length > ADMIN_PAGE_SIZE,
    totals: { all: t.n, businesses: t.b },
  };
}

/** Most rows one CSV download holds (the pilot list is far smaller). */
export const CSV_MAX_ROWS = 10_000;

/**
 * A CSV cell: quoted when needed; a value a spreadsheet would run as a
 * formula (`=…`, `@…`, `+`/`-` not followed by a number) gets a leading `'`.
 */
export function csvCell(v: string | number | boolean | null): string {
  if (v === null) return "";
  let s = String(v);
  if (/^[=@\t\r]/.test(s) || /^[+-](?![0-9 ]+$)/.test(s)) s = `'${s}`;
  return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

export async function signupsCsv(d1: D1Database): Promise<string> {
  const { results } = await d1
    .prepare(`${SIGNUP_SELECT} ORDER BY created_at DESC, id LIMIT ?1`)
    .bind(CSV_MAX_ROWS)
    .all<SignupRow>();
  const head = [
    "email",
    "business",
    "business_name",
    "business_type",
    "city",
    "whatsapp",
    "source",
    "created_at",
    "updated_at",
  ];
  const lines = [head.join(",")];
  for (const r of results) {
    lines.push(
      [
        r.email,
        r.is_business === 1 ? "yes" : "no",
        r.business_name,
        r.business_type,
        r.city,
        r.whatsapp,
        r.source,
        new Date(r.created_at).toISOString(),
        new Date(r.updated_at).toISOString(),
      ]
        .map(csvCell)
        .join(","),
    );
  }
  return `${lines.join("\r\n")}\r\n`;
}
