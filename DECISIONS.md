# Decisions

The live record of what we are doing and why. [PLAN.md](PLAN.md) has the order and the way of working.

Each change updates its own row in the same commit as the work.

- **planned**: will be done, in the order in PLAN.md
- **stretch**: done only if the planned work is finished to a good standard
- **deferred**: not now; stays in the backlog
- **done** / **fixed**: merged to `main`

## Backlog

| ID     | Status   | Reason                                                                                               |
| ------ | -------- | ---------------------------------------------------------------------------------------------------- |
| SW-101 | planned  | Members email the front desk for every cancellation; needs the transactional writes from UP-2 first. |
| SW-102 | planned  | Fire-safety complaint; must hold for every way of making or editing a booking.                       |
| SW-103 | stretch  | Useful, but builds on booking rules that must be correct first.                                      |
| SW-104 | planned  | Public API reads local times as UTC, so bookings are an hour late during British Summer Time.        |
| SW-105 | planned  | Issued invoices do not add up; customers' finance teams have noticed.                                |
| SW-106 | planned  | Self-contained reporting need with clear criteria.                                                   |
| SW-107 | planned  | The Members page loads everyone, which will not suit workspaces with 2,000+ members.                 |
| SW-108 | deferred | Large, and relies on cancellation and safe concurrent booking being settled first.                   |
| SW-109 | stretch  | Valuable to owners, but touches every admin action.                                                  |
| SW-110 | stretch  | Reporting only; nothing is wrong or blocked without it.                                              |
| SW-111 | deferred | Large schema and data migration that no other ticket depends on.                                     |
| SW-112 | deferred | Large; needs reliable background delivery and retries.                                               |
| SW-113 | planned  | A customer complaint about the main workflow; measure first, then fix the cause.                     |
| SW-114 | stretch  | Admins have a workaround; needs the credit locking from UP-2.                                        |
| SW-115 | deferred | Breaks the rule that confirmed bookings never overlap; see [Pushback](#pushback).                    |
| SW-116 | planned  | A legal privacy request that must leave financial history unchanged.                                 |
| SW-117 | planned  | A runaway partner integration has already flooded the API once.                                      |
| SW-118 | deferred | Large for its value: touches 37 files.                                                               |

## Unplanned

Found outside the backlog.

| ID    | Status   | Finding                                                                                           |
| ----- | -------- | ------------------------------------------------------------------------------------------------- |
| UP-1  | planned  | `GET /api/bookings/:id` has no workspace or ownership check, so it leaks other people's bookings. |
| UP-2  | planned  | Parallel requests can double-book a resource, overspend credits and refund twice.                 |
| UP-3  | planned  | An admin can deactivate the last owner, and two owners can demote each other at the same time.    |
| UP-4  | done     | There was no plan or decision log; added PLAN.md and this file.                                   |
| UP-5  | planned  | There is no CI, so nothing checks a pull request before it merges.                                |
| UP-6  | deferred | Tokens stay valid after a password change.                                                        |
| UP-7  | deferred | The JWT secret falls back to a public default in production.                                      |
| UP-8  | deferred | Login attempts are not throttled.                                                                 |
| UP-9  | deferred | The welcome email contains the plaintext password.                                                |
| UP-10 | planned  | Regenerating an invoice deletes before creating, with no transaction; to be handled with SW-105.  |
| UP-11 | deferred | Regenerating an issued invoice applies current rates, not the rates at the time.                  |
| UP-12 | deferred | The monthly invoice job runs at 00:00 UTC on the 1st, which bills New York a month late.          |
| UP-13 | planned  | The booking route hard-codes an 8-hour maximum, ignoring a higher workspace setting; with SW-104. |
| UP-14 | deferred | The documented `GET /api/bookings?resourceId=` filter is ignored.                                 |
| UP-15 | deferred | The README lists routes that do not exist.                                                        |
| UP-16 | deferred | Several kinds of bad input return 500 instead of a 4xx error.                                     |
| UP-17 | deferred | The calendar shows member names and booking titles to all members.                                |
| UP-18 | deferred | Edit is offered on past bookings.                                                                 |
| UP-19 | deferred | The API uses two competing error formats.                                                         |
| UP-20 | deferred | Unused code remains, such as `lib/icsExport.ts`.                                                  |

## Product decisions

1. **Paid invoices are corrected in place (SW-105).** Line amounts are the truth. Five totals rise: four by 1 cent and HPW-202609 by 2 cents. On HPW-202608 only the subtotal changes.
2. **Past Fernhill API bookings are corrected (SW-104).** 59 were stored an hour late and will be shifted. This creates 2 historical overlaps in September 2026, so the overlap constraint covers only later bookings.
3. **Public API times are converted to UTC on input (SW-104).** Values without an offset are workspace-local; `Z` or an explicit offset is honoured. We keep timestamp columns rather than `BIGINT` epoch: storage was already UTC, and the bug was in reading the input.
4. **Deleted members (SW-116).** Remaining credits are frozen. Titles and notes on past bookings are cleared, because they can contain personal data.
5. **Rate limits are counted in Postgres, not Redis (SW-117).** Counts are shared across API instances without adding a service.

**Pending review:** should the public API also enforce opening hours and the workspace's maximum booking length? Recommended, but it may break existing partners.

## Pushback

- **SW-115, VIP override: deferred, not declined.** It breaks the README rule that confirmed bookings on a resource never overlap, and leaves two clients with one room. Admins can already cancel the existing booking with a full refund and rebook the room for the VIP client.
