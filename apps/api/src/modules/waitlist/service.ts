import type { WaitlistBody } from "@qpeer/shared";
import { newId } from "../../lib/ids";

/**
 * One row per email: a new email is inserted; a known one is updated with
 * the new answers (a field left empty this time keeps the earlier value).
 */
export async function upsertWaitlist(
  d1: D1Database,
  body: WaitlistBody,
  now: number,
): Promise<void> {
  await d1
    .prepare(
      `INSERT INTO waitlist
         (id, email, is_business, business_name, business_type, city, whatsapp, source, created_at, updated_at)
       VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?9)
       ON CONFLICT (email) DO UPDATE SET
         is_business = excluded.is_business,
         business_name = COALESCE(excluded.business_name, waitlist.business_name),
         business_type = COALESCE(excluded.business_type, waitlist.business_type),
         city = COALESCE(excluded.city, waitlist.city),
         whatsapp = COALESCE(excluded.whatsapp, waitlist.whatsapp),
         source = COALESCE(excluded.source, waitlist.source),
         updated_at = excluded.updated_at`,
    )
    .bind(
      newId(),
      body.email,
      body.isBusiness ? 1 : 0,
      body.businessName ?? null,
      body.businessType ?? null,
      body.city ?? null,
      body.whatsapp ?? null,
      body.source ?? null,
      now,
    )
    .run();
}
