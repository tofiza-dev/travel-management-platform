# Flight search & booking — implementation plan

Status: draft · 2026-11-30
Source material: `Flight-document-v3` (Flight Booking API v2.0 PDF, Postman collection, UAT test cases for one-way / round-trip / multi-city).

---

## 0. Decisions (2026-11-30)

| # | Question | Decision |
|---|---|---|
| Q1 | Margin | Markup rules (`FlightMarkupRule`): percent or flat, **on the supplier base fare**, per ticketed passenger (lap infants excluded unless set), matched on plating airline / origin / destination; most specific active rule wins. Admin-managed. |
| Q2 | Supplier payment | Prepaid agent balance. A NewTicket failure for insufficient balance is a `ticketing_failed` attention item; staff top up and retry from admin. |
| Q3 | Domestic documents | Industry convention: domestic (all segments in one country) needs name, gender, DOB and nationality only — passport fields optional and sent as empty strings. International: passport required, expiry ≥ 6 months after the last segment. Verify on UAT that the supplier accepts empty documents for domestic. |
| Q4 | Timezone | **Asia/Dhaka (UTC+6)**, from the samples: the doc's login is stamped 09:59 UTC and the same Postman run's booking is stamped 16:01 server time. **Format trap:** Book `ticketingTimeLimit` is `dd/MM/yyyy HH:mm:ss` (booked 03‑Jun‑2025 17:55 → "05/06/2025 17:55:00", +48 h), while the doc gives PNR `lastTicketTime` as `MM/dd/yyyy`. Parser: try the endpoint's documented format, sanity-check (must be in the future and < 30 days out), else fall back to the other order, else null ⇒ call PNR. PNR is authoritative. |
| Q5 | Hold length | Payment window = min(settings.holdMinutes, ticketingDeadline − 30 min). Refuse to send a customer to the gateway with < 10 min left. |
| — | Feature gate | `NEXT_PUBLIC_FLIGHTS_MODE=off|staff|on`; `canUseFlights()` in `lib/flights/access.ts` is checked by every flight page, action and route. |
| — | Live UAT | The UAT login returned HTTP 403 from this machine (possibly an IP allowlist). Development uses `FLIGHT_SUPPLIER=fixtures`; ask the supplier to allowlist the server IPs. |

## 1. Goal

Replace the flight prototype (mock data, fake payment, fake confirmation — currently gated off by `FEATURES.flights` in `lib/config/features.ts`) with a real module that:

1. searches live fares from the supplier (one-way, round-trip, multi-city),
2. re-validates the fare and shows fare rules,
3. collects passenger details,
4. holds the seats (PNR), takes payment through SSLCommerz, then issues e-tickets,
5. emails the e-ticket, shows it in the customer account, and gives staff an admin view to reconcile and fix problems.

Done = a customer can buy a real ticket end-to-end on UAT, every failure path leaves the booking in a known state that staff can see, and the feature flag can be switched on.

## 2. The supplier API in one page

Two hosts, Bearer auth, JSON envelope `{ item1: payload, item2: { isSuccess, message, apiRef, uniqueTransID, timeTicks } }`.

| Step | Endpoint | Host | Consumes | Produces |
|---|---|---|---|---|
| Login | `POST /api/user/apiLogIn` | user | email + base64 password | `token` (30 min, `tokenExpieryTime`) |
| Search | `POST /api/Search` | search | routes[], pax counts, `childrenAges`, cabin | per offer: `uniqueTransID`, `itemCodeRef`, `segmentCodeRef`s, `bookable` |
| FareRules | `POST /api/FareRules` | user | uniqueTransID, itemCodeRef, segmentCodeRefs | `fareRuleDetails[] {type, fareRuleDetail}` |
| RePrice | `POST /api/Reprice` | user | same as FareRules | `isPriceChanged`, new `totalPrice`, `priceCodeRef`, refreshed `itemCodeRef`, `bookable` |
| Book | `POST /api/Book` | user | passengers + priceCodeRef + itemCodeRef + uniqueTransID | **hold**: `pnr`, `bookingCodeRef`, `bookingStatus: "Created"`, `ticketingTimeLimit` · **direct-ticket** (`bookable:false`): `ticketInfoes[].ticketNumbers[]` |
| PNR | `POST /api/pnr` | user | six-ref set | `lastTicketTime` (authoritative deadline), `status` |
| NewTicket | `POST /api/ticket/NewTicket` | user | six-ref set | `ticketInfoes[].ticketNumbers[]`, `ticketCodeRef` |
| Cancel | `POST /api/Cancel` | user | six-ref set | `isCancel` — only for held, unticketed PNRs |
| AirTicketingDetails | `GET /api/B2BReport/AirTicketingDetails/{uniqueTransID}/Confirmed` | user | uniqueTransID | back-office record (status Issued/Cancelled/Refunded, isPaid, ticket numbers). **No envelope.** |

"Six-ref set" = `PNR`, `BookingRefNumber` (= PNR), `UniqueTransID`, `PriceCodeRef`, `ItemCodeRef`, `BookingCodeRef` (PascalCase keys).

Rules that shape the design:

- References are opaque. Store and pass them verbatim; never put them in URLs.
- Always RePrice before Book. If `isPriceChanged`, the customer must re-confirm the new total.
- `bookable: false` (in Search **and** RePrice) ⇒ Book issues tickets immediately. Money must be captured **before** Book for those fares. Detect by `item1.ticketInfoes` present / `bookingStatus` absent.
- Book refs must be persisted the moment Book returns — they cannot be re-derived.
- Ticket before `ticketingTimeLimit` / `lastTicketTime` or the PNR auto-releases. `ticketingTimeLimit` can be empty or null — then call PNR.
- No webhooks. State changes are only visible by polling PNR / AirTicketingDetails.
- After ticketing, Cancel no longer applies; refunds/voids go through the supplier manually.
- Errors: 401 → re-login and replay same body; 429 → back off; 5xx → retry with backoff (but **never** blindly retry Book or NewTicket, see §6.4); "session expired" → re-search.
- Log `apiRef`, `uniqueTransID`, `timeTicks` on every call — the supplier's support uses them.
- Currency is BDT only on UAT.

Observed in the test-case payloads: every sample is `bookable: true` (the direct-ticket branch has no sample), one RePrice returns `isPriceChanged: true`, and `ticketingTimeLimit` arrives as `"MM/dd/yyyy HH:mm:ss"` with no timezone, or `null`. The samples were captured against an older raw-IP host — use the HTTPS hosts from the PDF / `Credential.txt`.

## 3. What exists today and what we reuse

| Area | Today | Plan |
|---|---|---|
| Search form | `components/home/FlightSearchForm.tsx` — one-way, round-trip, multi-city (≤5 legs), pax counts, cabin; pushes query params to `/flights/search` | Keep. Add per-child age pickers (API needs `childrenAges`), infant-with-seat option, validation |
| Results | `FlightSearchResults`, `FlightCard`, `FlightFilters` on `mockFlights` | Rewrite data layer; cards must show **multi-leg offers** (round-trip is one combined fare, not two picks) |
| Detail / passengers / payment / confirmation pages | `app/(site)/flights/[id]`, `book/passengers`, `book/payment`, `book/confirmation` | Rebuild around a server-held booking ref, mirroring the hotel flow at `app/(site)/book/hotel/[ref]` |
| Types | `Flight`, `FlightBooking` in `lib/types` (single-leg, UI-only) | New `FlightOffer` / `FlightLeg` / `FlightSegment` types (§5.1) |
| Payments | `Payment` model (`bookingId` → `Booking`), `lib/services/sslcommerz.ts`, `app/api/payments/sslcommerz/*` with `_settle.ts` as the one trust point | Generalise `Payment` to point at either booking kind; dispatch in `settlePayment` |
| Holds | `lib/services/holds.ts` + `app/api/cron/release-holds` (AUTH_SECRET protected) | Same pattern for flight holds, plus supplier Cancel |
| Audit, email, ledger | `lib/services/audit.ts`, `mailer.ts`, `email-templates.ts`, `ledger.ts` | Reuse; add e-ticket template |
| Guest checkout | Hotel booking ref is the credential until sign-in (`ownBooking` in `lib/actions/booking.ts`) | Same for flights |
| Env | `lib/env.ts` zod schema, `.env.example` | Add supplier vars (§4) |
| Tests | `scripts/test-*.ts` run with `tsx` against a real DB | Add `scripts/test-flights.ts` + fixture-based mapping tests |

Before writing code, read the relevant guide in `node_modules/next/dist/docs/` (per `AGENTS.md`) for route handlers, server actions and caching in this Next.js version.

## 4. Configuration

Add to `lib/env.ts` (all optional so the app still boots without them) and `.env.example`:

```
FLIGHT_API_SEARCH_URL=https://searchapi-uat.triplover.com
FLIGHT_API_BASE_URL=https://userapi-uat.triplover.com
FLIGHT_API_EMAIL=
FLIGHT_API_PASSWORD=        # base64 value exactly as issued — do not decode
FLIGHT_SUPPLIER=live        # live | fixtures  (fixtures = offline dev using the sample payloads)
FLIGHT_MARKUP_PCT=0         # or move into Settings (see open question Q1)
```

`isFlightSupplierConfigured()` helper beside `isPaymentConfigured()`. Credentials live only in `.env.local`; `Credential.txt` never enters the repo.

## 5. Architecture

```
lib/flights/
  supplier/
    client.ts        transport: token cache, envelope unwrap, retries, logging
    endpoints.ts     typed wrappers: login, search, fareRules, reprice, book, pnr, newTicket, cancel, ticketingDetails
    types.ts         raw supplier shapes (zod schemas, .passthrough())
    fixtures.ts      FLIGHT_SUPPLIER=fixtures implementation backed by API_USER_TEST_CASES copies
  mapping.ts         supplier → FlightOffer, pax-type bucketing, time parsing
  search.ts          runSearch(), getOffer()
  pricing.ts         markup / service fee / totals
  booking-flow.ts    startFlightBooking, holdSeats, confirmPaid, issueTickets, cancelHold, reconcile
lib/models/
  FlightSearch.ts    cached search results (TTL)
  FlightBooking.ts   the booking + all supplier refs
  SupplierCallLog.ts request/response log (redacted)
lib/actions/flight-booking.ts   server actions for the UI
app/api/cron/flights/route.ts   sweeper (holds, deadlines, reconciliation)
```

Everything under `lib/flights` is server-only (`import "server-only"`). The browser only ever sees our own ids.

### 5.1 Domain types

```ts
type CabinClass = 1 | 2 | 3 | 4 | 5;               // Economy … Premium First
type PaxType = "ADT" | "CHD" | "CNN" | "INF" | "INS";

interface FlightSegment {
  from: string; to: string; fromAirport: string; toAirport: string;
  departure: string; arrival: string;              // local wall-clock, as given
  airline: string; airlineCode: string; flightNumber: string;
  aircraft?: string; durationMinutes: number;
  bookingClass: string; cabin: string; seatsLeft?: number;
  baggage: { paxType: PaxType; amount: number; units: string }[];
  handBaggage?: string; terminalFrom?: string; terminalTo?: string;
}
interface FlightLeg { from: string; to: string; stops: number; durationMinutes: number; segments: FlightSegment[] }
interface FlightOffer {
  id: string;                                      // `${searchId}.${index}` — our id, safe for URLs
  platingCarrier: string; platingCarrierName: string;
  legs: FlightLeg[];                               // 1 one-way, 2 round-trip, n multi-city
  refundable: boolean; bookable: boolean;
  fare: { base: number; taxes: number; supplierTotal: number; markup: number; total: number; currency: "BDT";
          perPax: Record<PaxType, { count: number; base: number; taxes: number; total: number }> };
  hasBrandedFares: boolean;
}
```

The existing UI-only `Flight` type is retired once components move over.

### 5.2 Supplier client (`client.ts`)

- **Token cache**: module-level `{ token, expiresAt }` plus an in-flight promise so concurrent requests share one login. Refresh when `expiresAt - now < 2 min`. On 401 or a "token" message: clear, re-login once, replay the same body. No refresh endpoint is documented, so `refreshToken` is ignored.
- **Envelope**: `unwrap()` returns `item1` when `item2.isSuccess`, else throws `SupplierError { code, message, apiRef, uniqueTransID, httpStatus }`. AirTicketingDetails bypasses the envelope.
- **Errors** classified as `auth | rate_limited | session_expired | price_changed | sold_out | deadline_passed | upstream | unknown` so the UI can say something specific.
- **Retries**: GET/Search/FareRules/RePrice/PNR — up to 2 retries with jittered backoff on 429/5xx/network. Book/NewTicket/Cancel — **no automatic retry** (§6.4).
- **Timeouts**: `AbortSignal.timeout` — 25 s search, 45 s book/ticket.
- **Logging**: every call writes `SupplierCallLog { endpoint, flightBookingId?, uniqueTransID, apiRef, timeTicks, httpStatus, durationMs, ok, message, request, response }` with passport numbers, DOB, phone, email and `passportCopy`/`visaCopy` redacted. TTL 90 days; Book/NewTicket/Cancel logs kept with the booking indefinitely.
- **Zod** parsing of responses with `.passthrough()` — tolerant of extra fields, loud on missing required ones.

### 5.3 Search

1. Search page becomes a server component reading `searchParams`; validation with zod (IATA codes, dates ≥ today, legs in date order, adults ≥ 1, infants ≤ adults, total ≤ 9, `childrenAges.length === children`).
2. `runSearch()` hashes the normalised request; if a `FlightSearch` with that hash is < 10 min old, reuse it, else call the supplier.
3. Store `FlightSearch { _id, requestHash, request, offers: FlightOffer[], raw refs per offer (uniqueTransID, itemCodeRef, segmentCodeRefs[]), filters (airlineFilters, minMaxPrice, stops), createdAt }` with a TTL index of 30 min.
4. Results page renders offers; sorting and filtering (airline, stops, price range, departure window, refundable) done client-side over the stored offers — no new supplier calls.
5. Offer link: `/flights/offer/[offerId]`. If the search document is gone (TTL), redirect to the search URL with a "fares refreshed" notice.
6. v1 shows plain fares; offers with branded fares show the base fare only (branded upsell is phase 2).

### 5.4 Offer detail — fare rules & reprice

- On open: call RePrice (and FareRules in parallel). Store the fresh `priceCodeRef`, refreshed `itemCodeRef`, new price and `bookable` on a new `FlightBooking` in state `draft`.
- If `isPriceChanged`, show old vs new total and require an explicit "Continue at ৳X" click; the confirmed total is frozen on the booking.
- Fare rules render as `<pre>` blocks grouped by `type` (doc says multi-line GDS text), collapsed by default; "Penalties" surfaced first.
- `session_expired` → back to results with a re-search.

### 5.5 Passengers

- One form block per passenger, typed by bucket: ADT, CHD (5–11), CNN (2–4), INF or INS. Titles limited per type (Mstr for male child/infant).
- Fields: title, first/last name (as on passport, Latin letters only), gender, DOB (validated against pax type **on the travel date**), passport number, expiry (must be ≥ 6 months after last segment for international), issuing country, nationality (ISO-2), optional frequent-flyer number.
- Contact: lead passenger phone (+ country code), email, country, city.
- Domestic routes: see open question Q3 on whether passport fields are mandatory.
- Prefill from the signed-in user's profile; optional "save travellers" is phase 2.
- Stored on the `FlightBooking`; state → `details_complete`.

### 5.6 Data model — `FlightBooking`

```
ref                 TFZF + 6 chars (own prefix so support can tell kinds apart)
customerId?         null for guest checkout
status              see §6.1
offerSnapshot       FlightOffer as confirmed (legs, fare) — frozen for vouchers
pax                 { adults, children, infants, childrenAges }
passengers[]        as submitted (PII — see §8)
contact             { email, phone, phoneCountryCode, countryCode, city }
pricing             { supplierTotal, markup, serviceFee, discount, grandTotal, currency, priceChangedFrom? }
supplier            { uniqueTransID, itemCodeRef, segmentCodeRefs[], priceCodeRef, bookingCodeRef?, pnr?,
                      airlinePNRs[], ticketCodeRef?, bookable, ticketingDeadline?, lastPnrCheckAt? }
tickets[]           { passengerIndex, paxType, name, ticketNumbers[] }
paymentId?
holdExpiresAt?      our own payment window (§6.2)
needsAttention?     { reason, since } — surfaced in admin
timeline[]          { status, at, by?, note }
```

Indexes: `ref` unique, `customerId + createdAt`, `status + holdExpiresAt`, `supplier.uniqueTransID`, `needsAttention.since` (sparse).

`Payment` gets `kind: "hotel" | "flight"` (default `"hotel"` for existing rows) and `bookingId` switches to `refPath` on `kind`. `settlePayment` loads by kind and calls `confirmBooking` (hotel) or `flightPaid` (flight). Migration: none needed beyond the default.

## 6. Booking & payment flow

### 6.1 States

```
draft ──details──▶ details_complete
   │
   ├─ bookable:true ──▶ held (Book OK, PNR) ──pay──▶ paid ──NewTicket──▶ ticketing ──▶ ticketed ✔
   │                      │                           │                      │
   │                      ├─ payment fail/expire ─▶ cancelled (Cancel PNR)    └─ fail/unknown ─▶ needs_attention
   │                      └─ PNR auto-released ─▶ expired
   │
   └─ bookable:false ─▶ awaiting_payment ──pay──▶ paid ──Book(direct)──▶ ticketing ──▶ ticketed ✔
                                                                │
                                                                └─ Book fails ─▶ refund_due ─▶ refunded
```

Terminal: `ticketed`, `cancelled`, `expired`, `refunded`. `needs_attention` is a flag, not a dead end — staff resolve it from admin.

### 6.2 Hold-then-ticket (normal fares)

1. **Hold** — "Continue to payment" calls Book. On success persist all refs **in the same write**, read `ticketingTimeLimit`; if empty/null call PNR for `lastTicketTime`.
2. **Payment window** — `holdExpiresAt = min(now + settings.holdMinutes, ticketingDeadline − 30 min)`. If the deadline is already < 35 min away, warn the customer before sending them to the gateway.
3. **Pay** — reuse `createSession` (product "flight", no `stay` block). Before opening the session, if the customer paused > 10 min, call PNR to confirm the hold still exists and the deadline hasn't moved.
4. **Settle** — `settlePayment` validates exactly as today; then `flightPaid()` sets `paid` and calls `issueTickets()`.
5. **Ticket** — `issueTickets()` claims the booking with an atomic `findOneAndUpdate({status:"paid"} → "ticketing")` so the IPN and the redirect can't both ticket. Call NewTicket with the six refs (no optional fields). On success store ticket numbers + `ticketCodeRef`, set `ticketed`, send e-ticket email, ledger entry, audit.
6. **Confirmation page** polls our own booking (not the supplier) every few seconds while status is `ticketing`, and shows "ticket being issued — we'll email you" after 60 s.

### 6.3 Direct ticketing (`bookable:false`)

1. No Book before payment. Payment window = `holdMinutes`; the fare is only as good as RePrice, so RePrice again right before opening the gateway session if > 5 min passed.
2. After payment settles: claim → `ticketing`, call Book; the response carries tickets — store them, `ticketed`.
3. If Book fails with a definite error (sold out, price changed, session expired): `refund_due`, call `refundPayment` automatically, email the customer, flag in admin.
4. Never call NewTicket on this path.

Because no UAT sample exists for this branch, ship it behind a sub-flag (`FLIGHTS_DIRECT_TICKET=false`) and hide `bookable:false` offers until it has been exercised on UAT with the supplier (Q6).

### 6.4 Uncertain outcomes (the dangerous part)

Book and NewTicket move real money/inventory; a timeout does not mean failure.

- On timeout / 5xx / unparseable response: set `needs_attention` with reason `outcome_unknown`, **do not retry**.
- Reconcile: call `AirTicketingDetails/{uniqueTransID}/Confirmed` (and PNR). If it shows `Issued` with ticket numbers → record and finish as `ticketed`. If it shows nothing after N checks over ~15 min → staff decide (retry NewTicket from admin, or cancel + refund).
- The cron (§6.6) runs reconciliation automatically for `ticketing` bookings older than 2 min.

### 6.5 Cancellation & refunds

- Before ticketing: customer can abandon; we call Cancel when the hold is swept or payment fails. Cancel failures → `needs_attention` (the airline will auto-release at the deadline anyway, but we want it clean).
- After ticketing: no API support. Customer "Request cancellation" creates a support request; staff handle void/refund with the supplier, then record the refund in admin (reuses `refundPayment` + `Payment.refunds`). Show refundability and penalty text from fare rules so expectations are set at purchase.

### 6.6 Background jobs — `app/api/cron/flights` (AUTH_SECRET, every 2–5 min)

1. Holds past `holdExpiresAt` still `held` with no successful payment → Cancel PNR → `cancelled`.
2. `held` bookings whose payment is in flight → PNR check if the deadline is < 30 min away; extend nothing.
3. `ticketing` older than 2 min → reconcile (§6.4).
4. `paid` with no ticketing attempt (crash between steps) → `issueTickets()`.
5. `refund_due` → retry refund, then flag.

Also run step 1 opportunistically (scoped to the booking) when a customer loads their booking page, like `sweepHolds` does for hotels.

## 7. Pricing

- `grandTotal = supplierTotal + markup + serviceFee − discount`, integer BDT, computed in `lib/flights/pricing.ts`, frozen on the booking at the reprice-confirm step.
- Markup and fee configuration: add `flightMarkupPct`, `flightMarkupFlat`, `flightServiceFee` to `Settings` with admin UI (Q1).
- Display what the customer pays everywhere; supplier net only in admin.
- Coupons: phase 2 (the coupon model is hotel/vendor-oriented).
- Ledger: one platform-revenue entry per ticketed booking (markup + fee); flights have no vendor payout.

## 8. Security & privacy

- Passport numbers, DOB and contact details are PII: never logged unredacted, never in URLs, only returned to the booking owner and platform staff. `passportCopy`/`visaCopy` not collected in v1.
- Consider field-level encryption for `passengers[].documentNumber` (Q7).
- Booking ref is the guest credential (unguessable, same as hotels); rate-limit lookups.
- Server actions re-check ownership and state on every call; prices always come from our DB, never from the form.
- Supplier credentials server-only; the token is never sent to the browser.
- Audit every staff action on a flight booking (reticket, cancel, refund, manual resolve).

## 9. Customer & admin UI

Customer:
- `/flights/search` — live results, filters from supplier `airlineFilters`/`stops`/`minMaxPrice`, skeletons, empty and error states (sold out, supplier down).
- `/flights/offer/[offerId]` — itinerary, baggage per pax type, fare breakdown, fare rules, price-change confirm.
- `/book/flight/[ref]/passengers` → `/payment` → `/confirmation` — mirrors the hotel `[ref]` flow; a countdown shows the payment window.
- `/account/bookings` — flight bookings alongside hotel ones; e-ticket view and printable/PDF itinerary.
- Emails: "seats held — complete payment", "e-ticket issued" (PNR, ticket numbers, itinerary, baggage), "booking cancelled", "we're refunding you".

Admin (`/admin/flights`):
- List with status filters and a **Needs attention** tab (paid-not-ticketed, outcome unknown, cancel failed, refund due).
- Detail: timeline, passengers, supplier refs, payment, call log, buttons: *Refresh PNR*, *Reconcile*, *Retry ticketing*, *Cancel hold*, *Record refund*, *Mark resolved*.
- Dashboard tiles: today's tickets, revenue (markup + fees), open issues.

## 10. Testing

1. **Mapping unit tests** (`scripts/test-flights-mapping.ts`): copy the UAT samples into `scripts/fixtures/flights/` (strip PII), assert mapping for one-way, round-trip (2 legs, 1 fare), multi-city, 2 adults + 2 children (ages 6 → CHD, 3 → CNN) + 1 infant, `isPriceChanged:true`, null/empty `ticketingTimeLimit`, Book hold response, NewTicket response.
2. **Flow tests** (`scripts/test-flights.ts`, real DB, `FLIGHT_SUPPLIER=fixtures`): state transitions, double settle (IPN + redirect) tickets once, hold expiry → Cancel, Book timeout → needs_attention, direct-ticket failure → refund_due.
3. **UAT smoke** (`scripts/flights-uat-smoke.ts`, manual, requires `--confirm`): login → search DAC–CXB → reprice → book → PNR → cancel. A second mode tickets with SSLCommerz sandbox, run only when agreed with the supplier.
4. **Browser pass** on the dev server for each journey type, mobile width included.
5. Add the new scripts to `npm test` (fixture-based ones only).

## 11. Phases

| Phase | Scope | Rough size |
|---|---|---|
| 0 | Answers to open questions; env vars; copy fixtures; read Next docs | 0.5 d |
| 1 | Supplier client, token cache, logging, endpoint wrappers, fixtures mode, mapping + tests | 2 d |
| 2 | Live search: FlightSearch cache, results UI on `FlightOffer`, filters, child ages in form | 2 d |
| 3 | Offer page: RePrice, FareRules, price-change confirm, `FlightBooking` draft | 1.5 d |
| 4 | Passengers form + validation | 1.5 d |
| 5 | Hold → pay → ticket: Book, PNR, Payment generalisation, settle dispatch, NewTicket, confirmation page, emails | 3 d |
| 6 | Cron sweeper, reconciliation, cancel, refund paths | 1.5 d |
| 7 | Account bookings + e-ticket view; admin list/detail/actions; pricing settings | 2.5 d |
| 8 | UAT end-to-end with supplier, direct-ticket branch, hardening, flag on for staff-only, then everyone | 2 d |

≈ 16–17 working days for one developer. Phases 1–4 can ship behind the flag with zero payment risk; the flag stays off until phase 8 completes. Add a staff-only mode (`FEATURES.flights = "staff"`) so platform users can test live on UAT while customers still see the coming-soon page.

Remove the misleading prototype copy (hard-coded amount, "e-ticket emailed") in phase 5, not later.

## 11a. Work split (implementation)

Shared contracts (written first, owned by the lead): `lib/flights/types.ts`, `lib/flights/access.ts`, `lib/models/{FlightBooking,FlightSearch,FlightMarkupRule,SupplierCallLog}.ts`, `Payment.bookingModel`, env vars.

| Workstream | Owns | Depends on |
|---|---|---|
| A · Supplier | `lib/flights/supplier/**`, `lib/flights/mapping.ts`, `lib/flights/time.ts`, `lib/flights/search.ts`, `scripts/fixtures/flights/**`, `scripts/test-flights-mapping.ts` | contracts |
| B · Pricing | `lib/flights/pricing.ts`, `app/admin/flights/markup/**`, `lib/actions/flight-markup.ts`, `scripts/test-flights-pricing.ts` | contracts |
| C · Booking flow | `lib/flights/booking-flow.ts`, `lib/flights/validation.ts`, `lib/actions/flight-booking.ts`, `app/api/payments/sslcommerz/_settle.ts` (dispatch), `app/api/cron/flights/**`, flight email templates, `scripts/test-flights.ts` | contracts, `FlightSupplier` port |
| D · Customer UI | `app/(site)/flights/**`, `app/(site)/book/flight/**`, `components/flights/**`, `components/home/FlightSearchForm.tsx` | A, B, C |
| E · Admin & account | `app/admin/flights/**` (except markup), `app/account/bookings/**` flight parts, admin nav | C |

## 12. Open questions (original list — see §0 for answers)

1. **Margin**: is `totalPrice` our net cost? What markup or service fee do we add, and is it per booking or per passenger? (AirTicketingDetails shows a `markup` field — can the supplier apply it on their side?)
2. **Payment to supplier**: is the agent account prepaid/credit-limited? What happens on NewTicket if the balance is short — and how do we top up?
3. **Domestic travel**: are passport fields mandatory for DAC–CXB etc., or can we send NID / leave document fields empty?
4. **Timezones**: what zone is `ticketingTimeLimit` / `lastTicketTime` in (assume Asia/Dhaka until told)?
5. **Ticketing deadlines**: typical hold length per carrier — is a 15-minute payment window always safe?
6. **Direct ticketing**: which carriers return `bookable:false`, and can they give us a UAT itinerary to test that branch?
7. **PII**: do we need encryption at rest for passport data, and how long must we retain it?
8. **Refunds/voids after ticketing**: process, contact, SLA, and void window — so support has a playbook.
9. **Rate limits**: any published limit on Search? (affects cache duration)
10. **Production**: production hosts, credentials, and go-live checklist from the supplier.
11. **Airline logos & airport data**: source for logos and a full airport list (the form currently has a fixed list; results give only airport names).
12. **Branded fares and extra services** (baggage, meals): in scope for launch or later?
