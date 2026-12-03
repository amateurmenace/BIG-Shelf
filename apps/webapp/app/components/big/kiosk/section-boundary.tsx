/**
 * SectionBoundary — contains a render failure to one section of the wallboard
 *
 * The promo strip, news banner and calendar render admin-authored content. If
 * one of them throws (a sign-up link too long to fit in a QR code, say) only
 * that section disappears, instead of the error climbing to the route boundary
 * and taking the room schedule — the reason the wall exists — down with it.
 *
 * @see {@link file://./../../../routes/kiosk.tsx}
 */
import { Component } from "react";
import type { ReactNode } from "react";

/** Props for {@link SectionBoundary}. */
type SectionBoundaryProps = {
  /**
   * Changes when the section's data does. A change retries the render, so a
   * section that failed on bad data comes back as soon as the data is fixed.
   */
  resetKey: unknown;
  /** Shown in place of the section while it is failing (default: nothing). */
  fallback?: ReactNode;
  children: ReactNode;
};

/**
 * Renders its children, or `fallback` once they have thrown, and tries again
 * whenever `resetKey` changes.
 *
 * A class because React has no hook equivalent of an error boundary.
 */
export class SectionBoundary extends Component<
  SectionBoundaryProps,
  { hasError: boolean }
> {
  state = { hasError: false };

  static getDerivedStateFromError() {
    return { hasError: true };
  }

  componentDidCatch(cause: unknown) {
    // eslint-disable-next-line no-console
    console.error("[kiosk] a section failed to render", cause);
  }

  componentDidUpdate(previous: SectionBoundaryProps) {
    if (this.state.hasError && previous.resetKey !== this.props.resetKey) {
      this.setState({ hasError: false });
    }
  }

  render() {
    return this.state.hasError
      ? this.props.fallback ?? null
      : this.props.children;
  }
}
