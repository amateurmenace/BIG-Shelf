-- BIG: kiosk promos can carry the event's hours ("7 – 9 PM"), not just its day.
-- Wall-clock "HH:mm" strings, nullable: existing promos simply show no time.
-- Additive columns on an existing table, so RLS (already enabled) is unchanged.
ALTER TABLE "KioskPromo"
  ADD COLUMN "eventStartTime" TEXT,
  ADD COLUMN "eventEndTime" TEXT;
