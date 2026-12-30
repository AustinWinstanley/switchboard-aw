# Decisions

The live record of what we are doing and why. [PLAN.md](PLAN.md) has the order and the way of working.

Each change updates its own row in the same commit as the work.

- **planned**: will be done, in the order in PLAN.md
- **stretch**: done only if the planned work is finished to a good standard
- **deferred**: not now; stays in the backlog
- **done** / **fixed**: merged to `main`

## Backlog

| ID | Status | Reason |
| --- | --- | --- |
| SW-101 | done | Members emailed the front desk for every cancellation; they can now cancel their own bookings, refunded by the workspace's policy. |
| SW-102 | done | Fire-safety complaint; every way of making or editing a booking now refuses more attendees than the resource's capacity. |
| SW-103 | stretch | Useful, but builds on booking rules that must be correct first. |
| SW-104 | done | The public API read local times as UTC, so summer bookings were an hour late. Times are now converted, and past bookings corrected with their original times kept. |
| SW-105 | done | Issued invoices did not add up. New ones are built from rounded lines; unpaid ones were corrected, and paid ones keep their figures with a correcting entry beside them. |
| SW-106 | done | Admins needed bookings in a spreadsheet; added a CSV export by local start date, with all statuses. |
| SW-107 | done | The Members page loaded everyone, which does not suit 2,000+ members; search, sorting and paging now happen on the server. |
| SW-108 | deferred | Large, and relies on cancellation and safe concurrent booking being settled first. |
| SW-109 | stretch | Valuable to owners, but touches every admin action. |
| SW-110 | done | Managers could not see which rooms earn their keep; admins now have a weekly report of booked opening hours. Past weeks use today's opening hours, because earlier ones are not kept. |
| SW-111 | deferred | Large schema and data migration that no other ticket depends on. |
| SW-112 | deferred | Large; needs reliable background delivery and retries. |
| SW-113 | done | The complaint was vague, so we measured and read it as the wait for free slots on New booking. The API no longer reads a resource's whole history, and the page asks for a week once instead of seven times without jumping as it loads. |
| SW-114 | done | Pooling credits took an admin two manual adjustments; members can now send credits to each other. |
| SW-115 | deferred | Breaks the rule that confirmed bookings never overlap; see [Pushback](#pushback). |
| SW-116 | done | A legal privacy request that must leave financial history unchanged. Personal data is erased in place, from the member drawer or the API. |
| SW-117 | done | A runaway partner integration has already flooded the API once; a sliding window in Postgres holds each key to 60 a minute on every instance. |
| SW-118 | deferred | Large for its value: touches 37 files. |

## Unplanned

Found outside the backlog.

| ID | Status | Finding |
| --- | --- | --- |
| UP-1 | fixed | `GET /api/bookings/:id` leaked bookings to other members and workspaces; it now checks both. |
| UP-2 | fixed | Parallel requests could double-book, overspend and refund twice; writes are now transactional, with database constraints behind them. |
| UP-3 | fixed | An admin could deactivate the last owner, and two owners could demote each other at the same time; only owners can change owners now, one change at a time. |
| UP-4 | done | There was no plan or decision log; added PLAN.md and this file. |
| UP-5 | fixed | There was no CI; GitHub Actions now runs lint, formatting, type checks, API tests and e2e on every pull request, or only lint and formatting for changes to docs or the Claude workflows. |
| UP-6 | deferred | Tokens stay valid after a password change. |
| UP-7 | fixed | The JWT secret fell back to a public default in production, so anyone could forge a session; the API now refuses to start without a private one. |
| UP-8 | fixed | Login attempts were not throttled. 10 failures for one address in 15 minutes now block it until the 15 minutes are over. Accepted risk: someone can lock another person out this way. |
| UP-9 | deferred | The welcome email contains the plaintext password. |
| UP-10 | fixed | Regenerating an invoice deleted before creating, with no transaction. It is now atomic and can never replace a paid invoice. |
| UP-11 | deferred | Regenerating an issued invoice applies current rates, not the rates at the time. |
| UP-12 | fixed | The monthly invoice job, run at 00:00 UTC on the 1st, billed New York a month late. It now invoices each workspace once its own month has ended, and has to be scheduled hourly. |
| UP-13 | fixed | The booking route had its own 8-hour maximum, ignoring a higher workspace setting; the workspace setting now decides. |
| UP-14 | fixed | `GET /api/bookings` ignored its `resourceId` filter; the route now passes it on. |
| UP-15 | fixed | The README listed routes and parameters that do not exist, and left out others that do; it now matches the registered routes. |
| UP-16 | fixed | Several kinds of bad input returned 500; they now get a 400. Calendar dates at the end of year 9999 still return 500. |
| UP-17 | fixed | The calendar gave every member the names, titles and attendee counts of everyone's bookings; other people's now show only as "Booked". |
| UP-18 | deferred | Edit is offered on past bookings. |
| UP-19 | deferred | The API uses two competing error formats. |
| UP-20 | deferred | Unused code remains, such as `lib/icsExport.ts`. |
| UP-21 | fixed | When two requests generated a month's first invoice at the same time, the second got a 500; it now gets a 409, which the monthly job relies on. |
| UP-22 | deferred | Invoice numbers are unique across workspaces, so two workspaces with the same prefix cannot both invoice a month. |
| UP-23 | deferred | The invoice page rounds the tax rate to two decimals, so 8.875% is not shown exactly. |
| UP-24 | fixed | Creating a member saved the opening balance and its credit history separately, so a failure could leave them different; simultaneous duplicate emails also got a 500 instead of a 409. |
| UP-26 | fixed | When the database was too busy to start a transaction, requests got a 500; they now wait longer and then get a 503 with `Retry-After`. |
| UP-25 | fixed | A member deactivated, or a resource closed or repriced, while a booking was in progress was still booked at the old values; both are now locked and read again. |
| UP-27 | deferred | Drop `bookings.api_times_utc` once the SW-104 correction has been deployed everywhere and no server from before the fix is running. |
| UP-28 | fixed | When Postgres itself had no connections left, requests still got a 500; they now get the same 503 as UP-26. |
| UP-29 | fixed | Member searches and refused emails put names and addresses in the server logs, where deleting a member (SW-116) cannot reach them; both are now redacted. |
| UP-30 | fixed | Admins could still put text on a deleted member's past bookings, and an edit made during the deletion could bring erased text back. Both are now refused, as are edits to a booking that was just cancelled. |
| UP-31 | fixed | Coding agents had no instructions in the repository, so easy mistakes had to be explained each time; added AGENTS.md, with a CLAUDE.md that points to it. |
| UP-32 | deferred | If a member is deleted while a booking email is being sent, their address could be written to `email_log` after the deletion cleared it. Found by reading, not reproduced. |

## Product decisions

1. **Paid invoices are immutable; mistakes get a correcting entry (SW-105).** The owner's rule, 30 December 2026: "pending invoices can be corrected, but paid invoices are immutable and should be kept with a correcting entry." A paid invoice is the record of what the customer was billed and paid, so it must keep matching their copy and their payment. The entry has its own reference, the original and corrected figures and the differences. Draft and issued invoices are corrected directly and their old figures kept, because an issued invoice may already have been sent. Stored line amounts are the truth. Nothing is charged, refunded or emailed automatically. The application is what keeps paid invoices immutable: there is no database trigger, and we assume nobody edits the production database by hand. In the seeded data, 5 paid invoices get an entry and 1 issued invoice (FHS-202610) is corrected. This replaces the earlier plan to change paid invoices in place.
2. **Past Fernhill API bookings are corrected (SW-104).** 59 were stored an hour late and will be shifted. This creates 2 historical overlaps in September 2026, so the overlap constraint covers only later bookings.
3. **Public API times are converted to UTC on input (SW-104).** Values without an offset are workspace-local; `Z` or an explicit offset is honoured. We keep timestamp columns rather than `BIGINT` epoch: storage was already UTC, and the bug was in reading the input.
4. **Deleted members (SW-116).** Remaining credits are frozen. Text typed by people is cleared, because it can contain personal data: booking titles, notes and cancellation reasons, notes on credit changes, and the other member's copy of a transfer note. Amounts, dates and types stay. Nobody can delete themselves, and a deletion is refused until the workspace's contact email no longer belongs to the member, because invoices are sent there.
5. **Rate limits are counted in Postgres, not Redis (SW-117).** Counts are shared across API instances without adding a service.
6. **The public API follows the web app's booking rules (SW-104).** It ignored opening hours and the workspace's maximum length, and had its own 12-hour limit.
7. **Members see other people's bookings only as "Booked" (UP-17).** The owner's choice, 30 December 2026: names and titles can reveal private matters, and availability already hides them. Admins and owners still see everything. A setting for each workspace could be added later.
8. **Failed sign-ins are limited per email address, not per IP address (UP-8).** We don't know the proxy setup, so an IP limit could block everyone behind one proxy. The cost is that someone who knows an address can keep its owner from signing in, for up to 15 minutes per 10 wrong guesses. People already signed in are not affected. Only a keyed hash of the address is stored.

## Pushback

- **SW-115, VIP override: deferred, not declined.** It breaks the README rule that confirmed bookings on a resource never overlap, and leaves two clients with one room. Admins can already cancel the existing booking with a full refund and rebook the room for the VIP client.
