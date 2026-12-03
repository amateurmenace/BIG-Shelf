/**
 * BIG Government Meetings — the next Select Board / School Committee meetings
 *
 * BIG (Brookline Interactive Group) broadcasts the Town of Brookline's Select
 * Board and School Committee meetings. When staff have not entered enough
 * events of their own in the Kiosk CMS, the wall's free promo slots show the
 * next of those meetings instead (`fillPromoSlots`) — so the strip is never
 * empty and never stale.
 *
 * Source: the town's public CivicClerk feed — the same system behind the
 * agendas portal the town links to for both bodies. Only REGULAR meetings are
 * taken: those are the ones BIG covers. Each category also carries work
 * sessions, licensing hearings and subcommittee meetings, which it does not.
 *
 * Like the Neon allowlist, this feed is a CACHE, NEVER AN ORACLE: the wall
 * must not depend on a third-party server being up. A fetch is given a few
 * seconds, results are kept in memory, and when the feed is down the last good
 * list keeps being served (its past meetings fall away by themselves). With no
 * list at all the answer is simply `[]` — fewer cards, never an error.
 *
 * @see {@link file://./shared.ts} — `fillPromoSlots`, `GovernmentMeeting`
 * @see {@link file://./board.server.ts} — the wallboard loader that calls this
 */
import { DateTime } from "luxon";
import { z } from "zod";
import { ShelfError } from "~/utils/error";
import { Logger } from "~/utils/logger";
import type { GovernmentBody, GovernmentMeeting } from "./shared";

/** The town's CivicClerk tenant (public, unauthenticated API + portal). */
const CIVICCLERK_API = "https://brooklinema.api.civicclerk.com/v1/Events";
const CIVICCLERK_PORTAL = "https://brooklinema.portal.civicclerk.com";

/** CivicClerk category id → the body it is. */
const BODY_BY_CATEGORY: Record<number, GovernmentBody> = {
  26: "select-board",
  87: "school-committee",
};

/**
 * The feed's times are Brookline wall-clock times. (It writes them with a "Z"
 * suffix, but they are NOT UTC — a 6 PM meeting is "18:00:00Z".) So "now" is
 * always taken in this zone when deciding what is still upcoming.
 */
const TOWN_TIME_ZONE = "America/New_York";

/** How long a fetched list is reused before asking the feed again. */
const CACHE_TTL_MS = 30 * 60_000;

/** After a failed fetch, wait this long before trying the feed again. */
const FAILURE_BACKOFF_MS = 5 * 60_000;

/** A feed that has not answered by now is treated as down. */
const FETCH_TIMEOUT_MS = 6_000;

/** How many meetings to keep on hand — plenty to refill three slots for weeks. */
const MEETINGS_TO_KEEP = 8;

/** A meeting stays "upcoming" this long after it starts (it is on air). */
const ON_AIR_MINUTES = 180;

/** The only fields of a feed event this module relies on. */
const FeedSchema = z.object({
  value: z.array(
    z.object({
      id: z.number(),
      eventName: z.string(),
      startDateTime: z.string(),
      categoryId: z.number(),
    })
  ),
});

/** In-memory cache of the last good list (per server process). */
let cache: { meetings: GovernmentMeeting[]; fetchedAt: number } | null = null;
/** When the feed last failed — holds off the next attempt. */
let lastFailureAt = 0;
/** The fetch in flight, shared so concurrent requests ask the feed only once. */
let inFlight: Promise<GovernmentMeeting[]> | null = null;

/**
 * Turns the feed's events into meetings, dropping anything that is not a
 * regular meeting of a body BIG covers, is cancelled, or cannot be read.
 */
function parseFeed(body: unknown): GovernmentMeeting[] {
  const feed = FeedSchema.parse(body);
  const meetings: GovernmentMeeting[] = [];

  for (const event of feed.value) {
    const govBody = BODY_BY_CATEGORY[event.categoryId];
    // "2026-12-16T18:00:00Z" → the date and time exactly as written (see
    // TOWN_TIME_ZONE: these are wall-clock values, so no conversion).
    const when = /^(\d{4}-\d{2}-\d{2})T(\d{2}:\d{2})/.exec(event.startDateTime);
    if (!govBody || !when) continue;
    if (!/regular meeting/i.test(event.eventName)) continue;
    // The town marks a called-off meeting in its name rather than deleting it.
    if (/cancel|postpone/i.test(event.eventName)) continue;

    meetings.push({
      id: String(event.id),
      body: govBody,
      title: event.eventName.trim(),
      date: when[1],
      startTime: when[2],
      url: `${CIVICCLERK_PORTAL}/event/${event.id}/overview`,
    });
  }

  return meetings.sort((a, b) =>
    `${a.date}T${a.startTime}`.localeCompare(`${b.date}T${b.startTime}`)
  );
}

/** Asks the feed for the regular meetings from today (town time) onwards. */
async function fetchMeetings(): Promise<GovernmentMeeting[]> {
  const today = DateTime.now().setZone(TOWN_TIME_ZONE).toFormat("yyyy-MM-dd");
  const url = new URL(CIVICCLERK_API);
  url.searchParams.set(
    "$filter",
    `startDateTime ge ${today}T00:00:00Z and categoryId in (${Object.keys(
      BODY_BY_CATEGORY
    ).join(",")}) and contains(eventName,'Regular Meeting')`
  );
  url.searchParams.set("$orderby", "startDateTime asc");
  url.searchParams.set("$top", String(MEETINGS_TO_KEEP));

  const response = await fetch(url, {
    headers: { Accept: "application/json" },
    signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
  });
  if (!response.ok) {
    throw new Error(`The meetings feed answered ${response.status}`);
  }
  return parseFeed(await response.json());
}

/** Drops meetings that are over, judged on the town's clock. */
function stillUpcoming(
  meetings: GovernmentMeeting[],
  now: DateTime
): GovernmentMeeting[] {
  const cutoff = now
    .setZone(TOWN_TIME_ZONE)
    .minus({ minutes: ON_AIR_MINUTES })
    .toFormat("yyyy-MM-dd'T'HH:mm");
  return meetings.filter(
    (meeting) => `${meeting.date}T${meeting.startTime}` >= cutoff
  );
}

/**
 * Returns the next regular Select Board / School Committee meetings, soonest
 * first. NEVER throws: if the town's feed is unreachable the last good list is
 * served, and with no list at all the result is empty.
 *
 * @param args.now - The current time (injectable for tests)
 * @returns Upcoming meetings (a meeting counts as upcoming until ~3 hours
 *   after it starts, so the card stays up while BIG is broadcasting it)
 */
export async function getUpcomingGovernmentMeetings({
  now = DateTime.now(),
}: { now?: DateTime } = {}): Promise<GovernmentMeeting[]> {
  const nowMs = now.toMillis();
  const isFresh = cache !== null && nowMs - cache.fetchedAt < CACHE_TTL_MS;
  const isBackingOff = nowMs - lastFailureAt < FAILURE_BACKOFF_MS;

  if (!isFresh && !isBackingOff) {
    inFlight ??= fetchMeetings().finally(() => {
      inFlight = null;
    });
    try {
      cache = { meetings: await inFlight, fetchedAt: nowMs };
    } catch (cause) {
      lastFailureAt = nowMs;
      Logger.error(
        new ShelfError({
          cause,
          message:
            "Could not refresh the government meetings feed; the wall keeps showing the last list it had",
          label: "Kiosk",
          // A third party being down is not our bug, and the wall copes.
          shouldBeCaptured: false,
        })
      );
    }
  }

  return stillUpcoming(cache?.meetings ?? [], now);
}

/** Test seam: forgets the cached list and any failure back-off. */
export function resetGovernmentMeetingsCache(): void {
  cache = null;
  lastFailureAt = 0;
  inFlight = null;
}
