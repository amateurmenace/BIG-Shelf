import { act, render, screen } from "@testing-library/react";
import { useRouteError } from "react-router";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { KioskRecoveryScreen, RECOVERY_BASE_DELAY_MS } from "./recovery-screen";
import { kioskBrowser } from "./use-kiosk-board";

// why: the screen reads the route's error from the router; a test has no
// router, so hand it the error directly.
vi.mock("react-router", async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  useRouteError: vi.fn(),
}));

// why: the screen's job is to wait for the server and react to its answer, so
// the server's answer is what each test scripts.
const fetchMock = vi.fn<typeof fetch>();

/** A complete, minimal board snapshot — the server is healthy again. */
const healthyBoard = () =>
  Promise.resolve(
    Response.json({
      rooms: [],
      weekCounts: [],
      promos: [],
      newsMessages: [],
      failedSections: [],
      closedDays: {
        enabled: false,
        weeklyClosedWeekdays: [],
        closedOverrides: [],
      },
    })
  );

beforeEach(() => {
  vi.useFakeTimers();
  vi.stubGlobal("fetch", fetchMock);
  // why: a real reload would navigate the test document away.
  vi.spyOn(kioskBrowser, "reload").mockImplementation(() => undefined);
  // why: the screen logs what it is recovering from; keep test output clean.
  vi.spyOn(console, "error").mockImplementation(() => undefined);
  vi.mocked(useRouteError).mockReturnValue(new Error("Failed to fetch"));
  window.sessionStorage.clear();
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  fetchMock.mockReset();
});

const elapse = (ms: number) => act(() => vi.advanceTimersByTimeAsync(ms));

describe("KioskRecoveryScreen", () => {
  it("offers reassurance rather than buttons nobody is there to press", () => {
    render(<KioskRecoveryScreen />);

    expect(screen.getByText("Back in a moment")).toBeInTheDocument();
    expect(screen.queryByRole("button")).not.toBeInTheDocument();
    expect(screen.queryByRole("link")).not.toBeInTheDocument();
  });

  it("keeps waiting while the server is unreachable, then reloads the wall itself", async () => {
    fetchMock.mockRejectedValue(new TypeError("Failed to fetch"));
    render(<KioskRecoveryScreen />);

    await elapse(RECOVERY_BASE_DELAY_MS * 3);
    expect(fetchMock).toHaveBeenCalledTimes(3);
    expect(kioskBrowser.reload).not.toHaveBeenCalled();

    fetchMock.mockImplementation(healthyBoard);
    await elapse(RECOVERY_BASE_DELAY_MS);

    expect(kioskBrowser.reload).toHaveBeenCalledTimes(1);
  });

  it("waits longer before each reload that did not fix it", async () => {
    fetchMock.mockImplementation(healthyBoard);

    // First incident: a reload after the base delay…
    const first = render(<KioskRecoveryScreen />);
    await elapse(RECOVERY_BASE_DELAY_MS);
    expect(kioskBrowser.reload).toHaveBeenCalledTimes(1);
    first.unmount();

    // …which lands straight back here, so the next one takes twice as long.
    render(<KioskRecoveryScreen />);
    await elapse(RECOVERY_BASE_DELAY_MS);
    expect(kioskBrowser.reload).toHaveBeenCalledTimes(1);
    await elapse(RECOVERY_BASE_DELAY_MS);
    expect(kioskBrowser.reload).toHaveBeenCalledTimes(2);
  });

  it("says what is wrong when the server refuses the display", () => {
    // Shaped like the ErrorResponse a loader's `throw data(error(reason))` yields.
    vi.mocked(useRouteError).mockReturnValue({
      status: 403,
      statusText: "Forbidden",
      internal: false,
      data: {
        error: { message: "You don't have permission to view the wallboard." },
      },
    });

    render(<KioskRecoveryScreen />);

    expect(
      screen.getByText("This display needs attention")
    ).toBeInTheDocument();
    expect(
      screen.getByText("You don't have permission to view the wallboard.")
    ).toBeInTheDocument();
  });
});
