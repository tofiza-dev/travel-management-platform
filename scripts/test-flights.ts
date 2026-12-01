/**
 * Flight booking flow against the real database with a fake supplier.
 * Prints SKIP and exits 0 when no database is reachable.
 */
import "./_local-db";
// Pretend the gateway is configured; its HTTP calls are stubbed below.
process.env.SSLCOMMERZ_STORE_ID ||= "test_store";
process.env.SSLCOMMERZ_STORE_PASSWORD ||= "test_pass";
process.env.FLIGHTS_DIRECT_TICKET = "true";
// Never send real mail from a test: point SMTP at a closed local port (sends fail fast, are logged, and are cleaned up).
process.env.SMTP_HOST = "127.0.0.1";
process.env.SMTP_PORT = "1";

import mongoose from "mongoose";
import { connectDB } from "@/lib/db/connect";
import { EmailLog, FlightBooking, FlightMarkupRule, FlightSearch, Payment, SupplierCallLog } from "@/lib/models";
import {
  FlightBookingError, cancelFlightHold, flightPaid, holdOrPrepare, issueTickets, reconcileTicketing,
  saveFlightPassengers, startFlightBooking, startFlightPayment, sweepFlights, acceptPriceChange,
} from "@/lib/flights/booking-flow";
import { runSearch } from "@/lib/flights/search";
import { setSupplierForTests } from "@/lib/flights/supplier";
import { validatePassengers, validateContact, paxSlotsFor } from "@/lib/flights/validation";
import {
  SupplierError,
  type BookResult, type FlightOffer, type FlightSearchRequest, type FlightSupplier,
  type IssuedTicket, type RepriceResult,
  type TicketingReport,
} from "@/lib/flights/types";

let failures = 0;
function check(label: string, pass: boolean, detail = "") {
  console.log(`  ${pass ? "PASS" : "FAIL"}  ${label.padEnd(66)} ${detail}`);
  if (!pass) failures++;
}
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const MIN = 60_000;

// ─── Fake gateway (refund API only; createSession is stubbed through fetch too) ──
const realFetch = globalThis.fetch;
let refundCalls = 0;
globalThis.fetch = (async (input: Parameters<typeof fetch>[0], init?: Parameters<typeof fetch>[1]) => {
  const url = String(input instanceof Request ? input.url : input);
  if (url.includes("merchantTransIDvalidationAPI")) {
    refundCalls++;
    return new Response(JSON.stringify({ status: "success", refund_ref_id: `RF${refundCalls}` }), { status: 200 });
  }
  if (url.includes("gwprocess")) {
    return new Response(JSON.stringify({ status: "SUCCESS", GatewayPageURL: "https://gateway.test/pay" }), { status: 200 });
  }
  return realFetch(input, init);
}) as typeof fetch;

// ─── Fake supplier ───────────────────────────────────────────────────────────
class FakeSupplier implements FlightSupplier {
  calls: Record<string, number> = {};
  total = 10_000;
  bookable = true;
  priceChanged = false;
  deadline: Date | null = new Date(Date.now() + 48 * 60 * MIN);
  bookError: SupplierError | null = null;
  cancelError: SupplierError | null = null;
  ticketMode: "ok" | "timeout" | "fail" = "ok";
  ticketDelayMs = 0;
  report: TicketingReport | null = null;
  seq = 0;

  private count(k: string) { this.calls[k] = (this.calls[k] ?? 0) + 1; }
  tickets(): IssuedTicket[] {
    return [{ paxType: "ADT", firstName: "Test", lastName: "Adult", ticketNumbers: ["997-1234567890"] }];
  }

  async search() { this.count("search"); return { offers: [], filters: { airlines: [], stops: [] } }; }
  async fareRules() { this.count("fareRules"); return [{ type: "Penalties", text: "Cancel: BDT 2000" }]; }
  async reprice(): Promise<RepriceResult> {
    this.count("reprice");
    return {
      priceChanged: this.priceChanged, bookable: this.bookable, refundable: true,
      priceCodeRef: `PCR-${++this.seq}`, itemCodeRef: `ICR-${this.seq}`,
      supplierBase: this.total - 2000, supplierTaxes: 2000, supplierTotal: this.total,
      perPax: { ADT: { count: 1, base: this.total - 2000, taxes: 2000, total: this.total } },
      legs: [],
    };
  }
  async book(): Promise<BookResult> {
    this.count("book");
    if (this.bookError) throw this.bookError;
    const base = { pnr: `PNR${++this.seq}`, airlinePNRs: ["AB12CD"], bookingCodeRef: `BCR-${this.seq}`, priceCodeRef: `PCR-B${this.seq}`, itemCodeRef: `ICR-B${this.seq}`, warnings: [] };
    if (!this.bookable) return { kind: "ticketed", ...base, ticketCodeRef: `TCR-${this.seq}`, tickets: this.tickets() };
    return { kind: "held", ...base, ticketingDeadline: this.deadline };
  }
  async pnr() { this.count("pnr"); return { pnr: "X", status: "Booked", ticketingDeadline: this.deadline, warnings: [] }; }
  async issueTicket() {
    this.count("issueTicket");
    if (this.ticketDelayMs) await sleep(this.ticketDelayMs);
    if (this.ticketMode === "timeout") throw new SupplierError("timeout", "timed out");
    if (this.ticketMode === "fail") throw new SupplierError("upstream", "insufficient balance");
    return { ticketCodeRef: "TCR", tickets: this.tickets(), warnings: [] };
  }
  async cancel() {
    this.count("cancel");
    if (this.cancelError) throw this.cancelError;
    return { cancelled: true };
  }
  async ticketingReport() { this.count("ticketingReport"); return this.report; }
}

// ─── Fixtures ────────────────────────────────────────────────────────────────
const isoDay = (n: number) => {
  const d = new Date();
  d.setUTCHours(0, 0, 0, 0);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
};
const DEPART = isoDay(40);
const shiftYears = (iso: string, years: number, days = 0) => {
  const d = new Date(`${iso}T00:00:00.000Z`);
  d.setUTCFullYear(d.getUTCFullYear() - years);
  d.setUTCDate(d.getUTCDate() - days);
  return d.toISOString().slice(0, 10);
};

const REQUEST: FlightSearchRequest = {
  tripType: "one-way",
  routes: [{ origin: "DAC", destination: "CXB", departureDate: DEPART }],
  adults: 1, childAges: [7], infants: 1, infantsWithSeat: 0,
  cabinClass: 1, preferredCarriers: [], prohibitedCarriers: [],
};

function makeOffer(domestic: boolean): FlightOffer {
  return {
    id: "x", searchId: "x", platingCarrier: "BS", platingCarrierName: "US-Bangla", refundable: true,
    bookable: true, domestic, hasBrandedFares: false,
    legs: [{
      from: "DAC", to: domestic ? "CXB" : "DXB", fromAirport: "Hazrat Shahjalal", toAirport: "x",
      departure: `${DEPART}T09:00:00`, arrival: `${DEPART}T10:10:00`, durationMinutes: 70, stops: 0, layovers: [],
      segments: [{
        from: "DAC", to: domestic ? "CXB" : "DXB", fromAirport: "x", toAirport: "x",
        departure: `${DEPART}T09:00:00`, arrival: `${DEPART}T10:10:00`, airline: "US-Bangla", airlineCode: "BS",
        flightNumber: "BS 141", durationMinutes: 70, bookingClass: "Y", cabin: "Economy", baggage: [],
      }],
    }],
    fare: { currency: "BDT", supplierBase: 8000, supplierTaxes: 2000, supplierTotal: 10_000, markup: 0, total: domestic ? 10_500 : 10_000, perPax: {} },
  };
}

const adult = (over: Record<string, unknown> = {}) => ({
  title: "Mr", firstName: "Rahim", lastName: "Uddin", gender: "Male", dateOfBirth: "1990-05-05", nationality: "BD", ...over,
});
const child = (over: Record<string, unknown> = {}) => ({
  title: "Mstr", firstName: "Karim", lastName: "Uddin", gender: "Male", dateOfBirth: shiftYears(DEPART, 7, 30), nationality: "BD", ...over,
});
const infant = (over: Record<string, unknown> = {}) => ({
  title: "Miss", firstName: "Nila", lastName: "Uddin", gender: "Female", dateOfBirth: shiftYears(DEPART, 1), nationality: "BD", ...over,
});
const passport = { documentNumber: "A1234567", documentExpiry: shiftYears(DEPART, -5), documentCountry: "BD" };
const CONTACT = { email: "tester@example.com", phone: "1711223344", phoneCountryCode: "+880", countryCode: "BD" };

// ─── Helpers ─────────────────────────────────────────────────────────────────
const createdBookings: string[] = [];
let searchId = "";
const supplier = new FakeSupplier();

/** The supplier allows one Book per search, so every booking gets a search of its own. */
const extraSearches: string[] = [];
async function cloneSearch(): Promise<string> {
  const base = await FlightSearch.findById(searchId).select("+refs").lean();
  const _id = new mongoose.Types.ObjectId();
  await FlightSearch.create({
    _id, requestHash: `test-${_id}`, request: base!.request,
    offers: base!.offers.map((o) => ({ ...o, searchId: String(_id) })),
    refs: base!.refs, filters: base!.filters, expiresAt: base!.expiresAt,
  });
  extraSearches.push(String(_id));
  return String(_id);
}
async function newDraft(offerIndex = 0, onSearch?: string): Promise<string> {
  const sid = onSearch ?? (await cloneSearch());
  const r = await startFlightBooking({ offerId: `${sid}.${offerIndex}`, ip: `test-${Math.random()}` });
  createdBookings.push(r.ref);
  return r.ref;
}
const valid = (domestic: boolean) => {
  const extra = domestic ? {} : passport;
  const parsed = validatePassengers(
    [adult(extra), child(extra), infant(extra)],
    { offer: makeOffer(domestic), searchRequest: REQUEST },
  );
  if (!parsed.ok) throw new Error(`fixture passengers invalid: ${JSON.stringify(parsed.fieldErrors)}`);
  const c = validateContact(CONTACT);
  if (!c.ok) throw new Error("contact fixture invalid");
  return { passengers: parsed.data, contact: c.data };
};
async function readyBooking(offerIndex = 0): Promise<string> {
  const ref = await newDraft(offerIndex);
  const { passengers, contact } = valid(offerIndex !== 1);
  await saveFlightPassengers(ref, passengers, contact);
  return ref;
}
const get = (ref: string) => FlightBooking.findOne({ ref }).lean();
async function fakePayment(ref: string, over: Record<string, unknown> = {}) {
  const b = await get(ref);
  return Payment.create({
    bookingModel: "FlightBooking", bookingId: b!._id, tranId: `TEST-${ref}-${Math.random().toString(36).slice(2, 8)}`,
    amount: b!.pricing.grandTotal, currency: "BDT", status: "success", bankTranId: "BANK123", ...over,
  });
}
async function waitFor(ref: string, pred: (s: string) => boolean, ms = 4000) {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    const b = await get(ref);
    if (b && pred(b.status)) return b;
    await sleep(50);
  }
  return get(ref);
}
async function expectError(fn: () => Promise<unknown>, code: string): Promise<boolean> {
  try { await fn(); return false; } catch (e) { return e instanceof FlightBookingError && e.code === code; }
}
const reset = () => {
  supplier.calls = {}; supplier.total = 10_000; supplier.bookable = true; supplier.priceChanged = false;
  supplier.deadline = new Date(Date.now() + 48 * 60 * MIN); supplier.bookError = null; supplier.cancelError = null;
  supplier.ticketMode = "ok"; supplier.ticketDelayMs = 0; supplier.report = null;
};

async function main() {
  try {
    await connectDB();
  } catch (e) {
    console.log(`SKIP  no database reachable (${(e as Error).message.slice(0, 80)}) — flight flow tests not run`);
    process.exit(0);
  }
  setSupplierForTests(supplier);

  const search = await FlightSearch.create({
    requestHash: `test-${Date.now()}`, request: REQUEST,
    offers: [makeOffer(true), makeOffer(false), { ...makeOffer(true), bookable: false }].map((o) => ({ ...o })),
    refs: [0, 1, 2].map((i) => ({ uniqueTransID: `UT-${Date.now()}-${i}`, itemCodeRef: `ICR-${i}`, segmentCodeRefs: [`SEG-${i}`] })),
    filters: { airlines: [], stops: [], minPrice: 0, maxPrice: 0 },
    expiresAt: new Date(Date.now() + 30 * MIN),
  });
  searchId = String(search._id);
  const rule = await FlightMarkupRule.create({ name: "TEST rule", airlineCode: "BS", origin: "DAC", destination: "CXB", type: "flat", value: 500 });

  try {
    // ── Start ─────────────────────────────────────────────────────────────
    console.log("\nStart and pricing");
    reset();
    const started = await startFlightBooking({ offerId: `${searchId}.0`, ip: "test-ip-1" });
    createdBookings.push(started.ref);
    let b = await get(started.ref);
    check("start creates a draft", b?.status === "draft" && /^TFZF[A-Z0-9]{8}$/.test(started.ref), started.ref);
    check("markup is applied on top of supplier total", b?.pricing.supplierTotal === 10_000 && b?.pricing.markup === 500 && b?.pricing.grandTotal === 10_500,
      `supplier ${b?.pricing.supplierTotal} + ${b?.pricing.markup}`);
    check("fare rules are returned, not stored", started.fareRules.length === 1 && !JSON.stringify(b).includes("Cancel: BDT"));
    check("refs stored from reprice", b?.supplier.priceCodeRef.startsWith("PCR-") === true && b?.supplier.bookable === true);
    check("expired search offer is refused", await expectError(() => startFlightBooking({ offerId: `${"0".repeat(24)}.0` }), "search_expired"));

    reset();
    supplier.total = 12_000;
    const changed = await startFlightBooking({ offerId: `${searchId}.0`, ip: "test-ip-2" });
    createdBookings.push(changed.ref);
    b = await get(changed.ref);
    check("price change is flagged with the previous total", changed.priceChanged && changed.previousTotal === 10_500 && changed.total === 12_500 && b?.pricing.priceChangedFrom === 10_500,
      `${changed.previousTotal} → ${changed.total}`);
    const { passengers, contact } = valid(true);
    check("details are refused until the new price is accepted", await expectError(() => saveFlightPassengers(changed.ref, passengers, contact), "price_not_accepted"));
    await acceptPriceChange(changed.ref);
    await saveFlightPassengers(changed.ref, passengers, contact);
    check("after accepting, details save", (await get(changed.ref))?.status === "details_complete");

    reset();
    for (let i = 0; i < 5; i++) createdBookings.push((await startFlightBooking({ offerId: `${searchId}.0`, ip: "cap-ip" })).ref);
    check("open-draft cap per address", await expectError(() => startFlightBooking({ offerId: `${searchId}.0`, ip: "cap-ip" }), "too_many_open"));
    await FlightBooking.deleteMany({ holdIp: "cap-ip" });

    // ── Validation ────────────────────────────────────────────────────────
    console.log("\nPassenger validation");
    const ctx = (d: boolean) => ({ offer: makeOffer(d), searchRequest: REQUEST });
    check("slots follow the search (ADT, CHD, INF)", paxSlotsFor(REQUEST).join() === "ADT,CHD,INF");
    check("a valid mix passes (domestic, no passports)", validatePassengers([adult(), child(), infant()], ctx(true)).ok);
    check("wrong passenger count is rejected", !validatePassengers([adult(), child()], ctx(true)).ok);
    check("an adult in a child slot is rejected", !validatePassengers([adult(), adult({ title: "Mr" }), infant()], ctx(true)).ok);
    check("child too old on departure is rejected", !validatePassengers([adult(), child({ dateOfBirth: shiftYears(DEPART, 13) }), infant()], ctx(true)).ok);
    check("infant aged 3 is rejected", !validatePassengers([adult(), child(), infant({ dateOfBirth: shiftYears(DEPART, 3) })], ctx(true)).ok);
    check("adult aged 10 is rejected", !validatePassengers([adult({ dateOfBirth: shiftYears(DEPART, 10) }), child(), infant()], ctx(true)).ok);
    check("wrong title for a child is rejected", !validatePassengers([adult(), child({ title: "Mr" }), infant()], ctx(true)).ok);
    check("digits in names are rejected", !validatePassengers([adult({ firstName: "R4him" }), child(), infant()], ctx(true)).ok);
    check("missing passport on an international fare is rejected", !validatePassengers([adult(), child(), infant()], ctx(false)).ok);
    check("passport with all fields passes internationally", validatePassengers([adult(passport), child(passport), infant(passport)], ctx(false)).ok);
    check("passport expiring within 6 months is rejected", !validatePassengers([adult({ ...passport, documentExpiry: shiftYears(DEPART, 0, -60) }), child(passport), infant(passport)], ctx(false)).ok);
    check("bad contact phone is rejected", !validateContact({ ...CONTACT, phone: "12" }).ok);

    // ── Hold ──────────────────────────────────────────────────────────────
    console.log("\nHold");
    reset();
    supplier.deadline = new Date(Date.now() + 3 * 60 * MIN); // 3 h → window = min(hold, deadline−30m)
    let ref = await readyBooking();
    const held = await holdOrPrepare(ref);
    b = await get(ref);
    check("hold succeeds and persists every ref in one go", held.ok && b?.status === "held" && !!b.supplier.pnr && !!b.supplier.bookingCodeRef && b.supplier.airlinePNRs.length === 1,
      `pnr ${b?.supplier.pnr}`);
    check("deadline stored", b?.supplier.ticketingDeadline?.getTime() === supplier.deadline!.getTime());
    check("window never extends past deadline − 30 min", !!b?.holdExpiresAt && b.holdExpiresAt.getTime() <= supplier.deadline!.getTime() - 30 * MIN + 1000,
      b?.holdExpiresAt?.toISOString().slice(11, 19));
    const callsBefore = supplier.calls.book;
    await holdOrPrepare(ref);
    check("holding twice does not Book twice", supplier.calls.book === callsBefore);

    reset();
    supplier.deadline = new Date(Date.now() + 25 * MIN); // window would be negative
    ref = await readyBooking();
    const tooClose = await holdOrPrepare(ref);
    b = await get(ref);
    check("deadline too close → refused, hold cancelled at the supplier", !tooClose.ok && tooClose.reason === "deadline_too_close" && supplier.calls.cancel === 1 && b?.status === "cancelled",
      `cancel calls ${supplier.calls.cancel}`);

    reset();
    ref = await readyBooking();
    supplier.bookError = new SupplierError("timeout", "no answer");
    const unknown = await holdOrPrepare(ref);
    b = await get(ref);
    check("Book timeout → outcome_unknown, status unchanged, no retry", !unknown.ok && unknown.reason === "outcome_unknown" && b?.status === "details_complete" && b.needsAttention?.reason === "outcome_unknown" && supplier.calls.book === 1);
    check("a flagged booking cannot be held again", await expectError(() => holdOrPrepare(ref), "invalid_state") || await expectError(() => holdOrPrepare(ref), "outcome_unknown"));

    reset();
    ref = await readyBooking();
    supplier.bookError = new SupplierError("sold_out", "gone");
    const sold = await holdOrPrepare(ref);
    check("sold out → unavailable and the booking stays editable", !sold.ok && sold.reason === "unavailable" && (await get(ref))?.status === "details_complete");

    // ── Payment, settle, tickets ──────────────────────────────────────────
    console.log("\nPayment and ticketing");
    reset();
    ref = await readyBooking();
    await holdOrPrepare(ref);
    const pay = await startFlightPayment(ref);
    b = await get(ref);
    const paymentDoc = await Payment.findOne({ bookingId: b!._id, bookingModel: "FlightBooking" }).lean();
    check("payment session opens for the stored total", pay.gatewayUrl.startsWith("https://") && paymentDoc?.amount === b?.pricing.grandTotal && paymentDoc?.bookingModel === "FlightBooking");
    await Payment.updateOne({ _id: paymentDoc!._id }, { $set: { status: "success", bankTranId: "BANK1" } });

    supplier.ticketDelayMs = 150;
    const [r1, r2] = await Promise.all([flightPaid(String(b!._id), String(paymentDoc!._id)), flightPaid(String(b!._id), String(paymentDoc!._id))]);
    b = (await waitFor(ref, (s) => s === "ticketed"))!;
    check("both settle calls succeed", r1.ok && r2.ok);
    check("concurrent settle → issueTicket called exactly once", supplier.calls.issueTicket === 1, `calls ${supplier.calls.issueTicket}`);
    check("booking is ticketed with ticket numbers", b.status === "ticketed" && b.tickets[0]?.ticketNumbers[0] === "997-1234567890" && b.needsAttention == null);
    const again = await flightPaid(String(b._id), String(paymentDoc!._id));
    check("settling again is a no-op", again.ok && again.alreadyDone === true && supplier.calls.issueTicket === 1);
    const log = await SupplierCallLog.countDocuments({ flightBookingId: b._id });
    void log; // the fake supplier does not log; the live one does

    // payment after expiry
    reset();
    ref = await readyBooking();
    await holdOrPrepare(ref);
    await cancelFlightHold(ref, { by: null, byRole: "system", reason: "test expiry", finalStatus: "expired" });
    const late = await fakePayment(ref);
    refundCalls = 0;
    const lateRes = await flightPaid(String((await get(ref))!._id), String(late._id));
    b = await get(ref);
    check("payment after expiry → not ok, refunding", !lateRes.ok && lateRes.refunding === true);
    check("…the booking ends refunded via the gateway and nothing was ticketed", b?.status === "refunded" && refundCalls === 1 && !supplier.calls.issueTicket, `status ${b?.status}`);

    // issueTicket timeout
    reset();
    supplier.ticketMode = "timeout";
    ref = await readyBooking();
    await holdOrPrepare(ref);
    let pay2 = await fakePayment(ref);
    await flightPaid(String((await get(ref))!._id), String(pay2._id));
    b = (await waitFor(ref, (s) => s === "ticketing"))!;
    await sleep(300);
    b = (await get(ref))!;
    check("NewTicket timeout → ticketing + outcome_unknown", b.status === "ticketing" && b.needsAttention?.reason === "outcome_unknown");
    const sweepRes = await sweepFlights();
    check("sweeper does not re-call NewTicket", supplier.calls.issueTicket === 1 && sweepRes.errors === 0, `calls ${supplier.calls.issueTicket}`);
    check("a second issueTickets call is refused", (await issueTickets(String(b._id))).state === "not_claimed" && supplier.calls.issueTicket === 1);

    supplier.report = null;
    const rec1 = await reconcileTicketing(String(b._id));
    check("reconcile with no record yet leaves it pending", rec1.state === "pending" && (await get(ref))?.status === "ticketing");
    supplier.report = { status: "Issued", isPaid: true, isCompleted: true, ticketingPrice: 10_000, pnr: "PNRZ", tickets: supplier.tickets() };
    const rec2 = await reconcileTicketing(String(b._id));
    b = (await get(ref))!;
    check("reconcile turns it ticketed and clears the flag", rec2.state === "ticketed" && b.status === "ticketed" && b.needsAttention == null);

    // definite NewTicket failure
    reset();
    supplier.ticketMode = "fail";
    ref = await readyBooking();
    await holdOrPrepare(ref);
    pay2 = await fakePayment(ref);
    await flightPaid(String((await get(ref))!._id), String(pay2._id));
    await sleep(400);
    b = (await get(ref))!;
    check("definite NewTicket failure → paid + ticketing_failed (staff retry)", b.status === "paid" && b.needsAttention?.reason === "ticketing_failed");
    const sw = await sweepFlights();
    check("sweeper leaves flagged bookings alone", supplier.calls.issueTicket === 1 && sw.ticketingStarted === 0);

    // ── Sweeper ───────────────────────────────────────────────────────────
    console.log("\nSweeper");
    reset();
    ref = await readyBooking();
    await holdOrPrepare(ref);
    await FlightBooking.updateOne({ ref }, { $set: { holdExpiresAt: new Date(Date.now() - 1000) } });
    const sw2 = await sweepFlights();
    b = (await get(ref))!;
    check("unpaid expired hold → expired and PNR cancelled", b.status === "expired" && supplier.calls.cancel === 1 && sw2.expired >= 1, `cancel ${supplier.calls.cancel}`);

    reset();
    ref = await readyBooking();
    await holdOrPrepare(ref);
    supplier.cancelError = new SupplierError("upstream", "boom");
    const cx = await cancelFlightHold(ref, { by: null, byRole: "customer", reason: "test" });
    b = (await get(ref))!;
    check("supplier cancel failure before the deadline keeps the hold + flags it", !cx.ok && b.status === "held" && b.needsAttention?.reason === "cancel_failed");

    reset();
    ref = await readyBooking();
    await holdOrPrepare(ref);
    pay2 = await fakePayment(ref);
    await FlightBooking.updateOne({ ref }, { $set: { holdExpiresAt: new Date(Date.now() - 1000) } });
    await sweepFlights();
    b = (await waitFor(ref, (s) => s === "ticketed"))!;
    check("hold expired but a payment succeeded → repaired and ticketed, not cancelled", b.status === "ticketed" && !supplier.calls.cancel);

    // ── Direct ticketing ──────────────────────────────────────────────────
    console.log("\nDirect-ticket fares");
    reset();
    supplier.bookable = false;
    ref = await readyBooking(2);
    const direct = await holdOrPrepare(ref);
    b = (await get(ref))!;
    check("direct-ticket: awaiting_payment and NO supplier Book before payment", direct.ok && b.status === "awaiting_payment" && !supplier.calls.book);
    await startFlightPayment(ref);
    const dp = await fakePayment(ref);
    await flightPaid(String(b._id), String(dp._id));
    b = (await waitFor(ref, (s) => s === "ticketed"))!;
    check("…Book is called once, after payment, and tickets are stored", b.status === "ticketed" && supplier.calls.book === 1 && !supplier.calls.issueTicket && b.tickets.length === 1);

    reset();
    supplier.bookable = false;
    ref = await readyBooking(2);
    await holdOrPrepare(ref);
    supplier.bookError = new SupplierError("sold_out", "gone");
    const dp2 = await fakePayment(ref);
    refundCalls = 0;
    await flightPaid(String((await get(ref))!._id), String(dp2._id));
    b = (await waitFor(ref, (s) => s === "refunded"))!;
    check("direct-ticket Book failure → refunded automatically", b.status === "refunded" && refundCalls === 1 && !!b.refund, `status ${b.status}, refunds ${refundCalls}`);

    // ── One Book per supplier search ──────────────────────────────────────
    console.log("\nOne Book per supplier search");
    reset();
    {
      // Two customers pick offers from the same cached search before either books.
      const shared = await cloneSearch();
      const refA = await newDraft(0, shared);
      const refB = await newDraft(0, shared);
      for (const r of [refA, refB]) {
        const { passengers, contact } = valid(true);
        await saveFlightPassengers(r, passengers, contact);
      }
      const first = await holdOrPrepare(refA);
      check("first booking on a search holds", first.ok && supplier.calls.book === 1);
      const second = await holdOrPrepare(refB);
      check("second booking on the same search → search_expired, no supplier Book", !second.ok && second.reason === "search_expired" && supplier.calls.book === 1,
        second.ok ? "" : second.reason);
      check("…and its booking is still retryable (not flagged outcome_unknown)", !(await get(refB))!.needsAttention);
      check("a later Select on the used search is refused up front", await expectError(
        () => startFlightBooking({ offerId: `${shared}.0`, ip: "late-ip" }), "search_expired"));
      check("the same booking may claim its own search again (retry)", (await holdOrPrepare(refA)).ok);

      // A used search is never served from the cache.
      const req = { ...REQUEST, routes: [{ origin: "DAC", destination: "ZYL", departureDate: DEPART }] };
      supplier.calls = {};
      const s1 = await runSearch(req);
      await runSearch(req);
      check("identical search is served from cache", supplier.calls.search === 1);
      await FlightSearch.updateOne({ _id: s1.searchId }, { $set: { bookedBy: new mongoose.Types.ObjectId(), bookedAt: new Date() } });
      await runSearch(req);
      check("…but not once a booking has used it", supplier.calls.search === 2);
      extraSearches.push(s1.searchId);
      await FlightSearch.deleteMany({ requestHash: { $regex: /^[a-f0-9]{64}$/ }, "request.routes.0.destination": "ZYL" });
    }

    console.log(failures === 0 ? "\n✓ all flight flow checks passed\n" : `\n✗ ${failures} check(s) failed\n`);
  } finally {
    // tidy up
    const ids = (await FlightBooking.find({ ref: { $in: createdBookings } }).select("_id").lean()).map((x) => x._id);
    await Payment.deleteMany({ bookingModel: "FlightBooking", bookingId: { $in: ids } });
    await SupplierCallLog.deleteMany({ flightBookingId: { $in: ids } });
    await EmailLog.deleteMany({ "relatedTo.entity": "FlightBooking", "relatedTo.id": { $in: ids.map(String) } });
    await FlightBooking.deleteMany({ _id: { $in: ids } });
    await FlightSearch.deleteMany({ _id: { $in: [searchId, ...extraSearches] } });
    await FlightMarkupRule.deleteMany({ _id: rule._id });
    setSupplierForTests(null);
    await mongoose.disconnect();
  }
  process.exit(failures === 0 ? 0 : 1);
}

main().catch((e) => { console.error(e); process.exit(1); });
