# Switchboard

Booking and billing for coworking spaces and studios. Each workspace (tenant) has members, bookable
resources (rooms, desks, equipment) and prepaid credits. Members spend credits to book; admins manage
members, credits and invoices.

```
apps/api         Fastify + Prisma API (Postgres 16)
apps/web         React + Vite front end
packages/shared  Types, validation schemas and helpers used by both
e2e              Playwright smoke tests
```

## Getting started

You need Docker and `make`. For tests, linting and editor support you also need Node 26 and
pnpm 10 (`npm install -g pnpm@10.26.0`). The dev container in `.devcontainer/` has all of it and
works in GitHub Codespaces and VS Code.

```sh
make up      # build and start db, api, web and mailpit; waits until everything is healthy
make reset   # drop the database, run migrations, load seed data
```

To run Prisma commands or the API outside Docker, copy `apps/api/.env.example` to `apps/api/.env`.

With `NODE_ENV=production` the API refuses to start unless `JWT_SECRET` is set to a private value.

Then open:

| What     | URL                                                               |
| -------- | ----------------------------------------------------------------- |
| Web app  | http://localhost:5173                                             |
| API      | http://localhost:3000/api                                         |
| Mailpit  | http://localhost:8025                                             |
| Postgres | `postgresql://switchboard:switchboard@localhost:5432/switchboard` |

The API and web containers mount `apps/*/src` and `packages/shared/src`, so edits reload without a
rebuild. File changes are picked up by polling, which works on every Docker setup; set
`USE_POLLING=false` before `make up` to use native file events instead. After changing dependencies or
the Prisma schema, run `make up` again.

### Make targets

| Target           | What it does                                                     |
| ---------------- | ---------------------------------------------------------------- |
| `make up`        | Build and start the stack                                        |
| `make down`      | Stop the stack                                                   |
| `make reset`     | Drop the database, re-run migrations, load the seed data         |
| `make test`      | API tests (Vitest + Supertest) against the `switchboard_test` db |
| `make e2e`       | Playwright smoke tests against the running stack                 |
| `make lint`      | ESLint                                                           |
| `make typecheck` | `tsc --noEmit` in every package                                  |
| `make logs`      | Tail the api and web logs                                        |

If the default ports clash with something else, set `API_PORT`, `WEB_PORT`, `DB_PORT`, `MAILPIT_PORT`
or `SMTP_PORT` before `make up`.

## Seed data

`make reset` loads the same data every time: three workspaces, about 60 members, 25 resources, 4,000
bookings between August 2026 and January 2027, and invoices for August to October 2026.

Every seeded account uses the password **`Switchboard123!`**.

| Workspace               | Timezone         | Owner                        | Admin                        | Member                        |
| ----------------------- | ---------------- | ---------------------------- | ---------------------------- | ----------------------------- |
| Harbor & Pine Workspace | America/New_York | owner@harborpine.example.com | admin@harborpine.example.com | member@harborpine.example.com |
| Fernhill Studios        | Europe/London    | owner@fernhill.example.com   | admin@fernhill.example.com   | member@fernhill.example.com   |
| Southbank Collective    | Australia/Sydney | owner@southbank.example.com  | admin@southbank.example.com  | member@southbank.example.com  |

Public API keys:

| Workspace               | Key                                    |
| ----------------------- | -------------------------------------- |
| Harbor & Pine Workspace | `sw_live_hpw_4f1c9a7e2b6d8035a1c4e7f9` |
| Harbor & Pine Workspace | `sw_live_hpw_b82e5d10c3f7496ea0d2c5b8` |
| Fernhill Studios        | `sw_live_fhs_7a3e0c9d5b1f4826e9c0a7d3` |
| Fernhill Studios        | `sw_live_fhs_e15b8f02d6a94c37b0e8f1a6` |
| Southbank Collective    | `sw_live_sbc_2d9f6a1c8e03b745f6a2d9c1` |
| Southbank Collective    | `sw_live_sbc_c40a7e3b9d15f862a7c3e0b4` |

## How it works

- **Roles.** `member`, `admin` and `owner`, per workspace. Admins manage resources, members, credits
  and invoices. Owners can also manage API keys. Only owners can edit or deactivate another owner, and a
  workspace always keeps at least one active owner.
- **Credits.** Every change to a member's credits is a row in `credit_ledger`. `members.credit_balance`
  is the running total and is updated whenever a ledger row is written. It can never go below zero.
- **Transfers.** Any member can send credits to another active member of their workspace. Each transfer
  writes two `transfer` rows, one per member, each pointing to the other member by `counterparty_id`.
- **Bookings.** A booking is `confirmed` or `cancelled`. Two confirmed bookings on the same resource
  must never overlap; the database also enforces this for bookings starting from November 2026.
  Bookings start and end on the hour or half hour and cost `hourly credit cost x hours`, rounded up
  to a whole credit.
- **Cancelling.** Members can cancel their own bookings until they start. With at least the workspace's
  cancellation window of notice (24 hours by default) they get every credit back; after that, a
  percentage (50% by default), rounded down. Admins can cancel any booking, always with a full refund.
- **Invoices.** After each month ends an invoice is generated per workspace: the platform
  subscription plus one line per resource for the hours booked that month, plus tax. Each line is
  rounded to a cent (half up), the subtotal is the sum of the rounded lines, tax is the subtotal times
  the tax rate rounded to a cent, and the total is subtotal plus tax.
- **Monthly invoice job.** `pnpm --filter @switchboard/api job:invoices` invoices each workspace for the
  month that ended last in its own timezone, and emails the contact. Nothing in this repository schedules
  it: **run it every hour** (cron `0 * * * *`), because months end at a different time in each timezone. It
  never replaces an invoice, and running it again or on several instances is safe. It catches up for three
  days after a month ends. After that it reports the month as `missed` and exits with code 1 until an
  admin generates the invoice.
- **Invoice corrections.** A paid invoice never changes. If one was wrong, a row in
  `invoice_corrections` beside it has its own reference, the original and corrected figures and the
  differences. Draft and issued invoices are corrected directly, and the same table keeps their old
  figures; `invoice_changed` says which of the two happened. Nothing is charged, refunded or emailed.
  The invoice pages show a paid invoice as issued, with its correction beside it.
- **Failed sign-ins.** After 10 failures for one email address in 15 minutes, `POST /api/auth/login`
  returns `429` with `Retry-After` until the 15 minutes are over, even for the right password. Unknown
  addresses are treated the same. Successful sign-ins are never counted.
- **Email.** Booking confirmations and other notices go to Mailpit in development.
- **Logs.** Request URLs are logged without the values that could be personal data, such as a member
  search, and mail errors without the address. New query parameters are hidden until they are listed in
  `apps/api/src/lib/logging.ts`.
- **Times.** The database stores UTC. Each workspace has a timezone and the UI always shows
  workspace-local time.

## API

All `/api` routes except login and health take `Authorization: Bearer <token>`. "Admin" below means
admins and owners.

Lists of bookings, members and emails are paged with `?page=&pageSize=` and return
`{ items, total, page, pageSize }`. A page has 20 items by default and at most 100.

### Auth

| Method | Path                        | Notes                                             |
| ------ | --------------------------- | ------------------------------------------------- |
| POST   | `/api/auth/login`           | `{ email, password }` → `{ token, user, tenant }` |
| GET    | `/api/auth/me`              | Current user and workspace                        |
| PATCH  | `/api/auth/me`              | Update name, phone, company                       |
| POST   | `/api/auth/change-password` | `{ currentPassword, newPassword }`                |

### Resources

| Method | Path                                   | Notes                                                                                                |
| ------ | -------------------------------------- | ---------------------------------------------------------------------------------------------------- |
| GET    | `/api/resources`                       | `?type=room\|desk\|equipment`. Admins can add `includeInactive=true`                                 |
| GET    | `/api/resources/:id`                   |                                                                                                      |
| POST   | `/api/resources`                       | Admin                                                                                                |
| PATCH  | `/api/resources/:id`                   | Admin                                                                                                |
| GET    | `/api/resources/:id/calendar`          | `?weekStart=YYYY-MM-DD`, bookings from Monday to Sunday; members see other people's only as "Booked" |
| GET    | `/api/resources/:id/availability`      | `?date=YYYY-MM-DD`, half-hour slots for a day                                                        |
| GET    | `/api/resources/:id/availability/week` | `?weekStart=YYYY-MM-DD`, the same for Monday to Sunday                                               |

### Bookings

| Method | Path                             | Notes                                                                                                    |
| ------ | -------------------------------- | -------------------------------------------------------------------------------------------------------- |
| GET    | `/api/bookings`                  | Own bookings. `?when=upcoming\|past\|all&status=confirmed\|cancelled&resourceId=`                        |
| POST   | `/api/bookings`                  | `{ resourceId, startTime, endTime, attendeeCount, title?, notes?, memberId? }`, times as UTC ISO strings |
| GET    | `/api/bookings/:id`              | Own bookings only; admins can read any in the workspace                                                  |
| PATCH  | `/api/bookings/:id`              | Title, notes, attendee count                                                                             |
| GET    | `/api/bookings/:id/cancellation` | What the member would get back by cancelling now                                                         |
| POST   | `/api/bookings/:id/cancel`       | Own bookings that have not started. Refunds by the workspace's cancellation policy                       |
| GET    | `/api/admin/bookings`            | Admin. `?from=&to=&resourceId=&memberId=&status=`                                                        |
| GET    | `/api/admin/bookings/export`     | Admin. `?from=YYYY-MM-DD&to=YYYY-MM-DD`, both required. See [Bookings export](#bookings-export)          |
| POST   | `/api/admin/bookings/:id/cancel` | Admin. `{ reason? }`. Refunds the booking in full                                                        |
| GET    | `/api/admin/utilization`         | Admin. `?from=YYYY-MM-DD&to=YYYY-MM-DD`, both or neither. See [Utilization report](#utilization-report)  |

`attendeeCount` cannot be more than the resource's capacity. This also applies when a booking's count is
changed, and to bookings made through the public API.

In `GET /api/admin/bookings`, `from` and `to` are ISO 8601 times that filter on the start of the booking.
`from` is included and `to` is not. A date without a time means midnight UTC.

#### Bookings export

`GET /api/admin/bookings/export` (or **All bookings → Export CSV** in the web app) downloads every
booking in the workspace that starts from `from` to `to`. Both dates are included and are read in the
workspace's timezone. Cancelled bookings are included.

- **Columns:** Booking ID, Resource, Member name, Member email, Start, End, Attendees, Status, Credits.
- **Start and End** are workspace-local, as `YYYY-MM-DD HH:MM`. They carry no UTC offset, so the hour
  that repeats when clocks go back looks the same both times.
- **Credits** is what the booking cost. Refunds are not taken off for cancelled bookings.
- **Encoding:** the API sends plain UTF-8. The file saved by the web app also starts with a byte order
  mark, which Excel needs to show names correctly.
- Text starting with `=`, `+`, `-`, `@`, a tab or a carriage return gets a leading `'`, so a
  spreadsheet cannot run it as a formula.

#### Utilization report

`GET /api/admin/utilization` (or **Utilization** in the web app) gives the percentage of each resource's
opening hours that was booked, for every week from Monday to Sunday in the workspace's timezone.

- **Range:** the last 8 full weeks by default. Other ranges are extended to whole weeks, and the response
  gives the dates used. At most 26 weeks.
- **Counted:** confirmed bookings, only for the time inside opening hours and inside the week. Time that
  two bookings share counts once, so nothing exceeds 100%.
- **Opening hours:** seven days a week. Earlier opening hours are not kept, so past weeks are measured
  against today's. The same goes for weeks before a resource was added, which show 0%.
- **Inactive resources** are only listed if they were booked in the range.

### Members, credits, invoices, workspace

| Method | Path                       | Notes                                                       |
| ------ | -------------------------- | ----------------------------------------------------------- |
| GET    | `/api/members`             | Admin. See [Member search](#member-search)                  |
| GET    | `/api/members/:id`         | Admin. Includes ledger and recent bookings                  |
| POST   | `/api/members`             | Admin                                                       |
| PATCH  | `/api/members/:id`         | Admin                                                       |
| DELETE | `/api/members/:id`         | Admin. See [Deleting a member](#deleting-a-member)          |
| POST   | `/api/members/:id/credits` | Admin. `{ amount, type, note? }`                            |
| GET    | `/api/credits`             | Own balance and ledger                                      |
| POST   | `/api/credits/transfer`    | `{ email, amount, note? }`, same workspace                  |
| GET    | `/api/invoices`            | Admin                                                       |
| GET    | `/api/invoices/:id`        | Admin                                                       |
| POST   | `/api/invoices/generate`   | Admin. `{ month: "YYYY-MM" }`. Emails the workspace contact |
| POST   | `/api/invoices/:id/pay`    | Admin. Marks the invoice as paid                            |
| GET    | `/api/tenant`              | Workspace settings                                          |
| PATCH  | `/api/tenant`              | Admin. Only owners can change the timezone                  |
| GET    | `/api/tenant/emails`       | Admin. Email log, including failures                        |
| GET    | `/api/tenant/api-keys`     | Admin                                                       |
| POST   | `/api/tenant/api-keys`     | Owner. `{ name }`. The key is only shown in this response   |
| DELETE | `/api/tenant/api-keys/:id` | Owner. Revokes the key                                      |

#### Member search

`GET /api/members?search=&activeOnly=&sort=&order=&page=&pageSize=` returns `{ items, total, page, pageSize }`, where `total` counts every match.

- `search` finds part of a name or email, in any case. Without it, everyone is listed.
- `pageSize` is 20 by default and at most 100.
- `activeOnly=true` leaves out inactive members.
- `sort` is one of `name` (default), `email`, `role`, `company`, `creditBalance`, `bookingCount`,
  `lastBookingAt` or `isActive`; `order` is `asc` (default) or `desc`. Empty values always come last.

### Deleting a member

`DELETE /api/members/:id` erases a member's personal data and returns `204`. It cannot be undone.

- **Removed:** name, email, phone, company, password and last sign-in; the title, notes and cancellation
  reason of their bookings; ledger notes typed by a person, including the other member's copy of a
  transfer note; their address in the email log.
- **Kept:** the member's row, shown as "Deleted member", with their bookings, credit amounts and
  remaining balance. Invoices do not change.
- Bookings that have not started are cancelled with a full refund. No email is sent.
- Deleted members cannot sign in, be edited, receive credits or be booked for, and they are left out of
  the member list. Their email address can be used again.
- Only owners can delete an owner. Nobody can delete themselves.

It does not reach text elsewhere that mentions the person, such as another member's booking title, or
copies outside the database, such as backups, server logs and sent emails.

### Dashboard and health

| Method | Path             | Notes                                                    |
| ------ | ---------------- | -------------------------------------------------------- |
| GET    | `/api/dashboard` | Own summary, plus the workspace's for admins             |
| GET    | `/api/health`    | No token needed. `503` if the database cannot be reached |

### Errors

Errors are returned as:

```json
{
  "error": {
    "code": "BOOKING_CONFLICT",
    "message": "Atrium is already booked from 10:00 AM to 11:00 AM"
  }
}
```

Some `/api` routes, and the whole public API, use `{ "statusCode", "error", "message" }` instead (UP-19).

### Public API

For partner integrations (website widgets, reception tablets). Authenticate with a workspace API key
in the `X-API-Key` header. Base path: `/public/v1`.

`GET /public/v1/resources` lists the workspace's active resources and its timezone. It takes an optional
`?type=room|desk|equipment`.

`POST /public/v1/bookings` creates a booking for a member, identified by email:

```sh
curl -X POST http://localhost:3000/public/v1/bookings \
  -H 'X-API-Key: sw_live_fhs_7a3e0c9d5b1f4826e9c0a7d3' \
  -H 'Content-Type: application/json' \
  -d '{
    "resourceId": "<resource id>",
    "memberEmail": "member@fernhill.example.com",
    "startTime": "2027-02-10T14:00:00",
    "endTime": "2027-02-10T15:30:00",
    "attendeeCount": 1
  }'
```

`startTime` and `endTime` are ISO 8601 date-times:

- Without an offset, as above, they are local times in the workspace's timezone, all year round.
- With `Z` or an offset (`2027-07-10T14:00:00+01:00`) they are that exact instant.
- When the clocks go back, a local time that happens twice means the first one. Send an offset for the
  second. A local time that is skipped when they go forward is refused with a `400`.

Times in the response are always UTC. The member is charged credits and emailed a confirmation exactly
as if they had booked in the web app. The same rules apply too, including the resource's
opening hours and the workspace's maximum booking length; a booking that breaks one gets a `400`.

#### Rate limit

Each API key can make 60 requests in any 60-second period, counted across all public API routes and all
API instances. Requests that fail validation count; requests rejected by the limit do not. Over the
limit, the response is a `429` with a `Retry-After` header giving the whole number of seconds to wait
until the next request will be accepted:

```json
{
  "statusCode": 429,
  "error": "Too Many Requests",
  "message": "Rate limit of 60 requests per minute exceeded"
}
```

Keys never share an allowance, even within a workspace, and this limit does not apply to the web app's
`/api` routes.

## Tests

```sh
make test    # needs the db service running; uses a separate switchboard_test database
make e2e     # needs the full stack running with seed data (make up && make reset)
```

API tests live in `apps/api/test` and build their own fixtures. The Playwright tests in `e2e/` log in
with the seed accounts above.

GitHub Actions runs four checks on every pull request and on `main`: `lint` (ESLint and Prettier),
`typecheck`, `test` (API tests) and `e2e` (Playwright against the full stack with seed data). If `e2e`
fails, the run has a `playwright-report` artifact to download. Run `pnpm format:check` to check
formatting locally. Only `lint` runs when a change touches nothing but Markdown or the Claude workflows.
