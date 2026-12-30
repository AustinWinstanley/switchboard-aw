-- SW-105: the lines, subtotal, tax and total of an invoice used to be rounded separately, so some
-- invoices do not add up. The stored line amounts are the truth; the right figures are worked out
-- from them in the same way as lib/invoiceTotals.ts.
--
-- * A paid invoice is immutable: no column of the invoice or its lines changes. A correcting entry
--   beside it says what the figures should have been.
-- * A draft or issued invoice is corrected, and its old figures are kept in the same table, because
--   an issued invoice may already have been sent.
--
-- Invoices that add up are not touched, nor are invoices without lines, which leave nothing to
-- calculate from.
--
-- If the check below fails, nothing has been changed. Settle the invoices it names, run
-- `prisma migrate resolve --rolled-back 20261230220000_correct_invoice_totals` and deploy again.

-- Step 1: a record of every correction. "invoice_changed" says which of the two cases it is; the
-- status cannot, because an issued invoice may be paid later. "invoice_id" becomes null if the
-- invoice is regenerated, so the old figures stay on record.
CREATE TABLE "invoice_corrections" (
    "id" TEXT NOT NULL,
    "tenant_id" TEXT NOT NULL,
    "invoice_id" TEXT,
    "invoice_number" TEXT NOT NULL,
    "number" TEXT NOT NULL,
    "invoice_changed" BOOLEAN NOT NULL,
    "currency" TEXT NOT NULL,
    "original_subtotal" DOUBLE PRECISION NOT NULL,
    "original_tax" DOUBLE PRECISION NOT NULL,
    "original_total" DOUBLE PRECISION NOT NULL,
    "corrected_subtotal" DOUBLE PRECISION NOT NULL,
    "corrected_tax" DOUBLE PRECISION NOT NULL,
    "corrected_total" DOUBLE PRECISION NOT NULL,
    "subtotal_difference" DOUBLE PRECISION NOT NULL,
    "tax_difference" DOUBLE PRECISION NOT NULL,
    "total_difference" DOUBLE PRECISION NOT NULL,
    "reason" TEXT NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "invoice_corrections_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "invoice_corrections_invoice_id_key" ON "invoice_corrections"("invoice_id");

CREATE UNIQUE INDEX "invoice_corrections_number_key" ON "invoice_corrections"("number");

CREATE INDEX "invoice_corrections_tenant_id_idx" ON "invoice_corrections"("tenant_id");

ALTER TABLE "invoice_corrections" ADD CONSTRAINT "invoice_corrections_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "invoice_corrections" ADD CONSTRAINT "invoice_corrections_invoice_id_fkey" FOREIGN KEY ("invoice_id") REFERENCES "invoices"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- Step 2: keep invoices from being paid or regenerated until this is finished.
LOCK TABLE "invoices", "invoice_line_items" IN SHARE ROW EXCLUSIVE MODE;

-- Step 3: find the invoices that are wrong, to the cent, and the right figures for them.
-- numeric, unlike double precision, holds half a cent exactly, so it always rounds up.
CREATE TEMPORARY TABLE wrong_invoices ON COMMIT DROP AS
WITH line_sums AS (
  SELECT invoice_id, count(*) AS line_count, sum(round(amount::numeric, 2)) AS subtotal
  FROM invoice_line_items
  GROUP BY invoice_id
),
correct AS (
  SELECT i.id, l.line_count, l.subtotal, round(l.subtotal * i.tax_rate::numeric, 2) AS tax
  FROM invoices i
  JOIN line_sums l ON l.invoice_id = i.id
),
differences AS (
  SELECT
    c.id, c.line_count, c.subtotal, c.tax, c.subtotal + c.tax AS total,
    c.subtotal - round(i.subtotal::numeric, 2) AS subtotal_difference,
    c.tax - round(i.tax::numeric, 2) AS tax_difference,
    c.subtotal + c.tax - round(i.total::numeric, 2) AS total_difference
  FROM correct c
  JOIN invoices i ON i.id = c.id
)
SELECT * FROM differences
WHERE subtotal_difference <> 0 OR tax_difference <> 0 OR total_difference <> 0;

-- Step 4: stop if an invoice is wrong by more than rounding can explain, which is less than a cent
-- a line plus two cents. Someone has to look at such an invoice.
DO $$
DECLARE
  found INTEGER;
  examples TEXT;
BEGIN
  SELECT count(*), string_agg(i.number, ', ' ORDER BY i.number)
  INTO found, examples
  FROM wrong_invoices w
  JOIN invoices i ON i.id = w.id
  WHERE greatest(abs(w.subtotal_difference), abs(w.tax_difference), abs(w.total_difference))
    > 0.01 * (w.line_count + 2);
  IF found > 0 THEN
    RAISE EXCEPTION '% invoice(s) differ from their lines by more than rounding explains; check them by hand: %', found, examples;
  END IF;
END $$;

-- Step 5: record the corrections.
INSERT INTO "invoice_corrections" (
  "id", "tenant_id", "invoice_id", "invoice_number", "number", "invoice_changed", "currency",
  "original_subtotal", "original_tax", "original_total",
  "corrected_subtotal", "corrected_tax", "corrected_total",
  "subtotal_difference", "tax_difference", "total_difference",
  "reason"
)
SELECT
  gen_random_uuid()::text, i.tenant_id, i.id, i.number, i.number || '-C1', i.status <> 'paid', i.currency,
  i.subtotal, i.tax, i.total,
  w.subtotal, w.tax, w.total,
  w.subtotal_difference, w.tax_difference, w.total_difference,
  'The subtotal, tax and total were rounded separately, so they did not add up exactly.'
FROM wrong_invoices w
JOIN invoices i ON i.id = w.id;

-- Step 6: correct the invoices that are not paid.
UPDATE invoices i
SET subtotal = w.subtotal, tax = w.tax, total = w.total
FROM wrong_invoices w
WHERE w.id = i.id AND i.status <> 'paid';
