-- On its own because Postgres cannot use a new enum value in the transaction that adds it.
ALTER TYPE "LedgerType" ADD VALUE 'transfer';
