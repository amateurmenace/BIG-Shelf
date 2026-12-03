import { describe, expect, it } from "vitest";
import {
  fillPromoSlots,
  formatPromoTimeRange,
  formatPromoWhen,
  isPromoEnded,
  mergeKioskBoard,
} from "./shared";
import type { GovernmentMeeting, KioskBoardData } from "./shared";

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
    kind: "event" as const,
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

/** A staff-entered promo row, as the service hands it to `fillPromoSlots`. */
function staffPromo(title: string, eventDate: string | null) {
  return {
    id: title,
    title,
    eventDate,
    eventStartTime: null,
    eventEndTime: null,
    linkUrl: "https://example.com/event",
    imageUrl: "https://example.com/event.png",
  };
}

const schoolCommittee: GovernmentMeeting = {
  id: "16522",
  body: "school-committee",
  title: "School Committee Regular Meeting",
  date: "2026-12-16",
  startTime: "18:00",
  url: "https://example.com/event/16522/overview",
};
const selectBoard: GovernmentMeeting = {
  id: "16722",
  body: "select-board",
  title: "Select Board Regular Meeting",
  date: "2026-12-22",
  startTime: "17:30",
  url: "https://example.com/event/16722/overview",
};
const januarySelectBoard: GovernmentMeeting = {
  ...selectBoard,
  id: "16724",
  date: "2027-01-05",
};
const meetings = [schoolCommittee, selectBoard, januarySelectBoard];

describe("isPromoEnded", () => {
  it("ends a promo the day after its date, not on the day", () => {
    const afterparty = "2026-12-03T00:00:00.000Z";

    expect(isPromoEnded(afterparty, "2026-12-03")).toBe(false);
    expect(isPromoEnded(afterparty, "2026-12-04")).toBe(true);
  });

  it("never ends a promo that has no date", () => {
    expect(isPromoEnded(null, "2030-01-01")).toBe(false);
  });
});

describe("fillPromoSlots", () => {
  it("fills the slots staff left free with the next meetings, soonest first", () => {
    const cards = fillPromoSlots({
      promos: [
        staffPromo("Town Meeting Afterparty", "2026-12-03T00:00:00.000Z"),
      ],
      meetings,
      todayKey: "2026-12-03",
    });

    expect(cards.map((card) => [card.kind, card.title])).toEqual([
      ["event", "Town Meeting Afterparty"],
      ["meeting", "School Committee Regular Meeting"],
      ["meeting", "Select Board Regular Meeting"],
    ]);
  });

  it("shows only meetings when staff have entered nothing", () => {
    const cards = fillPromoSlots({
      promos: [],
      meetings,
      todayKey: "2026-12-03",
    });

    expect(cards.map((card) => card.kind)).toEqual([
      "meeting",
      "meeting",
      "meeting",
    ]);
  });

  it("gives a finished event's slot to the next meeting", () => {
    const cards = fillPromoSlots({
      promos: [
        staffPromo("Town Meeting Afterparty", "2026-12-03T00:00:00.000Z"),
      ],
      meetings,
      // The morning after.
      todayKey: "2026-12-04",
    });

    expect(cards.map((card) => card.title)).toEqual([
      "School Committee Regular Meeting",
      "Select Board Regular Meeting",
      "Select Board Regular Meeting",
    ]);
  });

  it("never bumps a staff-entered event for a meeting", () => {
    const cards = fillPromoSlots({
      promos: [
        staffPromo("Fundraiser", "2026-12-10T00:00:00.000Z"),
        staffPromo("Podcasting class", "2027-01-12T00:00:00.000Z"),
        staffPromo("Open house", null),
      ],
      meetings,
      todayKey: "2026-12-03",
    });

    expect(cards.map((card) => card.kind)).toEqual(["event", "event", "event"]);
  });

  it("turns a meeting into a card with its day, start time and agenda link", () => {
    const [card] = fillPromoSlots({
      promos: [],
      meetings: [schoolCommittee],
      todayKey: "2026-12-03",
    });

    expect(card).toEqual({
      kind: "meeting",
      id: "meeting-16522",
      title: "School Committee Regular Meeting",
      eventDate: "2026-12-16T00:00:00.000Z",
      eventStartTime: "18:00",
      eventEndTime: null,
      linkUrl: "https://example.com/event/16522/overview",
      imageUrl: "/static/images/big/kiosk/school-committee.jpg",
    });
    expect(formatPromoWhen(card)).toBe("Wednesday, December 16 · 6 PM");
  });

  it("shows fewer cards, not an error, when the feed has nothing", () => {
    expect(
      fillPromoSlots({ promos: [], meetings: [], todayKey: "2026-12-03" })
    ).toEqual([]);
  });
});
