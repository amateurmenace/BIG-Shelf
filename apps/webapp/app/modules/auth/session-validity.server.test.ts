import {
  AuthApiError,
  AuthRetryableFetchError,
  AuthUnknownError,
} from "@supabase/supabase-js";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { db } from "~/database/db.server";
import { ShelfError } from "~/utils/error";
import { getSessionValidity, isTransientAuthFailure } from "./service.server";

// why: there is no test database; the point of these tests is what the check
// reports when the query answers, answers "no", or cannot run at all.
vi.mock("~/database/db.server", () => ({ db: { $queryRaw: vi.fn() } }));

// why: the service module builds a Supabase admin client on import paths we
// never exercise here; keep it from needing real credentials.
vi.mock("~/integrations/supabase/client", () => ({
  getSupabaseAdmin: vi.fn(),
}));

// why: both outcomes are logged; capture rather than print.
vi.mock("~/utils/logger", () => ({ Logger: { error: vi.fn() } }));

const queryRaw = vi.mocked(db.$queryRaw);

beforeEach(() => {
  vi.clearAllMocks();
});

describe("getSessionValidity", () => {
  it("is valid when the refresh token is live", async () => {
    queryRaw.mockResolvedValue([{ id: "token-row" }]);

    await expect(getSessionValidity("refresh-token")).resolves.toBe("valid");
  });

  it("is invalid when the token is revoked or gone", async () => {
    queryRaw.mockResolvedValue([]);

    await expect(getSessionValidity("refresh-token")).resolves.toBe("invalid");
  });

  it("retries a failed check once before giving an answer", async () => {
    queryRaw
      .mockRejectedValueOnce(new Error("connection closed"))
      .mockResolvedValueOnce([{ id: "token-row" }]);

    await expect(getSessionValidity("refresh-token")).resolves.toBe("valid");
  });

  it("is unknown — not invalid — when the database cannot be asked", async () => {
    queryRaw.mockRejectedValue(new Error("database is down"));

    // The distinction that matters: "invalid" signs the user out.
    await expect(getSessionValidity("refresh-token")).resolves.toBe("unknown");
  });
});

describe("isTransientAuthFailure", () => {
  /** Wraps a Supabase error the way refreshAccessToken does. */
  const wrapped = (cause: unknown) =>
    new ShelfError({ cause, message: "Unable to refresh", label: "Auth" });

  it("treats an unreachable Supabase as transient", () => {
    expect(
      isTransientAuthFailure(wrapped(new AuthRetryableFetchError("fetch", 0)))
    ).toBe(true);
    expect(
      isTransientAuthFailure(
        wrapped(new AuthApiError("upstream", 503, undefined))
      )
    ).toBe(true);
    expect(
      isTransientAuthFailure(
        wrapped(new AuthApiError("slow down", 429, undefined))
      )
    ).toBe(true);
    expect(
      isTransientAuthFailure(wrapped(new AuthUnknownError("bad gateway", null)))
    ).toBe(true);
  });

  it("treats a rejected refresh token as the end of the session", () => {
    expect(
      isTransientAuthFailure(
        wrapped(new AuthApiError("Invalid Refresh Token", 400, undefined))
      )
    ).toBe(false);
  });

  it("does not call a missing token transient", () => {
    // refreshAccessToken throws this itself, with no underlying cause.
    expect(isTransientAuthFailure(wrapped(null))).toBe(false);
  });
});
