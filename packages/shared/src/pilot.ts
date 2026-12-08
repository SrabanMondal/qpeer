import { z } from "zod";
import {
  BusinessCategory,
  BusinessVerification,
  VERIFICATION_NOTE_MAX,
} from "./business";

/*
 * Pilot release (owner decisions 2026-12-07): the waitlist of the product
 * page and the admin page's JSON.
 */

const Optional = (max: number) =>
  z
    .string()
    .trim()
    .max(max)
    .optional()
    .transform((v) => (v === undefined || v === "" ? undefined : v));

/**
 * POST /v1/waitlist (public, from the product page). The email is stored
 * trimmed and lowercased. `website` is a hidden honeypot field: people
 * never fill it, so a non-empty value is a bot (answered 200, nothing
 * stored). Unknown fields are ignored so the page can grow.
 */
export const WaitlistBody = z.object({
  email: z.string().trim().toLowerCase().max(254).email("Expected an email"),
  isBusiness: z.boolean().default(false),
  businessName: Optional(80),
  /** Free text ("Clinic", "Bank"…); the page may offer the categories. */
  businessType: Optional(40),
  city: Optional(60),
  whatsapp: z
    .string()
    .trim()
    .max(20)
    .optional()
    .transform((v) => (v === undefined || v === "" ? undefined : v))
    .refine((v) => v === undefined || /^\+?[0-9 ]{7,16}$/.test(v), {
      message: "Expected a phone number",
    }),
  /** Where the sign-up came from ("home", "for-business"…). */
  source: Optional(40),
  /** Honeypot: must stay empty. */
  website: z.string().max(500).optional(),
});

export type WaitlistBody = z.infer<typeof WaitlistBody>;
export type WaitlistInput = z.input<typeof WaitlistBody>;

/** Always `{ ok: true }`: the answer never says whether the email was new. */
export const WaitlistResponse = z.object({ ok: z.literal(true) });
export type WaitlistResponse = z.infer<typeof WaitlistResponse>;

/** Rows per page on the admin page. */
export const ADMIN_PAGE_SIZE = 50;

/** One business on the admin page (GET /admin/api/businesses). */
export const AdminBusiness = z.object({
  id: z.string(),
  name: z.string(),
  category: BusinessCategory,
  address: z.string(),
  location: z.object({ lat: z.number(), lng: z.number() }).nullable(),
  phone: z.string().nullable(),
  ownerName: z.string().nullable(),
  ownerEmail: z.string().nullable(),
  ownerPhone: z.string().nullable(),
  verification: BusinessVerification,
  verificationNote: z.string().nullable(),
  verifiedAt: z.number().int().nullable(),
  verifiedBy: z.string().nullable(),
  /** Active (not archived) queues. */
  queues: z.number().int(),
  createdAt: z.number().int(),
});

export type AdminBusiness = z.infer<typeof AdminBusiness>;

/** Fields of an approved business whose changes an admin reviews. */
export const TrackedBusinessField = z.enum([
  "name",
  "category",
  "address",
  "pin",
]);
export type TrackedBusinessField = z.infer<typeof TrackedBusinessField>;

/**
 * One unreviewed change of an approved business (owner 2026-12-08).
 * Category values are the category key; pin values are "lat,lng" (old null
 * when there was no pin).
 */
export const AdminBusinessChange = z.object({
  id: z.string(),
  field: TrackedBusinessField,
  oldValue: z.string().nullable(),
  newValue: z.string().nullable(),
  changedAt: z.number().int(),
});
export type AdminBusinessChange = z.infer<typeof AdminBusinessChange>;

/** An approved business with changes since approval, oldest change first. */
export const AdminChangedBusiness = AdminBusiness.extend({
  changes: z.array(AdminBusinessChange),
});
export type AdminChangedBusiness = z.infer<typeof AdminChangedBusiness>;

/** Most businesses the "Changed since approval" group lists at once. */
export const ADMIN_CHANGED_MAX = 50;

export const AdminBusinessesResponse = z.object({
  items: z.array(AdminBusiness),
  page: z.number().int(),
  hasMore: z.boolean(),
  /** "Changed since approval": every approved business with unreviewed changes (at most ADMIN_CHANGED_MAX). */
  changed: z.array(AdminChangedBusiness),
  counts: z.object({
    pending: z.number().int(),
    verified: z.number().int(),
    rejected: z.number().int(),
    /** Approved businesses with unreviewed changes. */
    changed: z.number().int(),
  }),
});

/**
 * POST /admin/api/businesses/:id/changes/reviewed ("Looks fine"): marks the
 * business's changes up to `until` (the newest `changedAt` the admin saw)
 * reviewed, so a change saved meanwhile still shows.
 */
export const AdminChangesReviewedBody = z
  .object({ until: z.number().int().min(0) })
  .strict();
export type AdminChangesReviewedBody = z.infer<typeof AdminChangesReviewedBody>;

export type AdminBusinessesResponse = z.infer<typeof AdminBusinessesResponse>;

/** POST /admin/api/businesses/:id/reject. */
export const AdminRejectBody = z
  .object({ note: z.string().trim().min(3).max(VERIFICATION_NOTE_MAX) })
  .strict();

export type AdminRejectBody = z.infer<typeof AdminRejectBody>;

/** One waitlist sign-up on the admin page. */
export const AdminSignup = z.object({
  email: z.string(),
  isBusiness: z.boolean(),
  businessName: z.string().nullable(),
  businessType: z.string().nullable(),
  city: z.string().nullable(),
  whatsapp: z.string().nullable(),
  source: z.string().nullable(),
  createdAt: z.number().int(),
  updatedAt: z.number().int(),
});

export type AdminSignup = z.infer<typeof AdminSignup>;

export const AdminSignupsResponse = z.object({
  items: z.array(AdminSignup),
  page: z.number().int(),
  hasMore: z.boolean(),
  totals: z.object({
    all: z.number().int(),
    businesses: z.number().int(),
  }),
});

export type AdminSignupsResponse = z.infer<typeof AdminSignupsResponse>;
