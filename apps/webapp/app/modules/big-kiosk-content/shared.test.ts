import { describe, expect, it } from "vitest";
import {
  formatPromoTimeRange,
  formatPromoWhen,
  mergeKioskBoard,
} from "./shared";
import type { KioskBoardData } from "./shared";

/** A healthy board snapshot; tests override the parts they care about. */
function board(overrides: Partial<KioskBoardData> = {}): KioskBoardData {
  return {
    organizationName: "BIG",
    rooms: [],
    todayCounts: { departures: 0, returns: 0 },
    weekCounts: [],
    promos: [],
    membership: null,
    newsMessages: [],
    closedDays: {
      enabled: false,
      weeklyClosedWeekdays: [],
      closedOverrides: [],
    },
    membershipSignupUrl: "https://example.com/join",
    failedSections: [],
    buildId: "build-1",
    ...overrides,
  };
}

/** A promo card with the given title. */
function promo(title: string) {
  return {
    id: title,
    title,
    eventDate: null,
    eventStartTime: null,
    eventEndTime: null,
    linkUrl: "https://example.com/event",
    imageUrl: "https://example.com/event.png",
  };
}

describe("formatPromoTimeRange", () => {
  it("writes AM/PM once when both ends share it", () => {
    expect(formatPromoTimeRange("19:00", "21:00")).toBe("7 – 9 PM");
  });

  it("writes both when the event crosses noon", () => {
    expect(formatPromoTimeRange("10:00", "13:00")).toBe("10 AM – 1 PM");
  });

  it("keeps the minutes only when they are not zero", () => {
    expect(formatPromoTimeRange("18:30", "20:00")).toBe("6:30 – 8 PM");
  });

  it("shows a lone start time", () => {
    expect(formatPromoTimeRange("19:00", null)).toBe("7 PM");
  });

  it("reads midnight and noon as 12", () => {
    expect(formatPromoTimeRange("00:00", "12:00")).toBe("12 AM – 12 PM");
  });

  it("has nothing to show without a start time", () => {
    expect(formatPromoTimeRange(null, "21:00")).toBeNull();
    expect(formatPromoTimeRange("7pm", "9pm")).toBeNull();
  });
});

describe("formatPromoWhen", () => {
  const afterparty = {
    eventDate: "2026-12-03T00:00:00.000Z",
    eventStartTime: "19:00",
    eventEndTime: "21:00",
  };

  it("joins the date and the hours", () => {
    expect(formatPromoWhen(afterparty)).toBe("Thursday, December 3 · 7 – 9 PM");
  });

  it("says Today when the event is on the viewer's day", () => {
    expect(formatPromoWhen({ ...afterparty, todayKey: "2026-12-03" })).toBe(
      "Today · 7 – 9 PM"
    );
    expect(formatPromoWhen({ ...afterparty, todayKey: "2026-12-04" })).toBe(
      "Thursday, December 3 · 7 – 9 PM"
    );
  });

  it("keeps the picked calendar day whether it arrives as a Date or a string", () => {
    // Stored as UTC midnight: formatting in a zone west of Greenwich would
    // show the day before.
    expect(
      formatPromoWhen({ eventDate: new Date("2027-01-12T00:00:00.000Z") })
    ).toBe("Tuesday, January 12");
  });

  it("shows hours alone, and nothing when there is neither", () => {
    expect(formatPromoWhen({ eventDate: null, eventStartTime: "19:00" })).toBe(
      "7 PM"
    );
    expect(formatPromoWhen({ eventDate: null })).toBeNull();
  });
});

describe("mergeKioskBoard", () => {
  it("takes a complete snapshot as it is", () => {
    const next = board({ promos: [promo("New")] });

    expect(mergeKioskBoard(board({ promos: [promo("Old")] }), next)).toBe(next);
  });

  it("keeps what was on screen for a section that failed to load", () => {
    const previous = board({
      promos: [promo("Town Meeting Afterparty")],
      newsMessages: ["Open late tonight"],
    });
    const next = board({
      newsMessages: ["Closed Friday"],
      failedSections: ["promos"],
    });

    const merged = mergeKioskBoard(previous, next);

    // The failed section is untouched; everything else is fresh.
    expect(merged.promos).toEqual([promo("Town Meeting Afterparty")]);
    expect(merged.newsMessages).toEqual(["Closed Friday"]);
    // It is whole again, so nothing is reported as missing.
    expect(merged.failedSections).toEqual([]);
  });

  it("carries both fields of a two-field section", () => {
    const previous = board({
      todayCounts: { departures: 3, returns: 2 },
      weekCounts: [{ date: "2026-12-03T05:00:00.000Z", roomBookings: 4 }],
    });

    const merged = mergeKioskBoard(
      previous,
      board({ failedSections: ["digest"] })
    );

    expect(merged.todayCounts).toEqual({ departures: 3, returns: 2 });
    expect(merged.weekCounts).toHaveLength(1);
  });

  it("still reports a section that has never loaded", () => {
    const merged = mergeKioskBoard(
      board({ failedSections: ["rooms"] }),
      board({ failedSections: ["rooms", "promos"] })
    );

    expect(merged.failedSections).toEqual(["rooms"]);
  });
});
