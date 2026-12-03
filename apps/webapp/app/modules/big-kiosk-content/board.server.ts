/**
 * BIG Kiosk Board — the wallboard's data, loaded so it cannot fail as a whole
 *
 * The `/kiosk` wall is a screen nobody is sitting at: when it breaks, it stays
 * broken until a member of staff happens to walk past and reload it. It used
 * to load its five data sources with one `Promise.all`, so a single timed-out
 * query — on a board that re-fetches every thirty seconds, all day — replaced
 * the entire screen with the app's error page, permanently.
 *
 * So each SECTION is loaded on its own here: a failing query is retried once,
 * and if it still fails that section falls back to an empty placeholder and is
 * named in `failedSections`. The board keeps showing whatever it already had
 * for that section (`mergeKioskBoard`) and simply asks again sooner. Nothing
 * here throws.
 *
 * Shared by the route loader (first paint) and the polling endpoint (every
 * refresh after), so both always produce the same shape.
 *
 * @see {@link file://./../../routes/kiosk.tsx} — the wallboard
 * @see {@link file://./../../routes/api+/big-kiosk-board.ts} — the polling endpoint
 * @see {@link file://./shared.ts} — `KioskBoardData` / `mergeKioskBoard`
 */
import type { Organization } from "@prisma/client";
import {
  getRoomsWithSchedule,
  getWeekAheadDigest,
} from "~/modules/big-room-booking/service.server";
import { ShelfError } from "~/utils/error";
import { Logger } from "~/utils/logger";
import {
  getKioskClosedDays,
  getKioskConfig,
  getKioskPromos,
  splitKioskNews,
} from "./service.server";
import { DEFAULT_MEMBERSHIP_SIGNUP_URL } from "./shared";
import type { KioskBoardData, KioskBoardSection } from "./shared";

/** Pause before the one retry — long enough for a dropped connection to clear. */
const SECTION_RETRY_DELAY_MS = 300;

/**
 * Runs one section's query with a single retry. On a second failure it logs,
 * records the section as failed and returns the placeholder — it never throws.
 *
 * @param section - Which section this is (recorded in `failed` on failure)
 * @param load - The query
 * @param fallback - What the board shows if the section cannot be loaded
 * @param failed - Collects the sections that fell back
 */
async function loadSection<T>(
  section: KioskBoardSection,
  load: () => Promise<T>,
  fallback: T,
  failed: KioskBoardSection[]
): Promise<T> {
  try {
    return await load();
  } catch (_firstFailure) {
    await new Promise((resolve) => setTimeout(resolve, SECTION_RETRY_DELAY_MS));
    try {
      return await load();
    } catch (cause) {
      Logger.error(
        new ShelfError({
          cause,
          message: `The kiosk could not load its "${section}" section; showing the previous data instead.`,
          additionalData: { section },
          label: "Kiosk",
          // The wall recovers by itself on the next poll; one line in the logs
          // is the right volume for a blip that fixes itself.
          shouldBeCaptured: false,
        })
      );
      failed.push(section);
      return fallback;
    }
  }
}

/**
 * Loads the anonymized wallboard snapshot for an organization.
 *
 * Numbers and time windows only — the week-ahead digest carries booking and
 * member names, so it is reduced to counts HERE and never leaves the server.
 *
 * @param args.organizationId - The workspace the wall belongs to
 * @param args.organizationName - Shown in the masthead
 * @param args.timeZone - The display's IANA zone (cuts the digest's day boundaries)
 * @param args.buildId - The running server build, so the wall can notice a deploy
 * @returns The snapshot; sections that could not be loaded are listed in
 *   `failedSections` and hold empty placeholders. Never throws.
 */
export async function loadKioskBoard({
  organizationId,
  organizationName,
  timeZone,
  buildId,
}: {
  organizationId: Organization["id"];
  organizationName: string;
  timeZone: string;
  buildId: string;
}): Promise<KioskBoardData> {
  const failedSections: KioskBoardSection[] = [];

  const [rooms, counts, promos, config, closedDays] = await Promise.all([
    loadSection(
      "rooms",
      () => getRoomsWithSchedule({ organizationId, horizonDays: 7 }),
      [],
      failedSections
    ),
    loadSection(
      "digest",
      async () => {
        const digest = await getWeekAheadDigest({ organizationId, timeZone });
        // Counts only — the digest itself carries names and must not be sent.
        return {
          todayCounts: {
            departures: digest.days[0]?.departures.length ?? 0,
            returns: digest.days[0]?.returns.length ?? 0,
          },
          weekCounts: digest.days.map((day) => ({
            date: day.date,
            roomBookings: day.roomBookings.length,
          })),
        };
      },
      {
        todayCounts: { departures: 0, returns: 0 },
        weekCounts: [] as KioskBoardData["weekCounts"],
      },
      failedSections
    ),
    loadSection(
      "promos",
      async () => {
        const rows = await getKioskPromos({ organizationId });
        // Tight-mapped: only what the public display renders.
        return rows.map((promo) => ({
          id: promo.id,
          title: promo.title,
          eventDate: promo.eventDate,
          eventStartTime: promo.eventStartTime,
          eventEndTime: promo.eventEndTime,
          linkUrl: promo.linkUrl,
          imageUrl: promo.imageUrl,
        }));
      },
      [],
      failedSections
    ),
    loadSection(
      "config",
      () => getKioskConfig({ organizationId }),
      null,
      failedSections
    ),
    loadSection(
      "closedDays",
      () => getKioskClosedDays({ organizationId }),
      { enabled: false, weeklyClosedWeekdays: [], closedOverrides: [] },
      failedSections
    ),
  ]);

  return {
    organizationName,
    rooms,
    todayCounts: counts.todayCounts,
    weekCounts: counts.weekCounts,
    promos,
    // The membership card needs a QR target; without a URL it stays off.
    membership: config?.membershipSignupUrl
      ? {
          headline: config.membershipHeadline,
          blurb: config.membershipBlurb,
          signupUrl: config.membershipSignupUrl,
        }
      : null,
    // Admin-authored news lines for the top banner (empty = hidden).
    newsMessages: splitKioskNews(config?.newsMessages),
    closedDays,
    // Where the walk-up "must be a member to book" QR points — the BIG
    // membership FORM, matching the same link in MEMBERSHIP_REQUIRED_MESSAGE
    // (the /reserve portal gate). Kept distinct from the wall's admin-editable
    // "become a member" marketing card (`membership` above) so this conversion
    // funnel always lands on the real sign-up form.
    membershipSignupUrl: DEFAULT_MEMBERSHIP_SIGNUP_URL,
    failedSections,
    buildId,
  };
}
