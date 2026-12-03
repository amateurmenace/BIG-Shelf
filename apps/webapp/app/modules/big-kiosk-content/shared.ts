/**
 * BIG Kiosk Content — client-safe shared pieces
 *
 * Constants, schemas, and types used by BOTH the server service and
 * client-rendered components (the Settings → Kiosk CMS page, the wallboard).
 * Must stay free of server-only imports — `service.server.ts` imports from
 * here, never the other way around.
 *
 * @see {@link file://./service.server.ts}
 */
import { DateTime } from "luxon";
import { z } from "zod";
import type { ClientRoomSchedule } from "~/components/big/room-booking/schedule";

/** The wallboard shows at most this many promo cards. */
export const MAX_KIOSK_PROMOS = 3;

/**
 * Default target for the kiosk's "become a member" sign-up QR — the BIG
 * membership form. Used when a walk-up booker isn't an active member and the
 * admin hasn't set a custom sign-up URL in the Kiosk CMS. Kept in sync with the
 * URL in the reservation-gate message so both funnels point to one place.
 */
export const DEFAULT_MEMBERSHIP_SIGNUP_URL =
  "https://brooklineinteractive.app.neoncrm.com/forms/membership";

/** The kiosk rotates through at most this many news lines. */
export const MAX_KIOSK_NEWS = 5;

/** Max characters per news line (keeps the banner readable on the wall). */
const MAX_NEWS_LINE_LENGTH = 200;

/**
 * Normalizes a raw multiline news textarea into stored form: one message per
 * line, trimmed, blanks dropped, capped at {@link MAX_KIOSK_NEWS} lines each
 * ≤ {@link MAX_NEWS_LINE_LENGTH} chars. Returns null when nothing survives
 * (which hides the banner).
 */
export function normalizeKioskNews(
  raw: string | null | undefined
): string | null {
  if (!raw) return null;
  const lines = raw
    .split("\n")
    .map((line) => line.trim())
    .filter(Boolean)
    .slice(0, MAX_KIOSK_NEWS)
    .map((line) => line.slice(0, MAX_NEWS_LINE_LENGTH));
  return lines.length ? lines.join("\n") : null;
}

/** Splits stored news back into an array of message lines for rendering. */
export function splitKioskNews(stored: string | null | undefined): string[] {
  if (!stored) return [];
  return stored
    .split("\n")
    .map((line) => line.trim())
    .filter(Boolean);
}

/** Validates the news/announcements CMS form (one message per line). */
export const KioskNewsSchema = z.object({
  newsMessages: z
    .string()
    .max(2000, "That's a lot of news — keep it under 2000 characters")
    .optional()
    .transform((value) => normalizeKioskNews(value)),
});

/** Validates the membership-card CMS form. */
export const KioskMembershipSchema = z.object({
  membershipHeadline: z
    .string()
    .trim()
    .max(80, "Keep the headline under 80 characters")
    .optional()
    .transform((value) => (value ? value : null)),
  membershipBlurb: z
    .string()
    .trim()
    .max(280, "Keep the welcome message under 280 characters")
    .optional()
    .transform((value) => (value ? value : null)),
  membershipSignupUrl: z
    .union([
      z.literal(""),
      z
        .string()
        .trim()
        .url("Enter the full sign-up link, starting with https://"),
    ])
    .optional()
    .transform((value) => (value ? value : null)),
});

/** The kiosk month-calendar's closed-days feed. Dates are "YYYY-MM-DD" keys. */
export type KioskClosedDays = {
  /** False when the org hasn't enabled Working Hours (nothing to show). */
  enabled: boolean;
  /** JS weekday numbers (0=Sun…6=Sat) that are closed every week. */
  weeklyClosedWeekdays: number[];
  /** Date-specific closures within the horizon, with the admin's reason. */
  closedOverrides: { date: string; reason: string | null }[];
};

/**
 * True when the given calendar day is closed per the org's Working Hours —
 * either a weekly closed weekday or a date-specific closure override. Used by
 * the kiosk wallboard and the member dashboard so "is BIG closed that day?"
 * is answered the same way everywhere.
 *
 * @param closedDays - The feed from `getKioskClosedDays`
 * @param dateKey - The day as a "YYYY-MM-DD" key
 * @param jsWeekday - The day's JS weekday number (0=Sun…6=Sat; Luxon callers
 *   pass `day.weekday % 7`)
 */
export function isDateClosed(
  closedDays: KioskClosedDays,
  dateKey: string,
  jsWeekday: number
): boolean {
  if (!closedDays.enabled) return false;
  return (
    closedDays.weeklyClosedWeekdays.includes(jsWeekday) ||
    closedDays.closedOverrides.some((override) => override.date === dateKey)
  );
}

/** "HH:mm" 24-hour wall-clock time — the `<input type="time">` wire format. */
export const PROMO_TIME_PATTERN = /^([01]\d|2[0-3]):[0-5]\d$/;

/** Splits a stored "HH:mm" promo time into numbers; null when unset/invalid. */
function parsePromoTime(
  value: string | null | undefined
): { hour: number; minute: number } | null {
  if (!value || !PROMO_TIME_PATTERN.test(value)) return null;
  const [hour, minute] = value.split(":").map(Number);
  return { hour, minute };
}

/** "7" / "7:30" on a 12-hour clock, without the AM/PM suffix. */
function formatClockTime({ hour, minute }: { hour: number; minute: number }) {
  const twelveHour = hour % 12 === 0 ? 12 : hour % 12;
  return minute === 0
    ? String(twelveHour)
    : `${twelveHour}:${String(minute).padStart(2, "0")}`;
}

/**
 * Formats a promo's hours for a card: "7 – 9 PM", "10 AM – 1 PM", or just
 * "7 PM" when only a start is set. AM/PM is written once when both ends share
 * it, the way a poster would.
 *
 * @param start - Stored "HH:mm" start, or null
 * @param end - Stored "HH:mm" end, or null (ignored without a start)
 * @returns The label, or null when the promo has no start time
 */
export function formatPromoTimeRange(
  start: string | null | undefined,
  end: string | null | undefined
): string | null {
  const from = parsePromoTime(start);
  if (!from) return null;
  const meridiem = (time: { hour: number }) => (time.hour < 12 ? "AM" : "PM");

  const to = parsePromoTime(end);
  if (!to) return `${formatClockTime(from)} ${meridiem(from)}`;

  return meridiem(from) === meridiem(to)
    ? `${formatClockTime(from)} – ${formatClockTime(to)} ${meridiem(to)}`
    : `${formatClockTime(from)} ${meridiem(from)} – ${formatClockTime(
        to
      )} ${meridiem(to)}`;
}

/**
 * The "when" line of a promo card: the calendar date and, when set, the hours
 * — "Thursday, December 3 · 7 – 9 PM". An event happening on the viewer's own
 * day reads "Today · 7 – 9 PM" when `todayKey` is supplied.
 *
 * `eventDate` is stored as UTC midnight of the picked calendar date, so it is
 * always formatted in UTC — never the viewer's zone, where it would slip a day
 * west of Greenwich.
 *
 * @param args.todayKey - The viewer's current day as "yyyy-MM-dd". Leave it
 *   out where the server renders the card too (it does not know the viewer's
 *   day, and a server/client disagreement would break hydration).
 * @returns The label, or null when the promo has neither a date nor a time
 */
export function formatPromoWhen({
  eventDate,
  eventStartTime,
  eventEndTime,
  todayKey,
}: {
  eventDate: string | Date | null;
  eventStartTime?: string | null;
  eventEndTime?: string | null;
  todayKey?: string;
}): string | null {
  const parts: string[] = [];

  if (eventDate) {
    const day = (
      typeof eventDate === "string"
        ? DateTime.fromISO(eventDate, { zone: "utc" })
        : DateTime.fromJSDate(eventDate, { zone: "utc" })
    ).setLocale("en-US");
    if (day.isValid) {
      parts.push(
        todayKey && day.toFormat("yyyy-MM-dd") === todayKey
          ? "Today"
          : day.toFormat("EEEE, MMMM d")
      );
    }
  }

  const hours = formatPromoTimeRange(eventStartTime, eventEndTime);
  if (hours) parts.push(hours);

  return parts.length ? parts.join(" · ") : null;
}

/**
 * The independently-loaded parts of the wallboard. Each is fetched on its own
 * so one failing query costs the wall one section, not the whole screen.
 */
export type KioskBoardSection =
  | "rooms"
  | "digest"
  | "promos"
  | "config"
  | "closedDays";

/** Which board fields each section owns (drives {@link mergeKioskBoard}). */
const BOARD_SECTION_FIELDS = {
  rooms: ["rooms"],
  digest: ["todayCounts", "weekCounts"],
  promos: ["promos"],
  config: ["membership", "newsMessages"],
  closedDays: ["closedDays"],
} as const satisfies Record<KioskBoardSection, readonly string[]>;

/**
 * A town government body whose regular meetings BIG broadcasts. These fill the
 * wall's promo slots when staff have not entered enough events of their own.
 */
export type GovernmentBody = "select-board" | "school-committee";

/** An upcoming government meeting, normalized from the town's public feed. */
export type GovernmentMeeting = {
  /** The feed's own event id (stable; also the card's key). */
  id: string;
  body: GovernmentBody;
  /** e.g. "Select Board Regular Meeting". */
  title: string;
  /** The meeting's calendar day in Brookline, "yyyy-MM-dd". */
  date: string;
  /** Wall-clock start in Brookline, "HH:mm". */
  startTime: string;
  /** The meeting's public page (agenda, files, video). */
  url: string;
};

/** The backdrop each body's auto-filled card uses (static, shipped with the app). */
const GOVERNMENT_BODY_IMAGES: Record<GovernmentBody, string> = {
  "select-board": "/static/images/big/kiosk/select-board.jpg",
  "school-committee": "/static/images/big/kiosk/school-committee.jpg",
};

/** A promo card as the wallboard receives it (tight-mapped, public-safe). */
export type KioskBoardPromo = {
  /**
   * `event` — a class, fundraiser or other event staff entered in the Kiosk
   * CMS (the QR is a sign-up link). `meeting` — a government meeting filled in
   * automatically because a slot was free (the QR opens its agenda page).
   */
  kind: "event" | "meeting";
  id: string;
  title: string;
  eventDate: string | Date | null;
  eventStartTime: string | null;
  eventEndTime: string | null;
  linkUrl: string;
  imageUrl: string;
};

/**
 * True when a staff-entered promo's day is over, so it should come off the
 * wall. A promo with no date never ends — it stays until staff remove it.
 *
 * @param eventDate - The promo's stored date (UTC midnight of its calendar day)
 * @param todayKey - The viewer's current day, "yyyy-MM-dd"
 */
export function isPromoEnded(
  eventDate: string | Date | null,
  todayKey: string
): boolean {
  if (!eventDate) return false;
  const day =
    typeof eventDate === "string"
      ? DateTime.fromISO(eventDate, { zone: "utc" })
      : DateTime.fromJSDate(eventDate, { zone: "utc" });
  // "yyyy-MM-dd" keys compare correctly as strings.
  return day.isValid && day.toFormat("yyyy-MM-dd") < todayKey;
}

/**
 * THE RULE for what the wall's promo strip shows: staff-entered events first,
 * and any slot they leave free is filled with the next government meetings BIG
 * covers (Select Board / School Committee), soonest first.
 *
 * "Free" includes a slot whose event is over: a promo dated before today drops
 * off by itself, so the strip never advertises last month's class — the next
 * meeting takes its place until staff add something new.
 *
 * @param args.promos - The org's staff-entered promos, already display-ordered
 * @param args.meetings - Upcoming meetings, soonest first (may be empty — the
 *   strip then simply shows fewer cards)
 * @param args.todayKey - The viewer's current day, "yyyy-MM-dd"
 * @returns At most {@link MAX_KIOSK_PROMOS} cards, events before meetings
 */
export function fillPromoSlots({
  promos,
  meetings,
  todayKey,
}: {
  promos: Omit<KioskBoardPromo, "kind">[];
  meetings: GovernmentMeeting[];
  todayKey: string;
}): KioskBoardPromo[] {
  const events: KioskBoardPromo[] = promos
    .filter((promo) => !isPromoEnded(promo.eventDate, todayKey))
    .slice(0, MAX_KIOSK_PROMOS)
    .map((promo) => ({ ...promo, kind: "event" }));

  const fillers: KioskBoardPromo[] = meetings
    .slice(0, MAX_KIOSK_PROMOS - events.length)
    .map((meeting) => ({
      kind: "meeting",
      // Namespaced so a feed id can never collide with a promo's cuid.
      id: `meeting-${meeting.id}`,
      title: meeting.title,
      // Same convention as a staff-entered promo: UTC midnight of the day.
      eventDate: `${meeting.date}T00:00:00.000Z`,
      eventStartTime: meeting.startTime,
      eventEndTime: null,
      linkUrl: meeting.url,
      imageUrl: GOVERNMENT_BODY_IMAGES[meeting.body],
    }));

  return [...events, ...fillers];
}

/**
 * Everything the wallboard renders. Anonymized by construction: counts and
 * time windows only — no booking or member names.
 *
 * Dates are `string | Date` because the board gets this two ways: through the
 * route loader on first paint (real Dates) and as JSON from the polling
 * endpoint afterwards (ISO strings).
 */
export type KioskBoardData = {
  organizationName: string;
  rooms: ClientRoomSchedule[];
  todayCounts: { departures: number; returns: number };
  weekCounts: { date: string | Date; roomBookings: number }[];
  promos: KioskBoardPromo[];
  /** The "become a member" card; null while no sign-up URL is set. */
  membership: {
    headline: string | null;
    blurb: string | null;
    signupUrl: string;
  } | null;
  newsMessages: string[];
  closedDays: KioskClosedDays;
  /** Where the walk-up "become a member" QR points. */
  membershipSignupUrl: string;
  /**
   * Sections whose query failed for this snapshot and so carry an empty
   * placeholder rather than real data. Empty on a healthy load.
   */
  failedSections: KioskBoardSection[];
  /** The server build that produced this snapshot (see the board's updater). */
  buildId: string;
};

/**
 * Folds a freshly polled snapshot into the one on screen WITHOUT ever
 * replacing good data with a placeholder: any section the new snapshot failed
 * to load keeps what the wall was already showing.
 *
 * This is what keeps a database hiccup invisible on the wall — the promo strip
 * does not blink out for thirty seconds because one query timed out.
 *
 * @param previous - The snapshot currently on screen
 * @param next - The snapshot that just arrived
 * @returns The snapshot to show; its `failedSections` lists only the sections
 *   that have STILL never loaded
 */
export function mergeKioskBoard(
  previous: KioskBoardData,
  next: KioskBoardData
): KioskBoardData {
  if (next.failedSections.length === 0) return next;

  const merged: KioskBoardData = { ...next };
  for (const section of next.failedSections) {
    for (const field of BOARD_SECTION_FIELDS[section]) {
      // why: both objects are KioskBoardData, so copying the same key across
      // is sound; TS cannot correlate a union of keys with its value type.
      (merged as Record<string, unknown>)[field] = previous[field];
    }
  }
  merged.failedSections = next.failedSections.filter((section) =>
    previous.failedSections.includes(section)
  );
  return merged;
}
