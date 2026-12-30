# Decisions

## Summary

### What we built

11 of the 18 tickets are done; the other 7 are deferred, each with a reason. We also fixed the most serious problems found along the way: double-bookings, overspent credits, bookings readable by other members and workspaces, and a sign-in secret with a public default. Known risks that remain are marked in the tables below.

### How we built it

- **Plan first.** We read the docs and code, then agreed a prioritized plan. The project owner set the priorities and product rules.
- **Parallel work.** Claude Code agents wrote the changes, each with its own worktree and test database. Only one changed `bookingService.ts`.
- **Small steps.** Tests came first, and small pull requests were squash-merged.
- **Checks.** The coordinating Claude session reviewed the agents' diffs. GitHub Actions had to pass: lint, types, API tests and e2e, or only lint for docs. An automated Claude review adds an extra, optional layer.

### Why we decided what we did

- **Correctness and data safety first,** because new features on top of wrong bookings, credits or invoices spread the damage. Bugs customers had noticed came next, then features.
- **Fewer things, done well.** With limited time, we deferred work that was large, risky for core code, or that nothing else needed.
- **Rules in the database where possible,** because application checks alone fail when requests arrive together.
- **Financial history is kept, not rewritten.**
- **We pushed back** when a request broke a core rule (SW-115).

## Status key

The live record of what we are doing and why. [PLAN.md](PLAN.md) has the order and the way of working.

Each change updates its own row in the same commit as the work.

- **planned**: will be done, in the order in PLAN.md
- **deferred**: not now, with the reason; real risks also say when to do it
- **done** / **fixed**: merged to `main`

## Backlog

| ID | Status | Reason |
| --- | --- | --- |
| SW-101 | done | Members emailed the front desk for every cancellation; they can now cancel their own bookings, refunded by the workspace's policy. |
| SW-102 | done | Fire-safety complaint; every way of making or editing a booking now refuses more attendees than the resource's capacity. |
| SW-103 | deferred | Teams with a standing meeting book the same room by hand every week. **Deferred:** it adds partial success to the core booking code, where up to 12 bookings each succeed or fail on their own, and that code was only just made safe for simultaneous requests. |
| SW-104 | done | The public API read local times as UTC, so summer bookings were an hour late. Times are now converted, and past bookings corrected with their original times kept. |
| SW-105 | done | Issued invoices did not add up. New ones are built from rounded lines; unpaid ones were corrected, and paid ones keep their figures with a correcting entry beside them. |
| SW-106 | done | Admins needed bookings in a spreadsheet; added a CSV export by local start date, with all statuses. |
| SW-107 | done | The Members page loaded everyone, which does not suit 2,000+ members; search, sorting and paging now happen on the server. |
| SW-108 | deferred | Popular rooms fill up, and members have no way to queue. **Deferred:** every cancellation would have to charge and book someone else as part of the same change, so a mistake costs members credits; the cancellation rules it builds on are new and should settle first. |
| SW-109 | deferred | Owners cannot see who changed what. **Deferred:** it is valuable, but touches every admin action, and a log with gaps would mislead. Until then, credit changes, bookings and new API keys record who made them, but changes to settings, resources and roles do not. |
| SW-110 | done | Managers could not see which rooms earn their keep; admins now have a weekly report of booked opening hours. Past weeks use today's opening hours, because earlier ones are not kept. |
| SW-111 | deferred | Southbank wants two sites in one workspace. **Deferred:** it needs a migration of every resource and changes to resource pages throughout, for one customer whose second site is not open yet. |
| SW-112 | deferred | Partners have to poll for bookings. **Deferred:** retries need deliveries to be stored and sent in the background, which the application has no worker for, and sending to addresses that customers choose needs protection against reaching our own network. |
| SW-113 | done | The complaint was vague, so we measured and read it as the wait for free slots on New booking. The API no longer reads a resource's whole history, and the page asks for a week once instead of seven times without jumping as it loads. |
| SW-114 | done | Pooling credits took an admin two manual adjustments; members can now send credits to each other. |
| SW-115 | deferred | Sales want to double-book the Atrium for a VIP client. **Deferred:** it breaks the rule that confirmed bookings never overlap, which the database now enforces; see [Pushback](#pushback). |
| SW-116 | done | A legal privacy request that must leave financial history unchanged. Personal data is erased in place, from the member drawer or the API. |
| SW-117 | done | A runaway partner integration has already flooded the API once; a sliding window in Postgres holds each key to 60 a minute on every instance. |
| SW-118 | deferred | Members who work late want a dark theme. **Deferred:** colours are set directly in about 40 files, so every page would need changing and checking, for comfort rather than a fault. |

## Unplanned

Found outside the backlog.

| ID | Status | Finding |
| --- | --- | --- |
| UP-1 | fixed | `GET /api/bookings/:id` leaked bookings to other members and workspaces; it now checks both. |
| UP-2 | fixed | Parallel requests could double-book, overspend and refund twice; writes are now transactional, with database constraints behind them. |
| UP-3 | fixed | An admin could deactivate the last owner, and two owners could demote each other at the same time; only owners can change owners now, one change at a time. |
| UP-4 | done | There was no plan or decision log; added PLAN.md and this file. |
| UP-5 | fixed | There was no CI; GitHub Actions now runs lint, formatting, type checks, API tests and e2e on every pull request, or only lint and formatting for changes to docs or the Claude workflows. |
| UP-6 | deferred | Tokens stay valid after a password change. **Deferred, a real risk:** a stolen session keeps working for up to 12 hours by default, and ending it needs sessions that can be revoked. Do it before handling sensitive customers, or at the first report of a stolen account; until then, deactivating the member blocks access at once. |
| UP-7 | fixed | The JWT secret fell back to a public default in production, so anyone could forge a session; the API now refuses to start without a private one. |
| UP-8 | fixed | Login attempts were not throttled. 10 failures for one address in 15 minutes now block it until the 15 minutes are over. Accepted risk: someone can lock another person out this way. |
| UP-9 | deferred | The welcome email contains the plaintext password. **Deferred, a real risk:** anyone who can read the mailbox can sign in until the member changes it, and fixing it needs a "set your password" page with links that expire. Do it before the next workspace adds its members. |
| UP-10 | fixed | Regenerating an invoice deleted before creating, with no transaction. It is now atomic and can never replace a paid invoice. |
| UP-11 | deferred | Regenerating an issued invoice applies current rates, not the rates at the time. **Deferred, a real risk:** after a price change it would bill the wrong amount, and fixing it needs rates stored with the dates they applied. Do it before any workspace changes its prices; until then, do not regenerate invoices from before a change. |
| UP-12 | fixed | The monthly invoice job, run at 00:00 UTC on the 1st, billed New York a month late. It now invoices each workspace once its own month has ended, and has to be scheduled hourly. |
| UP-13 | fixed | The booking route had its own 8-hour maximum, ignoring a higher workspace setting; the workspace setting now decides. |
| UP-14 | fixed | `GET /api/bookings` ignored its `resourceId` filter; the route now passes it on. |
| UP-15 | fixed | The README listed routes and parameters that do not exist, and left out others that do; it now matches the registered routes. |
| UP-16 | fixed | Several kinds of bad input returned 500; they now get a 400. Calendar dates at the end of year 9999 still return 500. |
| UP-17 | fixed | The calendar gave every member the names, titles and attendee counts of everyone's bookings; other people's now show only as "Booked". |
| UP-18 | deferred | Edit is offered on past bookings. **Deferred:** it only leads to a clear refusal, because the API does not let members change past bookings. |
| UP-19 | deferred | The API uses two competing error formats. **Deferred:** the web app reads both, and changing either could break partners who read the public API's errors, so it belongs in a new version of that API. |
| UP-20 | deferred | Unused code remains, such as `lib/icsExport.ts`. **Deferred:** nothing uses it, so it affects nobody, and removing it would only add to the changes to review. |
| UP-21 | fixed | When two requests generated a month's first invoice at the same time, the second got a 500; it now gets a 409, which the monthly job relies on. |
| UP-22 | deferred | Invoice numbers are unique across workspaces, so two workspaces with the same prefix cannot both invoice a month. **Deferred:** the three seeded workspaces have different prefixes, and the app has no way to change one. Do it, or make prefixes unique, before new workspaces are added. |
| UP-23 | deferred | The invoice page rounds the tax rate to two decimals, so 8.875% is not shown exactly. **Deferred:** only the label is rounded, and the tax itself is worked out from the exact rate. |
| UP-24 | fixed | Creating a member saved the opening balance and its credit history separately, so a failure could leave them different; simultaneous duplicate emails also got a 500 instead of a 409. |
| UP-26 | fixed | When the database was too busy to start a transaction, requests got a 500; they now wait longer and then get a 503 with `Retry-After`. |
| UP-25 | fixed | A member deactivated, or a resource closed or repriced, while a booking was in progress was still booked at the old values; both are now locked and read again. |
| UP-27 | deferred | Drop `bookings.api_times_utc`. **Deferred:** it is still what tells corrected bookings from uncorrected ones, so it has to stay until the SW-104 correction is deployed everywhere and no server from before the fix is running. |
| UP-28 | fixed | When Postgres itself had no connections left, requests still got a 500; they now get the same 503 as UP-26. |
| UP-29 | fixed | Member searches and refused emails put names and addresses in the server logs, where deleting a member (SW-116) cannot reach them; both are now redacted. |
| UP-30 | fixed | Admins could still put text on a deleted member's past bookings, and an edit made during the deletion could bring erased text back. Both are now refused, as are edits to a booking that was just cancelled. |
| UP-31 | fixed | Coding agents had no instructions in the repository, so easy mistakes had to be explained each time; added AGENTS.md, with a CLAUDE.md that points to it. |
| UP-32 | deferred | If a member is deleted while a booking email is being sent, their address could be written to `email_log` after the deletion cleared it. **Deferred, a real risk:** personal data would outlive a privacy deletion, but the gap is a moment long, was found by reading and has not been reproduced. Fix it before the next real deletion request; until then, check `email_log` after each deletion. |
| UP-33 | deferred | The automated Claude review of pull requests has no prompt written for this project. **Deferred:** the project owner chose to focus on the backlog, so it runs with its default prompt as an extra check; every pull request is still reviewed separately and has to pass CI. |
| UP-34 | deferred | The time zone label on the calendar, New booking and All bookings pages always uses today's date, so summer weeks viewed in winter say EST instead of EDT. **Deferred:** only the label is wrong, not the times, and each page needs its own answer, because a list of bookings can cover both. |
| UP-35 | deferred | The cancel-booking e2e test fails when the suite is run many times against one database, because its new booking lands on page 2 of My bookings. **Deferred:** CI always starts with a fresh database, and locally `make reset` clears it, so it cannot hide or cause a fault in the app. |
| UP-36 | deferred | Late in the work, full local runs of the API tests sometimes had one failure, "Can't reach database server at localhost:5432", three times in all, in tests that send many requests at once. The cause is unknown; the connection to the local Postgres container is a suspect, but unproven. **Deferred:** it has only been seen on one development machine, also without the change being tested, and a rerun passes. Look into it if it appears in CI or on another machine. |

## Product decisions

1. **Paid invoices are immutable; mistakes get a correcting entry (SW-105).** The owner's rule, 30 December 2026: "pending invoices can be corrected, but paid invoices are immutable and should be kept with a correcting entry." A paid invoice has to keep matching the customer's copy and their payment, so it never changes, and a separate entry with its own reference records the original and corrected figures. Unpaid invoices, draft or issued, are corrected directly and their old figures kept. Nothing is charged, refunded or emailed automatically. People are assumed to have no access to the production database, so the application enforces this and there is no database trigger.
2. **Past Fernhill API bookings are corrected (SW-104).** 59 were stored an hour late and have been shifted, with their original times kept. This created 2 historical overlaps in September 2026, so the overlap constraint covers only later bookings.
3. **Public API times are converted to UTC on input (SW-104).** Values without an offset are workspace-local; `Z` or an explicit offset is honoured. We keep timestamp columns rather than `BIGINT` epoch: storage was already UTC, and the bug was in reading the input.
4. **Deleted members (SW-116).** Remaining credits are frozen. Text typed by people is cleared, because it can contain personal data: booking titles, notes and cancellation reasons, notes on credit changes, and the other member's copy of a transfer note. Amounts, dates and types stay. Nobody can delete themselves, and a deletion is refused until the workspace's contact email no longer belongs to the member, because invoices are sent there.
5. **Rate limits are counted in Postgres, not Redis (SW-117).** Counts are shared across API instances without adding a service.
6. **The public API follows the web app's booking rules (SW-104).** It ignored opening hours and the workspace's maximum length, and had its own 12-hour limit.
7. **Members see other people's bookings only as "Booked" (UP-17).** The owner's choice, 30 December 2026: names and titles can reveal private matters, and availability already hides them. Admins and owners still see everything. A setting for each workspace could be added later.
8. **Failed sign-ins are limited per email address, not per IP address (UP-8).** We don't know the proxy setup, so an IP limit could block everyone behind one proxy. The cost is that someone who knows an address can keep its owner from signing in, for up to 15 minutes per 10 wrong guesses. People already signed in are not affected. Only a keyed hash of the address is stored.

## Pushback

- **SW-115, VIP override: deferred, not declined.** It breaks the README rule that confirmed bookings on a resource never overlap, and leaves two clients with one room. Admins can already cancel the existing booking with a full refund and rebook the room for the VIP client.
