# Switchboard backlog

Tickets are not in priority order.

---

## SW-101: Members can cancel a booking; credits refunded per tenant cancellation policy (full refund if 24 or more hours ahead, 50 percent otherwise)

Right now only workspace admins can cancel a booking, so members email the front desk every time their
plans change. Members should be able to cancel their own bookings from "My bookings" and get credits
back according to the workspace's cancellation policy.

**Acceptance criteria**

- A member can cancel their own confirmed booking, as long as it has not started yet.
- A member cannot cancel someone else's booking.
- Cancelling 24 hours or more before the start time refunds 100% of the credits paid.
- Cancelling less than 24 hours before the start time refunds 50% of the credits paid (rounded down
  to a whole credit).
- The window and the percentage come from the workspace's cancellation policy (Settings → Workspace),
  which defaults to 24 hours and 50%.
- The refund shows up in the member's credit history and their balance updates straight away.
- The cancelled slot can be booked by someone else immediately.
- A booking cannot be cancelled twice.
- Admin cancellations keep working as they do today (always a full refund).

---

## SW-102: Enforce resource capacity when booking (attendee count)

Every resource has a capacity, and the booking form asks for the number of attendees, but nothing stops
someone booking a 4-person room for 12 people. Harbor & Pine had a fire-safety complaint about this.

**Acceptance criteria**

- A booking with more attendees than the resource's capacity is rejected with a clear message that
  says what the capacity is.
- A booking with exactly as many attendees as the capacity is accepted.
- This applies everywhere a booking can be made or changed: the web app, admins booking on behalf of
  a member, editing the attendee count of an existing booking, and the public API.
- The booking form shows the capacity of the selected resource.

---

## SW-103: Recurring weekly bookings, up to 12 weeks, with per-occurrence conflict reporting

Teams with a standing meeting have to book the same room by hand every week. Let members make a
booking repeat weekly.

**Acceptance criteria**

- When creating a booking, a member can choose to repeat it weekly for a number of weeks, up to a
  maximum of 12 occurrences in total (including the first).
- Every occurrence is on the same weekday at the same local time, including across clock changes.
- Each occurrence is charged separately, the same as a normal booking.
- If some occurrences clash with existing bookings, the others are still booked. The member is shown
  the outcome for every occurrence: booked, or not booked and why.
- If the member runs out of credits part-way through, the remaining occurrences are reported as not
  booked.
- Asking for more than 12 occurrences is rejected.
- Each occurrence can be cancelled individually afterwards.

---

## SW-104: Bug: bookings that start after 11pm show on the next day in the calendar

Reported by the front desk at Fernhill Studios (London). Members book the workbenches late in the
evening through the booking form on Fernhill's own website, which uses our public API. Staff say that
"anything booked for after 11 at night turns up on the following day" in the weekly calendar, so the
person on the early shift thinks nobody was in overnight. They first noticed it over the summer. Imogen
mentioned she hasn't spotted it in the last few weeks, but nobody has changed anything.

**Acceptance criteria**

- A booking made for 11:30pm on a given day appears on that day in the weekly calendar, at 11:30pm.
- Booking times are right for every workspace, all year round, however the booking was made.

---

## SW-105: Bug: some invoice totals are off by one cent

Finance at Harbor & Pine reconcile our invoices line by line. On invoices HPW-202608 and HPW-202609
the line amounts add up to one cent more than the subtotal. Fernhill raised something similar on
FHS-202608: subtotal plus VAT is a penny more than the total we printed.

**Acceptance criteria**

- On every invoice, the line amounts add up exactly to the subtotal.
- Tax is the subtotal multiplied by the workspace's tax rate, rounded to the nearest cent.
- Subtotal plus tax equals the total, exactly.
- This holds for the invoices already in the system and for any generated from now on.

---

## SW-106: Admin CSV export of bookings for a date range

Workspace managers want to pull bookings into a spreadsheet for their own reporting.

**Acceptance criteria**

- An admin or owner can download a CSV of all bookings in their workspace whose start falls within a
  chosen date range (from date and to date, both inclusive, in the workspace's timezone).
- Columns, in this order: Booking ID, Resource, Member name, Member email, Start, End, Attendees,
  Status, Credits.
- Start and End are shown in the workspace's local time.
- Cancelled bookings are included, with their status.
- Members cannot export.
- The export only ever contains the admin's own workspace.
- There is a way to trigger the download from the web app.

---

## SW-107: Member search by name or email, with pagination

The Members page loads everyone at once. Larger workspaces (some prospects have 2,000+ members) need
to be able to find a person quickly.

**Acceptance criteria**

- Admins can search members by name or email. Matching is partial and not case sensitive.
- Results are paginated, 20 per page by default, and the page size can be changed (up to 100).
- The response includes the total number of matching members so the UI can show "Showing 1-20 of 63".
- Searching and paging happen on the server, not in the browser.
- An empty search returns all members, paginated.

---

## SW-108: Waitlist: when a slot frees up, the first waitlisted member with enough credits is auto-booked and emailed

Popular rooms are often fully booked. If the slot a member wants is taken, let them join a waitlist
for it.

**Acceptance criteria**

- When a member tries to book a resource for a time that is already taken, they can join the waitlist
  for that exact resource, start time and end time instead.
- Joining the waitlist for a slot that is actually free is rejected (they should just book it).
- When the booking that was blocking the slot is cancelled, the member who joined the waitlist first
  and has enough credits is booked automatically.
- That member is charged as normal and receives the usual booking confirmation email.
- Waitlisted members who do not have enough credits are skipped and stay on the waitlist.
- Once a member has been booked from the waitlist, their waitlist entry is removed.
- Members can see the slots they are waitlisted for and leave a waitlist.

---

## SW-109: Audit log of admin actions, viewable by tenant owners

Owners have asked "who changed this?" more than once, most recently after a member's credits were
adjusted and nobody remembered doing it.

**Acceptance criteria**

- The following actions are recorded: adding or adjusting a member's credits, creating or editing a
  member (including role changes and deactivation), cancelling a booking as an admin, booking on
  behalf of a member, creating or editing a resource, changing workspace settings, creating or
  revoking an API key.
- Each entry records who did it, what they did, what it was done to, and when.
- Owners can view the log for their workspace, newest first.
- Admins and members cannot view the log.
- Entries cannot be edited or deleted.

---

## SW-110: Utilization report: percentage of bookable hours used per resource per week

Workspace managers want to know which rooms are earning their keep.

**Acceptance criteria**

- For each resource and each week (Monday to Sunday, workspace time), show the percentage of bookable
  hours that were booked.
- Bookable hours are the resource's opening hours, seven days a week.
- Cancelled bookings do not count.
- Admins and owners can choose a date range. The default is the last 8 full weeks.
- Members cannot see the report.

---

## SW-111: Multi-location tenants: resources belong to a location; migrate existing data

Southbank Collective is opening a second site and wants both in one workspace.

**Acceptance criteria**

- A workspace has one or more locations, each with a name and an address.
- Every resource belongs to exactly one location.
- Existing workspaces get a single default location and all of their existing resources are moved
  into it. Nothing else about existing data changes.
- Admins can add and rename locations and choose a location when creating or editing a resource.
- The resource list can be filtered by location.
- A location that still has resources cannot be deleted.

---

## SW-112: Signed webhooks for booking.created and booking.cancelled, with retries

Partners want to be told about bookings rather than polling us.

**Acceptance criteria**

- Owners can register a webhook endpoint (an HTTPS or HTTP URL) for their workspace, choose which
  events it receives, and remove it again.
- A secret is generated for each endpoint and shown when it is created.
- We send a JSON `POST` to the endpoint when a booking is created (`booking.created`) and when a
  booking is cancelled (`booking.cancelled`). The body includes the event type and the booking.
- Every request is signed: an `X-Switchboard-Signature` header contains the HMAC-SHA256 of the raw request
  body, hex encoded, using the endpoint's secret.
- If the endpoint does not respond with a 2xx status within 5 seconds, the delivery is retried up to
  5 times with increasing delays. The first retry happens within about 10 seconds.
- A slow or failing endpoint never slows down or breaks the booking itself.
- Endpoints only ever receive events from their own workspace.

---

## SW-113: "The booking page feels slow. Make it faster."

Forwarding this from Imogen at Fernhill, word for word:

> The booking page feels slow. Make it faster.

That's all I've got. She didn't say more and I haven't had a chance to follow up.

---

## SW-114: Members can transfer credits to another member in the same tenant

Members at the same company often want to pool credits. Today an admin has to do two manual
adjustments.

**Acceptance criteria**

- A member can send some of their credits to another member of the same workspace, chosen by email
  address.
- The amount must be a whole number greater than zero and no more than the sender's balance.
- Both members see the transfer in their credit history, and both balances update straight away.
- A member cannot transfer credits to themselves, to a deactivated member, or to anyone in another
  workspace.
- An optional note can be included and is shown to both members.

---

## SW-115: Sales request: let admins double-book the main conference room (Atrium) for VIP clients

From Jordan in Sales:

> Harbor & Pine's biggest client (the law firm on 4) keeps finding the Atrium taken when they need it
> at short notice, and H&P are up for renewal next month. I told them we'd sort it. Can we add a "VIP
> override" tick box for admins on the booking form that lets the booking go through on the Atrium even
> if someone else already has it? The other booking can just stay as it is, their front desk will
> juggle it on the day. I need to be able to show this on Thursday's renewal call, so the simpler the
> better.

**Acceptance criteria**

- When an admin or owner books the Atrium, the form shows a "VIP override" option.
- With the option ticked, the booking is confirmed even if it overlaps an existing booking.
- The existing booking is left unchanged.
- Members never see the option.

---

## SW-116: Delete a member on request (privacy): remove personal data while keeping financial records intact

A former member of Fernhill Studios has asked for their personal data to be deleted. We are required
to do this, but the workspace still needs its books to add up.

**Acceptance criteria**

- An admin or owner can delete a member from the Members page, after a confirmation step.
- The member's personal data (name, email address, phone, company) is removed from our system and
  they can no longer sign in.
- Their future bookings are cancelled and refunded so the slots are free again.
- Their past bookings, credit ledger entries and anything they contributed to invoices stay in place,
  so historical totals do not change.
- Wherever the member used to appear by name they now show as "Deleted member".
- Owners cannot be deleted while they are the only owner of the workspace.

---

## SW-117: Rate-limit the public booking API per API key

One partner's integration got stuck in a loop last month and sent us several hundred requests a
second for most of an afternoon.

**Acceptance criteria**

- Each API key is limited to 60 requests per minute across the public API.
- Requests over the limit get a `429` response with a `Retry-After` header.
- Limits are per key. One key reaching its limit has no effect on other keys.
- The web app is not affected.

---

## SW-118: Dark mode toggle in the web app

Several members at Fernhill work late and have asked for a dark theme.

**Acceptance criteria**

- There is a toggle in the app header to switch between light and dark themes.
- The choice is remembered on that device and survives a page reload.
- The first time someone opens the app, it follows their operating system preference.
- Every page is readable in both themes, including the calendar.
