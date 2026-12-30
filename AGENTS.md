# Working on Switchboard

Read [README.md](README.md) for setup, seed data, how the product works and the API, and
[DECISIONS.md](DECISIONS.md) for ticket status and product decisions. This file covers what is easy to
get wrong.

## Checks

Run these before every push. Commands run from the repository root.

```sh
pnpm lint
pnpm format:check
pnpm typecheck      # after a schema change: pnpm --filter @switchboard/api db:generate
pnpm test           # one file: pnpm test test/bookings.test.ts
pnpm e2e            # needs the running stack with seed data; set WEB_URL if it is not on port 5173
```

- **The API tests empty every table in their database.** Give each worktree its own database by setting
  `TEST_DATABASE_URL`; it is created on first use. Never point it at a database you want to keep.
- When suites run side by side, add `?connection_limit=15` to each URL. Otherwise Postgres can run out of
  connections, and tests fail for no visible reason.

## Rules in the code

- **Locks:** transactions lock rows in one fixed order. It is documented at the top of
  `apps/api/src/services/bookingWrites.ts`; follow it, or requests can deadlock.
- **Credits:** change a balance only through `applyCredits` in `services/creditLedger.ts`, which also writes
  the ledger row.
- **Invoice money:** calculate it with `calculateInvoiceTotals` in `lib/invoiceTotals.ts`. Do not round
  anywhere else.
- **Paid invoices never change.** A mistake gets a correcting entry instead.
- **Public API times:** read them with `parseApiTime` in `lib/apiTime.ts`, never `new Date(value)`. The
  database stores UTC.
- **Migrations:** each needs a unique timestamp later than every existing one. Test it on existing data as
  well as an empty database.
- **Existing records:** a migration or script that changes real data needs the project owner's approval
  before it is merged.

## Commits and pull requests

- Write a failing test first, and keep each pull request to one small unit of work.
- Use Conventional Commits with the ticket id: `fix: [SW-105] round invoice totals from line amounts`. Work
  outside the backlog gets a `UP-` id under "Unplanned" in DECISIONS.md.
- Use `docs:` or `ci:` for changes that do not affect the build. CI skips its test suites based on the
  changed files, not the prefix.
- Update the ticket's row in DECISIONS.md in the same commit as the work.
- Pull requests are squash-merged.
- Do not use `git stash` when working in several worktrees. They share one stash list, so you can pick up
  someone else's work.
