import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  getRoomsWithSchedule,
  getWeekAheadDigest,
} from "~/modules/big-room-booking/service.server";
import { Logger } from "~/utils/logger";
import { loadKioskBoard } from "./board.server";
import {
  getKioskClosedDays,
  getKioskConfig,
  getKioskPromos,
} from "./service.server";

// why: there is no test database. These tests pin what the board does when a
// data source FAILS, so each source is a stub the test can make reject.
vi.mock("~/modules/big-room-booking/service.server", () => ({
  getRoomsWithSchedule: vi.fn(),
  getWeekAheadDigest: vi.fn(),
}));
vi.mock("./service.server", () => ({
  getKioskPromos: vi.fn(),
  getKioskConfig: vi.fn(),
  getKioskClosedDays: vi.fn(),
  // why: pure string helper re-exported by the service; keep its behaviour.
  splitKioskNews: (stored: string | null | undefined) =>
    stored ? stored.split("\n") : [],
}));

// why: a failed section is logged, not thrown — capture the log, don't print it.
vi.mock("~/utils/logger", () => ({ Logger: { error: vi.fn() } }));

const args = {
  organizationId: "org-big",
  organizationName: "BIG",
  timeZone: "America/New_York",
  buildId: "build-1",
};

const promoRow = {
  id: "promo-1",
  title: "Town Meeting Afterparty",
  eventDate: new Date("2026-12-03T00:00:00.000Z"),
  eventStartTime: "19:00",
  eventEndTime: "21:00",
  linkUrl: "https://example.com/afterparty",
  imageUrl: "https://example.com/afterparty.png",
  // Columns the public wall must never receive.
  imagePath: "org-big/kiosk-promos/afterparty.png",
  createdById: "user-1",
};

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(getRoomsWithSchedule).mockResolvedValue([]);
  vi.mocked(getWeekAheadDigest).mockResolvedValue({
    days: [
      {
        date: new Date("2026-12-03T05:00:00.000Z"),
        roomBookings: [{}, {}],
        departures: [{}],
        returns: [],
      },
    ],
  } as never);
  vi.mocked(getKioskPromos).mockResolvedValue([promoRow] as never);
  vi.mocked(getKioskConfig).mockResolvedValue({
    membershipHeadline: "Join us",
    membershipBlurb: null,
    membershipSignupUrl: "https://example.com/join",
    newsMessages: "Open late tonight",
  } as never);
  vi.mocked(getKioskClosedDays).mockResolvedValue({
    enabled: true,
    weeklyClosedWeekdays: [0],
    closedOverrides: [],
  });
});

describe("loadKioskBoard", () => {
  it("returns a complete board when every source answers", async () => {
    const board = await loadKioskBoard(args);

    expect(board.failedSections).toEqual([]);
    expect(board.buildId).toBe("build-1");
    expect(board.newsMessages).toEqual(["Open late tonight"]);
    expect(board.membership?.signupUrl).toBe("https://example.com/join");
  });

  it("reduces the digest to counts, so no names reach the wall", async () => {
    const board = await loadKioskBoard(args);

    expect(board.todayCounts).toEqual({ departures: 1, returns: 0 });
    expect(board.weekCounts).toEqual([
      { date: new Date("2026-12-03T05:00:00.000Z"), roomBookings: 2 },
    ]);
  });

  it("sends only the promo fields the wall renders", async () => {
    const board = await loadKioskBoard(args);

    expect(board.promos).toEqual([
      {
        id: "promo-1",
        title: "Town Meeting Afterparty",
        eventDate: new Date("2026-12-03T00:00:00.000Z"),
        eventStartTime: "19:00",
        eventEndTime: "21:00",
        linkUrl: "https://example.com/afterparty",
        imageUrl: "https://example.com/afterparty.png",
      },
    ]);
  });

  it("recovers from a one-off failure without anyone noticing", async () => {
    vi.mocked(getKioskPromos).mockRejectedValueOnce(new Error("pool timeout"));

    const board = await loadKioskBoard(args);

    expect(board.promos).toHaveLength(1);
    expect(board.failedSections).toEqual([]);
  });

  it("loses only the section whose source stays down", async () => {
    vi.mocked(getKioskPromos).mockRejectedValue(new Error("database is down"));

    const board = await loadKioskBoard(args);

    // No throw: the rest of the wall is intact and the gap is declared.
    expect(board.failedSections).toEqual(["promos"]);
    expect(board.promos).toEqual([]);
    expect(board.newsMessages).toEqual(["Open late tonight"]);
    expect(board.closedDays.enabled).toBe(true);
    expect(Logger.error).toHaveBeenCalledTimes(1);
  });

  it("still returns a board when everything is down", async () => {
    const down = new Error("database is down");
    vi.mocked(getRoomsWithSchedule).mockRejectedValue(down);
    vi.mocked(getWeekAheadDigest).mockRejectedValue(down);
    vi.mocked(getKioskPromos).mockRejectedValue(down);
    vi.mocked(getKioskConfig).mockRejectedValue(down);
    vi.mocked(getKioskClosedDays).mockRejectedValue(down);

    const board = await loadKioskBoard(args);

    expect([...board.failedSections].sort()).toEqual([
      "closedDays",
      "config",
      "digest",
      "promos",
      "rooms",
    ]);
    expect(board.organizationName).toBe("BIG");
    expect(board.membership).toBeNull();
  });
});
