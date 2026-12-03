import { DateTime } from "luxon";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { Logger } from "~/utils/logger";
import {
  getUpcomingGovernmentMeetings,
  resetGovernmentMeetingsCache,
} from "./government-meetings.server";

// why: a feed outage is logged, not thrown — capture the log, don't print it.
vi.mock("~/utils/logger", () => ({ Logger: { error: vi.fn() } }));

// why: the town's feed is a third-party server; these tests script what it
// answers (and when it does not answer at all).
const fetchMock = vi.fn<typeof fetch>();

/** One event as the town's CivicClerk feed returns it (fields we read). */
function feedEvent(overrides: {
  id: number;
  eventName: string;
  startDateTime: string;
  categoryId: number;
}) {
  return { isPublished: "Published", ...overrides };
}

/** The feed as it stood on 3 December 2026, plus rows that must be ignored. */
const FEED = {
  value: [
    feedEvent({
      id: 16263,
      eventName: "Select Board Meeting - Work Session",
      startDateTime: "2026-12-15T09:30:00Z",
      categoryId: 26,
    }),
    feedEvent({
      id: 16522,
      eventName: "School Committee Regular Meeting",
      startDateTime: "2026-12-16T18:00:00Z",
      categoryId: 87,
    }),
    feedEvent({
      id: 16722,
      eventName: "Select Board Regular Meeting",
      startDateTime: "2026-12-22T17:30:00Z",
      categoryId: 26,
    }),
    feedEvent({
      id: 16999,
      eventName: "CANCELLED - Select Board Regular Meeting",
      startDateTime: "2026-12-29T17:30:00Z",
      categoryId: 26,
    }),
    feedEvent({
      id: 17001,
      eventName: "Advisory Committee Regular Meeting",
      startDateTime: "2026-12-10T19:00:00Z",
      categoryId: 28,
    }),
  ],
};

const feedAnswers = () => Promise.resolve(Response.json(FEED));

/** A moment on the town's clock (Brookline is on US Eastern time). */
const townTime = (iso: string) =>
  DateTime.fromISO(iso, { zone: "America/New_York" });

beforeEach(() => {
  vi.stubGlobal("fetch", fetchMock);
  resetGovernmentMeetingsCache();
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.clearAllMocks();
  fetchMock.mockReset();
});

describe("getUpcomingGovernmentMeetings", () => {
  it("returns the next regular Select Board and School Committee meetings", async () => {
    fetchMock.mockImplementation(feedAnswers);

    const meetings = await getUpcomingGovernmentMeetings({
      now: townTime("2026-12-03T13:00"),
    });

    // Work sessions, other committees and cancelled meetings are not ours.
    expect(meetings).toEqual([
      {
        id: "16522",
        body: "school-committee",
        title: "School Committee Regular Meeting",
        date: "2026-12-16",
        startTime: "18:00",
        url: "https://brooklinema.portal.civicclerk.com/event/16522/overview",
      },
      {
        id: "16722",
        body: "select-board",
        title: "Select Board Regular Meeting",
        date: "2026-12-22",
        startTime: "17:30",
        url: "https://brooklinema.portal.civicclerk.com/event/16722/overview",
      },
    ]);
  });

  it("reads the feed's times as Brookline wall-clock, not UTC", async () => {
    fetchMock.mockImplementation(feedAnswers);

    // 7 PM in Brookline on the night: an hour into a 6 PM meeting. Read as
    // UTC, "18:00Z" would be 1 PM and the meeting would look long over.
    const meetings = await getUpcomingGovernmentMeetings({
      now: townTime("2026-12-16T19:00"),
    });

    expect(meetings[0]?.title).toBe("School Committee Regular Meeting");
  });

  it("drops a meeting once it is well over", async () => {
    fetchMock.mockImplementation(feedAnswers);

    const meetings = await getUpcomingGovernmentMeetings({
      now: townTime("2026-12-16T22:00"),
    });

    expect(meetings.map((meeting) => meeting.id)).toEqual(["16722"]);
  });

  it("asks the feed once and reuses the answer", async () => {
    fetchMock.mockImplementation(feedAnswers);
    const now = townTime("2026-12-03T13:00");

    await getUpcomingGovernmentMeetings({ now });
    await getUpcomingGovernmentMeetings({ now: now.plus({ minutes: 10 }) });

    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("keeps serving the last good list while the feed is down", async () => {
    fetchMock.mockImplementation(feedAnswers);
    const now = townTime("2026-12-03T13:00");
    await getUpcomingGovernmentMeetings({ now });

    // An hour later the cache is due a refresh, and the town's server is down.
    fetchMock.mockRejectedValue(new TypeError("fetch failed"));
    const meetings = await getUpcomingGovernmentMeetings({
      now: now.plus({ hours: 1 }),
    });

    expect(meetings.map((meeting) => meeting.id)).toEqual(["16522", "16722"]);
    expect(Logger.error).toHaveBeenCalledTimes(1);
  });

  it("returns nothing — and does not throw — when the feed has never answered", async () => {
    fetchMock.mockResolvedValue(new Response("Bad gateway", { status: 502 }));

    await expect(
      getUpcomingGovernmentMeetings({ now: townTime("2026-12-03T13:00") })
    ).resolves.toEqual([]);
  });

  it("does not hammer a feed that is down", async () => {
    fetchMock.mockRejectedValue(new TypeError("fetch failed"));
    const now = townTime("2026-12-03T13:00");

    await getUpcomingGovernmentMeetings({ now });
    await getUpcomingGovernmentMeetings({ now: now.plus({ seconds: 30 }) });
    await getUpcomingGovernmentMeetings({ now: now.plus({ seconds: 60 }) });

    // The wall polls every 30 seconds; the feed is retried every few minutes.
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("ignores a feed whose shape it does not recognise", async () => {
    fetchMock.mockResolvedValue(Response.json({ unexpected: true }));

    await expect(
      getUpcomingGovernmentMeetings({ now: townTime("2026-12-03T13:00") })
    ).resolves.toEqual([]);
  });
});
