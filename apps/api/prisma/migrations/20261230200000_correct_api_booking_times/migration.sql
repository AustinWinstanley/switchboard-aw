-- SW-104: public API bookings used to have their workspace-local times stored as if
-- they were UTC. This moves them to the time that was asked for. Only the times
-- change: credits, status and length stay the same.
--
-- Bookings marked api_times_utc were stored correctly and are never touched. The
-- original times are kept in booking_time_corrections.
--
-- If a check below fails, nothing has been changed. Settle the bookings it names,
-- run `prisma migrate resolve --rolled-back 20261230200000_correct_api_booking_times`
-- and deploy again.

-- Step 1: a record of every booking that is moved, with its original times.
CREATE TABLE "booking_time_corrections" (
    "booking_id" TEXT NOT NULL,
    "original_start_time" TIMESTAMP(3) NOT NULL,
    "original_end_time" TIMESTAMP(3) NOT NULL,
    "corrected_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "booking_time_corrections_pkey" PRIMARY KEY ("booking_id"),
    CONSTRAINT "booking_time_corrections_booking_id_fkey" FOREIGN KEY ("booking_id")
      REFERENCES "bookings"("id") ON DELETE CASCADE ON UPDATE CASCADE
);

-- Step 2: keep bookings from changing until this is finished.
LOCK TABLE "bookings" IN SHARE ROW EXCLUSIVE MODE;

-- Step 3: work out the right start for each booking.
-- When the clocks go back, Postgres reads a repeated local time as the second one.
-- The API uses the first, an hour earlier, if that shows the same local time.
CREATE TEMPORARY TABLE corrected ON COMMIT DROP AS
SELECT
  id,
  CASE
    WHEN (converted - INTERVAL '1 hour') AT TIME ZONE 'UTC' AT TIME ZONE timezone = start_time
    THEN converted - INTERVAL '1 hour'
    ELSE converted
  END AS new_start
FROM (
  SELECT b.id, b.start_time, t.timezone,
    b.start_time AT TIME ZONE t.timezone AT TIME ZONE 'UTC' AS converted
  FROM bookings b
  JOIN tenants t ON t.id = b.tenant_id
  WHERE b.source = 'api' AND NOT b.api_times_utc
) wrong;

-- Step 4: stop if a move would break the overlap constraint or an issued invoice.
DO $$
DECLARE
  found INTEGER;
  examples TEXT;
BEGIN
  WITH after AS (
    SELECT b.id, b.resource_id,
      COALESCE(c.new_start, b.start_time) AS start_time,
      COALESCE(c.new_start, b.start_time) + (b.end_time - b.start_time) AS end_time,
      c.new_start IS NOT NULL AND c.new_start <> b.start_time AS moved
    FROM bookings b
    LEFT JOIN corrected c ON c.id = b.id
    WHERE b.status = 'confirmed'
  )
  SELECT count(*), string_agg(a.id || ' and ' || b.id, ', ' ORDER BY a.start_time)
  INTO found, examples
  FROM after a
  JOIN after b
    ON b.resource_id = a.resource_id
    AND b.start_time < a.end_time
    AND b.end_time > a.start_time
    AND (NOT b.moved OR b.id > a.id)
  WHERE a.moved AND a.id <> b.id
    AND a.start_time >= TIMESTAMP '2026-11-01' AND b.start_time >= TIMESTAMP '2026-11-01';
  IF found > 0 THEN
    RAISE EXCEPTION '% pair(s) of confirmed bookings would overlap; cancel one of each: %', found, examples;
  END IF;

  WITH months AS (
    SELECT b.id, b.tenant_id,
      date_trunc('month', b.start_time AT TIME ZONE 'UTC' AT TIME ZONE t.timezone)::date AS before,
      date_trunc('month', c.new_start AT TIME ZONE 'UTC' AT TIME ZONE t.timezone)::date AS after
    FROM corrected c
    JOIN bookings b ON b.id = c.id
    JOIN tenants t ON t.id = b.tenant_id
    WHERE b.status = 'confirmed'
  )
  SELECT count(*), string_agg(m.id, ', ' ORDER BY m.id)
  INTO found, examples
  FROM months m
  WHERE m.before <> m.after
    AND EXISTS (
      SELECT 1 FROM invoices i
      WHERE i.tenant_id = m.tenant_id AND i.period_start IN (m.before, m.after)
    );
  IF found > 0 THEN
    RAISE EXCEPTION '% booking(s) would move to another month that has been invoiced; decide how to correct the invoices first: %', found, examples;
  END IF;
END $$;

-- Step 5: record the original times.
INSERT INTO "booking_time_corrections" ("booking_id", "original_start_time", "original_end_time")
SELECT b.id, b.start_time, b.end_time
FROM bookings b
JOIN corrected c ON c.id = b.id
WHERE c.new_start <> b.start_time;

-- Step 6: the constraint is checked row by row, so moving one booking into a slot that
-- its neighbour has yet to leave would fail. It is put back below.
ALTER TABLE "bookings" DROP CONSTRAINT "bookings_no_confirmed_overlap";

-- Step 7: move the bookings and mark them as correct.
UPDATE bookings b
SET start_time = c.new_start,
    end_time = c.new_start + (b.end_time - b.start_time),
    api_times_utc = true
FROM corrected c
WHERE c.id = b.id;

-- Step 8: the same constraint as in 20261230170000_booking_safety_constraints.
ALTER TABLE "bookings"
  ADD CONSTRAINT "bookings_no_confirmed_overlap"
  EXCLUDE USING gist (resource_id WITH =, tsrange(start_time, end_time, '[)') WITH &&)
  WHERE (status = 'confirmed' AND start_time >= TIMESTAMP '2026-11-01');
