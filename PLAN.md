# Plan

Quality comes before quantity: a smaller number of correct, tested and reviewable changes is better than finishing the backlog. Status and reasons are in [DECISIONS.md](DECISIONS.md).

## Order

Data safety first, then wrong data, then customer-facing work. CI (UP-5) runs alongside the first items.

| #   | ID     | Work                                                               |
| --- | ------ | ------------------------------------------------------------------ |
| 1   | UP-1   | Stop bookings leaking to other members and workspaces              |
| 2   | UP-2   | Transactional booking and credit writes, plus database constraints |
| 3   | SW-105 | Invoice totals correct to the cent                                 |
| 4   | SW-104 | Correct booking times, all year round                              |
| 5   | SW-102 | Enforce resource capacity                                          |
| 6   | SW-101 | Members can cancel their own bookings                              |
| 7   | SW-113 | Faster booking page                                                |
| 8   | SW-117 | Rate limit per public API key                                      |
| 9   | UP-3   | Protect the last owner                                             |
| 10  | SW-116 | Delete a member's personal data                                    |
| 11  | SW-106 | CSV export of bookings                                             |
| 12  | SW-107 | Member search with pagination                                      |

All twelve are done.

**Added when there was time:** SW-114 (send credits to another member), SW-110 (utilization report), and
more of the problems found along the way, listed under "Unplanned" in DECISIONS.md.

**Deferred:** SW-103, SW-108, SW-109, SW-111, SW-112, SW-115 and SW-118. DECISIONS.md gives the reasons.

## How we work

- The lead only orchestrates, reviews diffs and merges. Subagents write every change.
- Test-driven: a failing test first, then the change that makes it pass.
- Each agent has its own worktree and its own `TEST_DATABASE_URL`.
- One agent alone owns `bookingService.ts`.
- Pull requests are small, and a ticket may take more than one. Commit subjects carry the ticket id, such as `fix: [SW-105] ...`.
- Before merging, CI must pass, and the lead reviews the diff and runs the full test suite, lint and type check.
- Pull requests are squash-merged to `main` on the fork.
- Sensitive pull requests wait for the project owner's approval.
- Each change updates its row in DECISIONS.md in the same commit.

## Risks

| Risk                                                                            | What we do about it                                                     |
| ------------------------------------------------------------------------------- | ----------------------------------------------------------------------- |
| Real data already contains overlaps, which would block the constraint migration | Check for overlaps first and fail with a clear message                  |
| A stricter public API breaks partner integrations                               | Document the change, and ask the project owner before adding rules      |
| Migrations change financial data                                                | Check the SQL by hand, test against existing data, and ask for approval |
| Conflicts in `bookingService.ts` and `NewBookingPage.tsx`                       | One owner for the service; put work on the page in sequence             |

## Decisions

Product decisions and pushback on SW-115 are recorded in [DECISIONS.md](DECISIONS.md#product-decisions).
