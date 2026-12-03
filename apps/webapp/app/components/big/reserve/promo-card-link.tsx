/**
 * PromoCardLink — a kiosk class/event promo as a tappable link card.
 *
 * The member-dashboard twin of the wallboard's promo card: same admin-managed
 * content (`KioskPromo` — uploaded image, title, event date, sign-up URL from
 * Settings → Kiosk), but since members browse on their own devices the wall's
 * "scan to sign up" QR affordance becomes a plain link that opens the sign-up
 * page in a new tab.
 *
 * @see {@link file://./../../../routes/kiosk.tsx} — the QR-based wallboard twin
 * @see {@link file://./../../../modules/big-kiosk-content/service.server.ts} — the data
 */
import { ArrowUpRightIcon } from "lucide-react";
import { formatPromoWhen } from "~/modules/big-kiosk-content/shared";

/** The tight-mapped promo shape the dashboard loader sends. */
export type MemberPromo = {
  /**
   * `event` — entered by staff (the link is a sign-up page). `meeting` — a
   * government meeting BIG covers, filled in automatically (the link is its
   * agenda page).
   */
  kind: "event" | "meeting";
  id: string;
  title: string;
  eventDate: string | Date | null;
  /** Optional "HH:mm" wall-clock start / end of the event. */
  eventStartTime: string | null;
  eventEndTime: string | null;
  linkUrl: string;
  imageUrl: string;
};

/**
 * The card: image with a dark scrim, title + date and hours, and a "Sign up"
 * affordance.
 * The whole card is one external link (new tab).
 *
 * @param props.promo - The promo to render
 */
export function PromoCardLink({ promo }: { promo: MemberPromo }) {
  // why: no `todayKey` here — this card is server-rendered too, and the server
  // does not know the member's local day, so "Today" could mismatch on hydrate.
  // The shared formatter also keeps the stored UTC-midnight date from slipping
  // a day for viewers west of Greenwich (so: not DateS / the local zone).
  const when = formatPromoWhen(promo);

  return (
    <a
      href={promo.linkUrl}
      target="_blank"
      rel="noopener noreferrer"
      className="group relative block h-36 overflow-hidden rounded-lg border border-gray-200 shadow-sm transition hover:shadow-md"
    >
      <img
        src={promo.imageUrl}
        alt=""
        className="absolute inset-0 size-full object-cover"
      />
      <div
        className="absolute inset-0 bg-gradient-to-t from-gray-950/80 via-gray-950/40 to-gray-950/10"
        aria-hidden
      />
      <div className="relative flex h-full flex-col justify-end p-4 text-white">
        <p className="text-xs font-semibold uppercase tracking-widest text-amber-300">
          {promo.kind === "meeting" ? "Live on BIG" : "Happening at BIG"}
        </p>
        <p className="mt-0.5 line-clamp-2 text-base font-semibold leading-tight">
          {promo.title}
        </p>
        <div className="mt-1 flex items-center justify-between gap-2">
          {when ? (
            <p className="text-sm text-gray-200">{when}</p>
          ) : (
            <span aria-hidden />
          )}
          <span className="inline-flex shrink-0 items-center gap-1 text-xs font-semibold text-white/90 transition group-hover:text-white">
            {promo.kind === "meeting" ? "Agenda" : "Sign up"}
            <ArrowUpRightIcon className="size-3.5" aria-hidden />
          </span>
        </div>
      </div>
    </a>
  );
}
