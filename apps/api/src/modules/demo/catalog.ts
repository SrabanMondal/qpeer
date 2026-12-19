import type { BusinessCategory, WeeklyHours } from "@qpeer/shared";

/**
 * The demo city (DEM-01): 14 made-up businesses across Jammu (≈32.73 N,
 * 74.86 E) in real neighbourhoods, every category, with queues, pins and
 * hours. Names are invented (no real shop or brand). Ids are fixed and
 * UUID-shaped with the `de30000x-` prefixes, which is how reset finds exactly
 * these rows (never anything a real user made).
 */

export const DEMO_BUSINESS_PREFIX = "de300000-";
export const DEMO_QUEUE_PREFIX = "de300001-";
export const DEMO_PAYMENT_PREFIX = "de300002-";
/** `payments.user_id` of every seeded payment (no user row, no real person). */
export const DEMO_CUSTOMER_ID = "demo-seed-customer";

const pad = (n: number, w: number) => String(n).padStart(w, "0");

export const demoBusinessId = (i: number) =>
  `${DEMO_BUSINESS_PREFIX}0000-4000-8000-${pad(i, 12)}`;
export const demoQueueId = (i: number, j: number) =>
  `${DEMO_QUEUE_PREFIX}0000-4000-8000-${pad(i * 10 + j, 12)}`;
/** Payment ids of business `i`: this + a 12-digit counter. */
export const demoPaymentPrefix = (i: number) =>
  `${DEMO_PAYMENT_PREFIX}${pad(i, 4)}-4000-8000-`;

export interface DemoQueueSpec {
  name: string;
  /** Average joins per open hour at the start of the history. */
  baseJoinsPerHour: number;
  serviceMin: number;
  /** Priority lane on (1 priority per 2 regulars, ₹100). */
  priority: boolean;
}

export interface DemoBusinessSpec {
  name: string;
  category: BusinessCategory;
  area: string;
  lat: number;
  lng: number;
  hours: WeeklyHours;
  queues: DemoQueueSpec[];
}

type Range = { from: string; to: string };
const week = (
  weekday: Range[],
  sat: Range[] = weekday,
  sun: Range[] = [],
): WeeklyHours => ({
  mon: weekday,
  tue: weekday,
  wed: weekday,
  thu: weekday,
  fri: weekday,
  sat,
  sun,
});
const r = (from: string, to: string): Range => ({ from, to });
const q = (
  name: string,
  baseJoinsPerHour: number,
  serviceMin: number,
  priority = false,
): DemoQueueSpec => ({ name, baseJoinsPerHour, serviceMin, priority });

/**
 * Crowd counter demo (2026-12-09): 4 made-up places a few hundred metres
 * apart around Residency Road, Jammu, so all 4 fit on one phone map screen.
 * Each matches one dashboard tile (tools/crowd-counter/tiles.json) and gets
 * one crowd counter. Crowd chain (2026-12-10): the level comes from the
 * wait, so each place has real-world settings: its queue's minutes per
 * person (`serviceMin`, the queue's `serviceMinutesHint`, a whole number),
 * people per customer (`groupSize`) and service points. They were tuned,
 * staying believable, on the smoothed counts the dashboard's detector
 * produces through each looping clip (2026-12-10, median of 3 every 2 s),
 * so every tile crosses a level boundary in each loop:
 * - OPD hall 8–13 people: 24–36 min, Busy ↔ Packed (Packed from 11);
 * - corner store 2–3: 8–12 min, Quiet ↔ Busy (1 min a customer would stay
 *   Quiet all loop; 4 min is the smallest whole minute that crosses);
 * - passport line 20–29: 25.5–37.5 min, Busy ↔ Packed (Packed from 25);
 * - bus stand 7–10: 8–10 min, Quiet ↔ Busy (Busy from 9).
 * Business ids are `demoBusinessId(CROWD_DEMO_BASE + n)`, so the demo
 * reset deletes them with the rest.
 */
export const CROWD_DEMO_BASE = 100;

export interface CrowdDemoSpec {
  name: string;
  category: BusinessCategory;
  area: string;
  lat: number;
  lng: number;
  queue: string;
  /** The queue's `serviceMinutesHint`: minutes per customer. */
  serviceMin: number;
  /** The counter's people per customer (1–3). */
  groupSize: number;
  /** The counter's service points (counters serving the room). */
  servicePoints: number;
  /**
   * Demo history (2026-12-18): average joins per open hour, and the share
   * of customers present who wait in QPeer. Chosen so the history's busy
   * hours reach about the counts the dashboard's clip shows (see above).
   */
  baseJoinsPerHour: number;
  qpeerShare: number;
}

export const CROWD_DEMO_CATALOG: readonly CrowdDemoSpec[] = [
  {
    name: "Demo · City Hospital OPD Hall",
    category: "clinic",
    area: "Residency Road",
    lat: 32.7341,
    lng: 74.8604,
    queue: "OPD",
    // 4 min a patient, about one companion for every two patients.
    serviceMin: 4,
    groupSize: 1.5,
    servicePoints: 1,
    baseJoinsPerHour: 6,
    qpeerShare: 0.6,
  },
  {
    name: "Demo · Corner Store Counter",
    category: "other",
    area: "Residency Road",
    lat: 32.7333,
    lng: 74.8641,
    queue: "Billing",
    // Items picked, weighed and billed at one counter.
    serviceMin: 4,
    groupSize: 1,
    servicePoints: 1,
    baseJoinsPerHour: 5,
    qpeerShare: 0.6,
  },
  {
    name: "Demo · Passport Office Line",
    category: "government",
    area: "Residency Road",
    lat: 32.7309,
    lng: 74.8597,
    queue: "Token counter",
    // 3 min a check at 2 windows; some applicants bring someone along.
    serviceMin: 3,
    groupSize: 1.2,
    servicePoints: 2,
    baseJoinsPerHour: 14,
    qpeerShare: 0.3,
  },
  {
    name: "Demo · Bus Stand Waiting Hall",
    category: "other",
    area: "Residency Road",
    lat: 32.7304,
    lng: 74.8636,
    queue: "Enquiry",
    // A 2 min question at one enquiry window; travellers come in twos.
    serviceMin: 2,
    groupSize: 2,
    servicePoints: 1,
    baseJoinsPerHour: 12,
    qpeerShare: 0.6,
  },
];

/**
 * Bluetooth gate demo (stage 1, 2026-12-14): one service room with a
 * receiver at its door (the laptop). Business id
 * `demoBusinessId(BLE_DEMO_INDEX)`, so the demo reset deletes it too.
 * About 3 min a person, so the early call (20%) comes 36 s after arrival.
 * Stage demo (2026-12-19): the room is at MIET, Kot Bhalwal, for the
 * presentation there: OpenStreetMap node 9792271703 (a point, not a
 * verified campus outline), so the join radius is 1000 m. The seed can pin
 * it elsewhere for a rehearsal (`DemoBleSeedBody.place`).
 */
export const BLE_DEMO_INDEX = 201;
export const BLE_DEMO = {
  name: "Demo · Eye Clinic Room 1",
  category: "clinic" as BusinessCategory,
  area: "MIET, Kot Bhalwal",
  lat: 32.812439,
  lng: 74.8190809,
  joinRadiusM: 1000,
  queue: "Eye OPD",
  serviceMin: 3,
  receiverLabel: "Room 1 door (laptop)",
  /**
   * Made-up people for the demo tickets #1–#4 (staff-added, no phone); a
   * seed adds the first `people` of them.
   */
  people: ["Asha Verma", "Ravi Kumar", "Meera Gupta", "Imran Sheikh"],
  /** Beacon id → ticket number bound by a plain seed. */
  beacons: [
    { beaconId: "QPDEMO01", number: 1 },
    { beaconId: "QPDEMO02", number: 2 },
  ],
} as const;

/** Every day 06:00–23:00, so the demo queues count as open whenever it runs. */
export const CROWD_DEMO_HOURS: WeeklyHours = week(
  [r("06:00", "23:00")],
  [r("06:00", "23:00")],
  [r("06:00", "23:00")],
);

export const DEMO_CATALOG: readonly DemoBusinessSpec[] = [
  {
    name: "Shifa Family Clinic",
    category: "clinic",
    area: "Gandhi Nagar",
    lat: 32.7105,
    lng: 74.8602,
    hours: week(
      [r("09:00", "13:00"), r("17:00", "20:30")],
      [r("09:00", "13:00")],
    ),
    queues: [q("OPD", 6, 6, true), q("Pharmacy", 4, 3)],
  },
  {
    name: "Trikuta Pathology Lab",
    category: "lab",
    area: "Trikuta Nagar",
    lat: 32.6962,
    lng: 74.8685,
    hours: week(
      [r("07:00", "19:00")],
      [r("07:00", "19:00")],
      [r("07:00", "12:00")],
    ),
    queues: [q("Sample collection", 8, 4, true), q("Report counter", 3, 3)],
  },
  {
    name: "Bakshi Nagar Mobile Point",
    category: "service_centre",
    area: "Bakshi Nagar",
    lat: 32.7372,
    lng: 74.8745,
    hours: week([r("10:00", "20:00")]),
    queues: [q("Repairs", 3, 12)],
  },
  {
    name: "Glow Unisex Salon",
    category: "salon",
    area: "Rehari",
    lat: 32.7402,
    lng: 74.8555,
    hours: week(
      [r("10:00", "21:00")],
      [r("10:00", "21:00")],
      [r("10:00", "21:00")],
    ),
    queues: [q("Walk-ins", 2.5, 20, true)],
  },
  {
    name: "Talab Tillo Health Centre",
    category: "clinic",
    area: "Talab Tillo",
    lat: 32.7468,
    lng: 74.8462,
    hours: week([r("08:00", "14:00")]),
    queues: [q("General OPD", 8, 5, true), q("Dental", 2, 15)],
  },
  {
    name: "Janipur Diagnostics",
    category: "lab",
    area: "Janipur",
    lat: 32.7515,
    lng: 74.8378,
    hours: week([r("08:00", "18:00")]),
    queues: [q("Blood tests", 6, 4)],
  },
  {
    name: "Channi Bill Payment Centre",
    category: "other",
    area: "Channi Himmat",
    lat: 32.687,
    lng: 74.88,
    hours: week([r("09:30", "17:30")]),
    queues: [q("Counter", 7, 4)],
  },
  {
    name: "Raghunath Bazar Barbers",
    category: "salon",
    area: "Raghunath Bazar, Old City",
    lat: 32.7299,
    lng: 74.8647,
    hours: week(
      [r("08:00", "22:00")],
      [r("08:00", "22:00")],
      [r("08:00", "22:00")],
    ),
    queues: [q("Haircut", 3, 15)],
  },
  {
    name: "Residency Road Eye Care",
    category: "clinic",
    area: "Residency Road",
    lat: 32.7323,
    lng: 74.862,
    hours: week([r("10:00", "14:00"), r("17:00", "20:00")]),
    queues: [q("Eye OPD", 4, 8, true)],
  },
  {
    name: "Shastri Nagar Bike Service",
    category: "service_centre",
    area: "Shastri Nagar",
    lat: 32.7056,
    lng: 74.8781,
    hours: week([r("09:00", "19:00")]),
    queues: [q("Service desk", 3, 15)],
  },
  {
    name: "Nanak Nagar Dental Studio",
    category: "clinic",
    area: "Nanak Nagar",
    lat: 32.7003,
    lng: 74.8655,
    hours: week([r("10:00", "13:00"), r("16:00", "20:00")]),
    queues: [q("Dental chair", 2, 20)],
  },
  {
    name: "Sainik Colony Gas Refill Point",
    category: "other",
    area: "Sainik Colony",
    lat: 32.6755,
    lng: 74.9035,
    hours: week([r("09:00", "17:00")]),
    queues: [q("Refill booking", 6, 3)],
  },
  // 2026-12-01: the Bank and Government office categories.
  {
    name: "Tawi Valley Co-operative Bank",
    category: "bank",
    area: "Gandhi Nagar",
    lat: 32.7128,
    lng: 74.8548,
    hours: week([r("10:00", "16:00")], [r("10:00", "13:00")]),
    queues: [q("Cash counter", 7, 4), q("Loans & accounts", 2, 12)],
  },
  {
    name: "Rail Head Complex Revenue Office",
    category: "government",
    area: "Rail Head Complex",
    lat: 32.7085,
    lng: 74.8712,
    hours: week([r("10:00", "17:00")], []),
    queues: [q("Token counter", 8, 5), q("Certificates", 3, 10)],
  },
];
