-- The other member in a transfer. Existing rows have none.
ALTER TABLE "credit_ledger" ADD COLUMN "counterparty_id" TEXT;

-- AddForeignKey
ALTER TABLE "credit_ledger" ADD CONSTRAINT "credit_ledger_counterparty_id_fkey" FOREIGN KEY ("counterparty_id") REFERENCES "members"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
