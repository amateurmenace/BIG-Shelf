import { act, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { KioskBoardData } from "~/modules/big-kiosk-content/shared";
import {
  BOARD_ENDPOINT,
  kioskBrowser,
  REFRESH_INTERVAL_MS,
  RETRY_INTERVAL_MS,
  useKioskBoard,
} from "./use-kiosk-board";

/** A healthy board snapshot; tests override the parts they care about. */
function board(overrides: Partial<KioskBoardData> = {}): KioskBoardData {
  return {
    organizationName: "BIG",
    rooms: [],
    todayCounts: { departures: 0, returns: 0 },
    weekCounts: [],
    promos: [],
    membership: null,
    newsMessages: ["Open late tonight"],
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

/** The server answering the poll with a snapshot. */
const answers = (snapshot: KioskBoardData) =>
  Promise.resolve(Response.json(snapshot));

/** The auth middleware's redirect to /login, as `redirect: "manual"` sees it. */
const signedOut = () =>
  Promise.resolve({ type: "opaqueredirect", status: 0, ok: false } as Response);

// why: the hook's whole job is reacting to what the network does — succeed,
// fail, redirect — so the network is the one thing these tests script.
const fetchMock = vi.fn<typeof fetch>();

beforeEach(() => {
  vi.useFakeTimers();
  vi.stubGlobal("fetch", fetchMock);
  // why: a real reload would navigate the test document away.
  vi.spyOn(kioskBrowser, "reload").mockImplementation(() => undefined);
  window.sessionStorage.clear();
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  fetchMock.mockReset();
});

/** Lets one poll interval elapse and its request settle. */
const elapse = (ms: number) => act(() => vi.advanceTimersByTimeAsync(ms));

describe("useKioskBoard", () => {
  it("shows the loader's snapshot and polls for a newer one", async () => {
    fetchMock.mockImplementation(() =>
      answers(board({ newsMessages: ["Closed Friday"] }))
    );
    const { result } = renderHook(() => useKioskBoard(board(), false));

    expect(result.current.board.newsMessages).toEqual(["Open late tonight"]);

    await elapse(REFRESH_INTERVAL_MS);

    expect(fetchMock).toHaveBeenCalledWith(
      BOARD_ENDPOINT,
      expect.objectContaining({ redirect: "manual", cache: "no-store" })
    );
    expect(result.current.board.newsMessages).toEqual(["Closed Friday"]);
  });

  it("keeps the schedule on screen when a poll fails, and asks again sooner", async () => {
    fetchMock.mockRejectedValue(new TypeError("Failed to fetch"));
    const initial = board({ promos: [promo("Town Meeting Afterparty")] });
    const { result } = renderHook(() => useKioskBoard(initial, false));
    const syncedAt = result.current.lastSyncedAt;

    await elapse(REFRESH_INTERVAL_MS);

    // Nothing thrown, nothing lost — and the wall knows it is behind.
    expect(result.current.board).toBe(initial);
    expect(result.current.lastSyncedAt).toBe(syncedAt);

    await elapse(RETRY_INTERVAL_MS);
    expect(fetchMock).toHaveBeenCalledTimes(2);

    // The server comes back: the next retry lands without a reload.
    fetchMock.mockImplementation(() =>
      answers(board({ newsMessages: ["Back online"] }))
    );
    await elapse(RETRY_INTERVAL_MS);

    expect(result.current.board.newsMessages).toEqual(["Back online"]);
    expect(kioskBrowser.reload).not.toHaveBeenCalled();
  });

  it("treats a server error or an unreadable body like any other failed poll", async () => {
    const initial = board();
    const { result } = renderHook(() => useKioskBoard(initial, false));

    fetchMock.mockResolvedValueOnce(
      new Response("Bad gateway", { status: 502 })
    );
    await elapse(REFRESH_INTERVAL_MS);
    expect(result.current.board).toBe(initial);

    // A proxy's HTML error page served with a 200.
    fetchMock.mockResolvedValueOnce(new Response("<html>oops</html>"));
    await elapse(RETRY_INTERVAL_MS);
    expect(result.current.board).toBe(initial);
  });

  it("keeps a section's previous data when only that section failed", async () => {
    fetchMock.mockImplementation(() =>
      answers(
        board({ newsMessages: ["Closed Friday"], failedSections: ["promos"] })
      )
    );
    const { result } = renderHook(() =>
      useKioskBoard(
        board({ promos: [promo("Town Meeting Afterparty")] }),
        false
      )
    );

    await elapse(REFRESH_INTERVAL_MS);

    expect(result.current.board.promos).toEqual([
      promo("Town Meeting Afterparty"),
    ]);
    expect(result.current.board.newsMessages).toEqual(["Closed Friday"]);
  });

  it("holds the schedule still while a booking sheet is open", async () => {
    fetchMock.mockImplementation(() => answers(board()));
    renderHook(() => useKioskBoard(board(), true));

    await elapse(REFRESH_INTERVAL_MS * 3);

    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("reloads onto the sign-in page only once the session is clearly gone", async () => {
    fetchMock.mockImplementation(signedOut);
    const initial = board();
    const { result } = renderHook(() => useKioskBoard(initial, false));

    await elapse(REFRESH_INTERVAL_MS);
    await elapse(RETRY_INTERVAL_MS);
    // Two in a row could still be a fluke: the schedule stays up.
    expect(kioskBrowser.reload).not.toHaveBeenCalled();
    expect(result.current.board).toBe(initial);

    await elapse(RETRY_INTERVAL_MS);
    expect(kioskBrowser.reload).toHaveBeenCalledTimes(1);
  });

  it("moves onto a new build only after the new server has served the page", async () => {
    const pollsANewBuild = (pageStatus: number) =>
      fetchMock.mockImplementation((input) =>
        input === BOARD_ENDPOINT
          ? answers(board({ buildId: "build-2" }))
          : Promise.resolve(new Response("", { status: pageStatus }))
      );
    renderHook(() => useKioskBoard(board(), false));

    // Mid-deploy: the page itself is not being served yet.
    pollsANewBuild(503);
    await elapse(REFRESH_INTERVAL_MS);
    expect(kioskBrowser.reload).not.toHaveBeenCalled();

    pollsANewBuild(200);
    await elapse(REFRESH_INTERVAL_MS);
    expect(kioskBrowser.reload).toHaveBeenCalledTimes(1);

    // And not again straight away, even if the builds keep disagreeing.
    await elapse(REFRESH_INTERVAL_MS);
    expect(kioskBrowser.reload).toHaveBeenCalledTimes(1);
  });
});
