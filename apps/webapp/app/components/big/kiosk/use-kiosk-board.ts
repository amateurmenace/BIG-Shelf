/**
 * useKioskBoard — how the `/kiosk` wallboard keeps its data fresh
 *
 * The wall is UNATTENDED: nobody is sitting at it to press reload, so a
 * refresh that fails must cost nothing. It used to refresh by revalidating its
 * route loader through the router, where a single failed request — on a board
 * that asks every thirty seconds, all day — unmounts the page in favour of the
 * error boundary. The board doing the polling is unmounted with it, so the
 * wall stayed on the error page until someone walked past and reloaded it.
 *
 * So the board polls a JSON endpoint with a plain `fetch` instead, and this
 * module is that loop:
 * - a failed poll (offline, timeout, 5xx, mid-deploy) leaves the last good
 *   snapshot on screen and tries again sooner;
 * - a partial snapshot keeps the previous data for the sections that failed
 *   (`mergeKioskBoard`);
 * - "signed out", three times running, reloads onto the sign-in page — a
 *   schedule nobody can book from going quietly stale helps no one;
 * - a new server build reloads the wall onto it, once the new server has
 *   actually served the page.
 *
 * @see {@link file://./../../../routes/kiosk.tsx} — the wallboard
 * @see {@link file://./../../../routes/api+/big-kiosk-board.ts} — the endpoint polled
 * @see {@link file://./recovery-screen.tsx} — what shows if the page itself fails
 */
import { useCallback, useEffect, useReducer, useRef } from "react";
import { mergeKioskBoard } from "~/modules/big-kiosk-content/shared";
import type { KioskBoardData } from "~/modules/big-kiosk-content/shared";

/**
 * How often the board re-fetches its data.
 *
 * 30s, not 60s: this is a wall display people walk up to and trust. A booking
 * made from a phone (or from this very kiosk) taking up to a minute to appear
 * reads as "the board is wrong", and someone can walk up and tap a slot that was
 * taken 50 seconds ago. The endpoint is read-only and cheap, and there is
 * exactly one wallboard, so polling twice as often costs nothing that matters.
 */
export const REFRESH_INTERVAL_MS = 30_000;

/** How soon to ask again after a refresh that failed or came back partial. */
export const RETRY_INTERVAL_MS = 10_000;

/** A refresh that has not answered by now is treated as failed. */
const FETCH_TIMEOUT_MS = 15_000;

/**
 * How long the wall may go without a successful refresh before it admits the
 * schedule might be out of date. Three missed refreshes: long enough that an
 * ordinary blip never shows, short enough that nobody trusts a stale board.
 */
export const STALE_AFTER_MS = 90_000;

/** The board's refresh feed (see `api+/big-kiosk-board.ts`). */
export const BOARD_ENDPOINT = "/api/big-kiosk-board";

/**
 * Consecutive "you are signed out" answers before the wall gives up its
 * snapshot and reloads onto the sign-in page. One could be a fluke; three in a
 * row means the session really is gone and staff need to sign the display in.
 */
export const SIGNED_OUT_RELOAD_AFTER = 3;

/** Never self-reload for a new build more often than this (no reload loops). */
const BUILD_RELOAD_COOLDOWN_MS = 5 * 60_000;

/** sessionStorage keys — per-tab, so they vanish when the kiosk browser restarts. */
const BUILD_RELOAD_KEY = "kiosk:last-build-reload";
const RECOVERY_ATTEMPTS_KEY = "kiosk:recovery-attempts";

/**
 * The one place the wall reloads the page from. An object (not a bare call to
 * `window.location.reload`) so tests can watch it without a real navigation.
 */
export const kioskBrowser = {
  /** Reloads the wallboard document. */
  reload(): void {
    window.location.reload();
  },
};

/** What one refresh attempt came back with. */
export type BoardFetchOutcome =
  | { kind: "ok"; board: KioskBoardData }
  /** The server says this display has no (or the wrong) session. */
  | { kind: "signed-out" }
  /** Anything else: offline, timeout, 5xx, mid-deploy, unreadable body. */
  | { kind: "unavailable" };

/** Cheap shape check, so a proxy's HTML error page is never taken for data. */
function isKioskBoardData(value: unknown): value is KioskBoardData {
  if (typeof value !== "object" || value === null) return false;
  const candidate = value as Partial<KioskBoardData>;
  return (
    Array.isArray(candidate.rooms) &&
    Array.isArray(candidate.weekCounts) &&
    Array.isArray(candidate.promos) &&
    Array.isArray(candidate.newsMessages) &&
    Array.isArray(candidate.failedSections) &&
    typeof candidate.closedDays === "object" &&
    candidate.closedDays !== null
  );
}

/**
 * Asks the server for a fresh board snapshot. NEVER throws and never hangs —
 * every way a request can go wrong comes back as an outcome the board can act
 * on, which is the whole point of polling by hand.
 *
 * @returns The snapshot, or why there isn't one
 */
export async function fetchKioskBoard(): Promise<BoardFetchOutcome> {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), FETCH_TIMEOUT_MS);
  try {
    const response = await fetch(BOARD_ENDPOINT, {
      // The auth middleware answers a missing session with a redirect to the
      // sign-in page. Following it would hand us that page's HTML with a 200.
      redirect: "manual",
      cache: "no-store",
      headers: { Accept: "application/json" },
      signal: controller.signal,
    });
    if (
      response.type === "opaqueredirect" ||
      response.status === 401 ||
      response.status === 403
    ) {
      return { kind: "signed-out" };
    }
    if (!response.ok) return { kind: "unavailable" };

    const body: unknown = await response.json();
    return isKioskBoardData(body)
      ? { kind: "ok", board: body }
      : { kind: "unavailable" };
  } catch (_cause) {
    return { kind: "unavailable" };
  } finally {
    clearTimeout(timeout);
  }
}

/** Reads a number from sessionStorage; 0 when absent or storage is blocked. */
function readSessionNumber(key: string): number {
  try {
    return Number(window.sessionStorage.getItem(key)) || 0;
  } catch (_cause) {
    return 0;
  }
}

/** Writes to sessionStorage, ignoring a browser that refuses (private mode). */
function writeSessionValue(key: string, value: string | null): void {
  try {
    if (value === null) window.sessionStorage.removeItem(key);
    else window.sessionStorage.setItem(key, value);
  } catch (_cause) {
    // Losing the bookkeeping only makes a reload slightly more eager.
  }
}

/**
 * How many times in a row the recovery screen has reloaded the wall without
 * the board then staying up. Drives that screen's back-off.
 */
export function readKioskRecoveryAttempts(): number {
  return readSessionNumber(RECOVERY_ATTEMPTS_KEY);
}

/** Records one more recovery reload (called just before reloading). */
export function noteKioskRecoveryAttempt(): void {
  writeSessionValue(
    RECOVERY_ATTEMPTS_KEY,
    String(readKioskRecoveryAttempts() + 1)
  );
}

/**
 * Forgets past recovery reloads. The board calls this once it has stayed up
 * for a minute, so the next incident starts again from a short retry.
 */
export function clearKioskRecoveryAttempts(): void {
  writeSessionValue(RECOVERY_ATTEMPTS_KEY, null);
}

/**
 * Reloads the wall onto a newly deployed build — but only once the new server
 * has actually served the page, so the display never trades a working board
 * for the browser's own "can't reach this site" screen. Rate-limited, because
 * during a rolling deploy two builds can answer alternately.
 */
async function reloadOntoNewBuild(): Promise<void> {
  const sinceLastReload = Date.now() - readSessionNumber(BUILD_RELOAD_KEY);
  if (sinceLastReload < BUILD_RELOAD_COOLDOWN_MS) return;
  try {
    const page = await fetch(window.location.pathname, {
      redirect: "manual",
      cache: "no-store",
    });
    if (!page.ok) return;
  } catch (_cause) {
    return;
  }
  writeSessionValue(BUILD_RELOAD_KEY, String(Date.now()));
  kioskBrowser.reload();
}

/** The board snapshot on screen plus how fresh it is. */
type BoardState = {
  board: KioskBoardData;
  /** When a refresh last succeeded (epoch ms) — drives the "stale" notice. */
  lastSyncedAt: number;
};

/** A refresh either lands a snapshot or leaves the screen exactly as it was. */
type BoardAction = { type: "synced"; board: KioskBoardData; at: number };

/** Folds a new snapshot in, keeping any section the server could not load. */
function boardReducer(state: BoardState, action: BoardAction): BoardState {
  switch (action.type) {
    case "synced":
      return {
        board: mergeKioskBoard(state.board, action.board),
        lastSyncedAt: action.at,
      };
  }
}

/**
 * Keeps the board's data fresh WITHOUT the router: polls
 * {@link BOARD_ENDPOINT}, holds on to the last good snapshot through any
 * failure, and retries sooner while something is wrong.
 *
 * @param initial - The snapshot the route loader rendered with
 * @param paused - True while a booking sheet is open; the schedule holds
 *   still under it rather than changing mid-booking
 * @returns The snapshot to render, when it last synced, and a `refresh` to
 *   call when the wall knows its data just changed (a booking was made)
 */
export function useKioskBoard(initial: KioskBoardData, paused: boolean) {
  const [state, dispatch] = useReducer(boardReducer, {
    board: initial,
    lastSyncedAt: Date.now(),
  });
  // The build this page's JavaScript came from; a different one means a deploy.
  const loadedBuildId = useRef(initial.buildId);
  // Whether the loader's own snapshot was partial — only seeds the first delay.
  const startedPartial = useRef(initial.failedSections.length > 0);
  const signedOutStreak = useRef(0);
  const inFlight = useRef(false);
  // A ref, not a dependency: pausing must not tear down and restart the timer.
  const pausedRef = useRef(paused);
  useEffect(() => {
    pausedRef.current = paused;
  }, [paused]);

  /** @returns true when the refresh landed a complete snapshot */
  const refresh = useCallback(async (): Promise<boolean> => {
    // One at a time: a slow response must not be overtaken by a newer request
    // and then overwrite it with older data.
    if (inFlight.current) return true;
    inFlight.current = true;
    try {
      const outcome = await fetchKioskBoard();

      if (outcome.kind === "signed-out") {
        signedOutStreak.current += 1;
        if (signedOutStreak.current >= SIGNED_OUT_RELOAD_AFTER) {
          // The session is really gone. A schedule nobody can book from, going
          // quietly stale, is worse than the sign-in page staff need to see.
          kioskBrowser.reload();
        }
        return false;
      }
      signedOutStreak.current = 0;
      if (outcome.kind === "unavailable") return false;

      dispatch({ type: "synced", board: outcome.board, at: Date.now() });
      if (
        outcome.board.buildId !== loadedBuildId.current &&
        !pausedRef.current
      ) {
        void reloadOntoNewBuild();
      }
      return outcome.board.failedSections.length === 0;
    } finally {
      inFlight.current = false;
    }
  }, []);

  // The refresh loop. A self-rescheduling timeout rather than an interval so
  // the gap can shrink while the wall is waiting for the server to come back.
  useEffect(() => {
    let cancelled = false;
    let timer: ReturnType<typeof setTimeout>;

    const tick = async () => {
      let delay = REFRESH_INTERVAL_MS;
      if (!document.hidden && !pausedRef.current) {
        const healthy = await refresh();
        if (!healthy) delay = RETRY_INTERVAL_MS;
      }
      if (!cancelled) timer = setTimeout(() => void tick(), delay);
    };

    // The loader may itself have returned a partial snapshot — fill it in soon.
    timer = setTimeout(
      () => void tick(),
      startedPartial.current ? RETRY_INTERVAL_MS : REFRESH_INTERVAL_MS
    );

    // Catch up immediately when the display wakes or the network returns,
    // rather than showing an old schedule for up to another 30 seconds.
    const catchUp = () => {
      if (!document.hidden && !pausedRef.current) void refresh();
    };
    window.addEventListener("online", catchUp);
    document.addEventListener("visibilitychange", catchUp);

    return () => {
      cancelled = true;
      clearTimeout(timer);
      window.removeEventListener("online", catchUp);
      document.removeEventListener("visibilitychange", catchUp);
    };
  }, [refresh]);

  return { board: state.board, lastSyncedAt: state.lastSyncedAt, refresh };
}
