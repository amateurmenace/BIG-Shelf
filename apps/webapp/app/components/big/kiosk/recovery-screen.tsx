/**
 * KioskRecoveryScreen — the wallboard's error boundary
 *
 * The wall's last resort: shown when the page could not load at all (the very
 * first request failed) or something outside every section boundary threw.
 *
 * Deliberately NOT the app's standard error page. That one offers "Back to
 * home" and "Reload page" buttons to a screen with nobody in front of it, and
 * then waits forever. This one waits for the server to answer and reloads the
 * wall by itself. Reloads back off (10s, 20s, 40s… capped at 5 minutes) so a
 * fault that survives a reload does not become a flickering loop; while the
 * server is simply unreachable it keeps knocking every 10 seconds, since
 * asking costs no reload.
 *
 * A request the server REFUSES (4xx — e.g. the display is signed into an
 * account that may not see the wall) says so, since only a person can fix it.
 *
 * @see {@link file://./use-kiosk-board.ts} — the same fetch the live board polls with
 * @see {@link file://./../../../routes/kiosk.tsx}
 */
import { useEffect, useState } from "react";
import { DateTime } from "luxon";
import { isRouteErrorResponse, useRouteError } from "react-router";
import { Spinner } from "~/components/shared/spinner";
import { isRouteError } from "~/utils/http";
import {
  fetchKioskBoard,
  kioskBrowser,
  noteKioskRecoveryAttempt,
  readKioskRecoveryAttempts,
} from "./use-kiosk-board";

/** First / longest wait before the screen spends a reload. */
export const RECOVERY_BASE_DELAY_MS = 10_000;
const RECOVERY_MAX_DELAY_MS = 5 * 60_000;

/**
 * The self-recovering "back in a moment" screen. Takes no props: it reads the
 * route error itself, so it can be exported directly as a route's
 * `ErrorBoundary`.
 */
export function KioskRecoveryScreen() {
  const routeError = useRouteError();
  const [now, setNow] = useState(() => DateTime.now());

  // Only a refusal carries a message worth showing; a 5xx or a thrown Error
  // is "reconnecting" as far as anyone looking at the wall is concerned.
  const refusal =
    isRouteErrorResponse(routeError) &&
    routeError.status >= 400 &&
    routeError.status < 500 &&
    isRouteError(routeError)
      ? routeError.data.error.message
      : null;

  useEffect(() => {
    // eslint-disable-next-line no-console
    console.error("[kiosk] recovering from", routeError);
  }, [routeError]);

  useEffect(() => {
    const clock = setInterval(() => setNow(DateTime.now()), 1000);
    return () => clearInterval(clock);
  }, []);

  useEffect(() => {
    let cancelled = false;
    let timer: ReturnType<typeof setTimeout>;

    const tryToRecover = async () => {
      const outcome = await fetchKioskBoard();
      if (cancelled) return;
      if (outcome.kind === "unavailable") {
        // Still down — keep knocking at the base rate; no reload was spent.
        timer = setTimeout(() => void tryToRecover(), RECOVERY_BASE_DELAY_MS);
        return;
      }
      // The server is answering (with data, or with "sign in"): reload so the
      // wall — or the sign-in page staff need — replaces this screen.
      noteKioskRecoveryAttempt();
      kioskBrowser.reload();
    };

    timer = setTimeout(
      () => void tryToRecover(),
      Math.min(
        RECOVERY_BASE_DELAY_MS * 2 ** readKioskRecoveryAttempts(),
        RECOVERY_MAX_DELAY_MS
      )
    );

    // The network coming back is the likeliest fix — don't sit out the timer.
    const retryWhenOnline = () => {
      clearTimeout(timer);
      void tryToRecover();
    };
    window.addEventListener("online", retryWhenOnline);

    return () => {
      cancelled = true;
      clearTimeout(timer);
      window.removeEventListener("online", retryWhenOnline);
    };
  }, []);

  return (
    <div className="flex h-dvh w-full flex-col items-center justify-center gap-6 bg-gray-900 px-8 text-center text-white">
      <span className="rounded-2xl bg-white px-6 py-3 shadow-lg">
        <img
          src="/static/images/big/big-shelf-full.png"
          alt="BIG Shelf"
          className="h-10 w-auto"
        />
      </span>
      <p className="text-6xl font-semibold tabular-nums leading-none">
        {now.toFormat("h:mm")}
        <span className="ml-2 text-2xl font-normal text-gray-400">
          {now.toFormat("a")}
        </span>
      </p>
      <div role="status" className="flex flex-col items-center gap-3">
        <Spinner />
        <p className="text-xl font-medium">
          {refusal ? "This display needs attention" : "Back in a moment"}
        </p>
        <p className="max-w-xl text-base text-gray-400">
          {refusal ??
            "The room schedule is reconnecting and will reappear by itself. To reserve a room in the meantime, ask a member of staff."}
        </p>
      </div>
    </div>
  );
}
