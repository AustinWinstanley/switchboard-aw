-- A last line of defence behind the checks in bookingWrites.ts and creditLedger.ts.
-- Prisma cannot express either constraint, so they exist only here.
--
-- Overlaps are refused only for bookings that start on or after 2026-11-01 (UTC).
-- Correcting the Fernhill API bookings that were stored an hour late (SW-104)
-- leaves two overlapping pairs in September 2026, which are history and stay as
-- they are. The application still checks bookings on every date.
--
-- If a check below fails, nothing has been changed. Fix the rows it names, run
-- `prisma migrate resolve --rolled-back 20261230170000_booking_safety_constraints`
-- and deploy again.

-- Step 1: stop if existing rows already break the rules.
DO $$
DECLARE
  found INTEGER;
  examples TEXT;
BEGIN
  SELECT count(*), string_agg(a.id || ' and ' || b.id, ', ' ORDER BY a.start_time)
  INTO found, examples
  FROM bookings a
  JOIN bookings b
    ON b.resource_id = a.resource_id
    AND b.id > a.id
    AND b.start_time < a.end_time
    AND b.end_time > a.start_time
  WHERE a.status = 'confirmed' AND b.status = 'confirmed'
    AND a.start_time >= TIMESTAMP '2026-11-01' AND b.start_time >= TIMESTAMP '2026-11-01';
  IF found > 0 THEN
    RAISE EXCEPTION '% pair(s) of confirmed bookings overlap; cancel or move one of each: %', found, examples;
  END IF;

  SELECT count(*), string_agg(id || ' (' || credit_balance || ')', ', ' ORDER BY id)
  INTO found, examples
  FROM members
  WHERE credit_balance < 0;
  IF found > 0 THEN
    RAISE EXCEPTION '% member(s) have a negative credit balance; add an adjustment for each: %', found, examples;
  END IF;
END $$;

-- Step 2: lets a GiST index compare resource_id with "=".
CREATE EXTENSION IF NOT EXISTS btree_gist;

-- Step 3: '[)' includes the start but not the end, so back-to-back bookings are fine.
ALTER TABLE "bookings"
  ADD CONSTRAINT "bookings_no_confirmed_overlap"
  EXCLUDE USING gist (resource_id WITH =, tsrange(start_time, end_time, '[)') WITH &&)
  WHERE (status = 'confirmed' AND start_time >= TIMESTAMP '2026-11-01');

-- Step 4: a member can never owe credits.
ALTER TABLE "members"
  ADD CONSTRAINT "members_credit_balance_not_negative" CHECK (credit_balance >= 0);
