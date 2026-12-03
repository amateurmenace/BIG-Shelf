/**
 * Kiosk board endpoint — `GET /api/big-kiosk-board`
 *
 * BIG: the wallboard's refresh feed. The `/kiosk` page polls this with a plain
 * `fetch` instead of re-running its route loader through the router.
 *
 * Why a separate endpoint: a loader that fails during a router revalidation
 * unmounts the page and shows the route's error boundary — and the board that
 * was doing the polling is gone, so it never recovers. A `fetch` the board
 * makes itself can simply fail: the wall keeps the snapshot it has and asks
 * again. That one difference is what lets the wall ride out a deploy, a
 * dropped Wi-Fi connection or a database blip without anyone noticing.
 *
 * Same audience and payload as the page's own loader (staff kiosk account;
 * anonymized counts and time windows only).
 *
 * @see {@link file://./../kiosk.tsx} — the wallboard that polls this
 * @see {@link file://./../../modules/big-kiosk-content/board.server.ts}
 */
import type { LoaderFunctionArgs } from "react-router";
import { loadKioskBoard } from "~/modules/big-kiosk-content/board.server";
import { getHints } from "~/utils/client-hints";
import { makeShelfError } from "~/utils/error";
import {
  PermissionAction,
  PermissionEntity,
} from "~/utils/permissions/permission.data";
import { requirePermission } from "~/utils/roles.server";

/** Never let a proxy or the browser hand the wall an old schedule. */
const NO_STORE = { "Cache-Control": "no-store" } as const;

/**
 * Returns the current board snapshot as JSON.
 *
 * @returns 200 with a `KioskBoardData` body; on failure a JSON error with the
 *   real status (403 for an account that may not see the wall, 5xx when the
 *   permission lookup itself could not run) so the board can tell "signed out"
 *   from "try again in a moment".
 */
export async function loader({ context, request }: LoaderFunctionArgs) {
  const { userId } = context.getSession();

  try {
    const { organizationId, currentOrganization } = await requirePermission({
      userId,
      request,
      // Same gate as the page: the wall runs under a staff kiosk account.
      entity: PermissionEntity.dashboard,
      action: PermissionAction.read,
    });

    const board = await loadKioskBoard({
      organizationId,
      organizationName: currentOrganization.name,
      timeZone: getHints(request).timeZone,
      buildId: context.appVersion,
    });

    return Response.json(board, { headers: NO_STORE });
  } catch (cause) {
    const reason = makeShelfError(cause, { userId });
    return Response.json(
      { error: { message: reason.message } },
      { status: reason.status, headers: NO_STORE }
    );
  }
}
