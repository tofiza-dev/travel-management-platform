/**
 * Flight booking state machine — hold, pay, ticket, reconcile, cancel, refund.
 *
 * Rules this file lives by (see docs/flight-module-plan.md §6):
 *  - Every status change is ONE atomic `findOneAndUpdate({ _id, status: <from> })`
 *    that also pushes a timeline entry. Nothing here reads, edits and `save()`s status.
 *  - Book / NewTicket / Cancel are NEVER retried automatically. A timeout is
 *    "outcome unknown": flag `needsAttention`, reconcile via the ticketing
 *    report, let staff decide.
 *  - Money first, then ticket: for hold-then-ticket fares the PNR is held, the
 *    customer pays, and only a validated payment moves the booking to `paid`.
 *  - Prices always come from our DB (`pricing.grandTotal`), never from a form.
 *
 * Trust: functions here do NOT check who is calling. Ownership / staff checks
 * live in lib/actions/flight-booking.ts and the read helpers below
 * (`loadOwnedFlightBooking`, `getFlightBookingForOwner`).
 *
 * ── Public API ──────────────────────────────────────────────────────────────
 * Customer flow
 *   startFlightBooking({ offerId, customerId?, ip? })        → draft
 *   acceptPriceChange(ref)                                    → re-confirm a changed fare
 *   saveFlightPassengers(ref, passengers, contact, opts?)     → details_complete
 *   holdOrPrepare(ref)                                        → held | awaiting_payment
 *   startFlightPayment(ref)                                   → { gatewayUrl }
 *   cancelFlightHold(refOrId, { by, byRole, reason, … })
 * Payment callbacks (from app/api/payments/sslcommerz/_settle.ts)
 *   flightPaid(flightBookingId, paymentId) · failFlightPayment(id, reason)
 * Ticketing
 *   issueTickets(id) · reconcileTicketing(id)
 * Cron
 *   sweepFlights()
 * Staff
 *   staffRetryTicketing · staffReconcile · staffRefreshPnr · staffMarkResolved
 *   staffRecordRefund · staffCancelHold
 * Read
 *   loadOwnedFlightBooking · getFlightBookingForOwner · getFareRulesForOwner
 *   listCustomerFlightBookings · listFlightBookingsForAdmin · getFlightBookingForAdmin
 */
import { after } from "next/server";
import type { UpdateQuery } from "mongoose";
import { Types } from "mongoose";
import { connectDB } from "@/lib/db/connect";
import { env, isPaymentConfigured } from "@/lib/env";
import {
  FlightBooking, generateFlightBookingRef,
  type IFlightBooking, type IFlightBookingTimelineEntry,
} from "@/lib/models/FlightBooking";
import { FlightSearch } from "@/lib/models/FlightSearch";
import { Payment } from "@/lib/models/Payment";
import { SupplierCallLog } from "@/lib/models/SupplierCallLog";
import type { SessionUser } from "@/lib/auth/guards";
import { audit } from "@/lib/services/audit";
import { sendMail } from "@/lib/services/mailer";
import { readSettings } from "@/lib/services/settings";
import { createSession, makeTranId, refundPayment } from "@/lib/services/sslcommerz";
import {
  flightCancelledTemplate, flightRefundTemplate, flightTicketedTemplate,
  type FlightEmailData,
} from "@/lib/services/flight-email-templates";
import { formatCurrency } from "@/lib/utils/formatters";
import { getSupplier } from "@/lib/flights/supplier";
import { getOfferWithRef } from "@/lib/flights/search";
import { loadActiveMarkupRules, priceOffer } from "@/lib/flights/pricing";
import { validateBookingDetails } from "@/lib/flights/validation";
import {
  SupplierError,
  type AttentionReason, type BookPassenger, type CallContext, type ContactInput,
  type FareRule, type FlightBookingStatus, type FlightOffer, type FlightSearchRequest,
  type IssuedTicket, type PassengerInput, type RepriceResult, type SupplierHoldRef,
  type SupplierOfferRef,
} from "@/lib/flights/types";

// ─── Errors & constants ──────────────────────────────────────────────────────

export type FlightBookingErrorCode =
  | "search_expired"      // offer / supplier session gone — search again
  | "unavailable"         // sold out, or a fare we do not sell (direct-ticket off)
  | "too_many_open"       // too many unpaid bookings from this person / address
  | "not_found"
  | "invalid_state"
  | "invalid_details"
  | "price_not_accepted"  // fare changed and the customer has not re-confirmed
  | "price_changed"
  | "window_expired"      // payment window over or too short
  | "deadline_too_close"
  | "outcome_unknown"     // we do not know whether the supplier acted — support must look
  | "supplier_error"
  | "payment_unavailable";

/** Thrown for every expected failure; `message` is safe to show the customer. */
export class FlightBookingError extends Error {
  constructor(public readonly code: FlightBookingErrorCode, message?: string) {
    super(message ?? DEFAULT_MESSAGES[code]);
    this.name = "FlightBookingError";
  }
}

const DEFAULT_MESSAGES: Record<FlightBookingErrorCode, string> = {
  search_expired: "These fares have expired. Please search again for current prices.",
  unavailable: "That fare is no longer available. Please choose another flight.",
  too_many_open: "You already have several flights waiting for payment. Finish or cancel one first.",
  not_found: "We could not find that booking.",
  invalid_state: "This booking can no longer be changed.",
  invalid_details: "Please check the passenger details.",
  price_not_accepted: "The fare has changed. Please confirm the new price to continue.",
  price_changed: "The fare changed while we were checking it. Please review the new price.",
  window_expired: "Your payment window has ended. Please start again to check current fares.",
  deadline_too_close: "This airline's ticketing deadline is too close to hold the seats. Please choose another flight.",
  outcome_unknown: "We could not confirm this booking with the airline. Please contact support before trying again — do not pay twice.",
  supplier_error: "The airline system is not responding. Please try again in a few minutes.",
  payment_unavailable: "Card payment is not available right now. Your seats are held — contact support to complete this booking.",
};

const MIN = 60_000;
/** Open unpaid bookings one address / customer may create in the window. */
const MAX_OPEN_DRAFTS = 5;
const DRAFT_WINDOW_MIN = 30;
/** Reprice again if the last one is older than this before holding / paying. */
const REPRICE_HOLD_MAX_AGE_MIN = 10;
const REPRICE_DIRECT_MAX_AGE_MIN = 5;
/** Our payment window ends this long before the airline's ticketing deadline. */
const DEADLINE_BUFFER_MIN = 30;
/** Never send a customer to the gateway with less than this of window left. */
const MIN_WINDOW_MIN = 10;
/** Starting payment needs at least this much window left. */
const MIN_PAY_START_MIN = 2;
/** Extra minutes granted while the customer is on the gateway page. */
const GATEWAY_GRACE_MIN = 10;
/** …but never beyond this long before the ticketing deadline. */
const GRACE_DEADLINE_BUFFER_MIN = 15;
/** If the hold is older than this when payment starts, re-check the PNR. */
const PNR_RECHECK_MIN = 10;
/** While Book is in flight the booking carries a short lease in holdExpiresAt. */
const HOLD_LEASE_SEC = 120;
/** Staff-only after this long without a ticket. */
const RECONCILE_GIVE_UP_MIN = 15;

/** Flight references: "TFZF" + 8 chars (hotel references are 9 characters). */
export function isFlightRef(ref: string): boolean {
  return /^TFZF[A-Z0-9]{8}$/i.test(ref);
}

// ─── Small helpers ───────────────────────────────────────────────────────────

/**
 * Runs background work without the response killing it (see the hotel flow's
 * note: a bare `void promise` is dropped when the invocation ends). Outside a
 * request — scripts, the cron — there is nothing to extend, so just run it.
 */
function afterResponse(work: () => Promise<void>): void {
  const guarded = async () => {
    try {
      await work();
    } catch (error) {
      console.error("[flights] background work failed:", error);
    }
  };
  try {
    after(guarded);
  } catch {
    void guarded();
  }
}

type Id = string | Types.ObjectId;
const sid = (id: Id) => String(id);

function entry(
  status: IFlightBookingTimelineEntry["status"],
  note?: string,
  by?: string | null,
): IFlightBookingTimelineEntry {
  return { status, at: new Date(), by: (by ?? null) as never, ...(note ? { note } : {}) };
}

interface TransitionOpts {
  set?: Record<string, unknown>;
  inc?: Record<string, number>;
  note?: string;
  by?: string | null;
  /** Extra conditions the document must also satisfy. */
  where?: Record<string, unknown>;
}

/** The only way status changes: atomic, conditional on the current status, with a timeline entry. */
async function transition(
  id: Id,
  from: FlightBookingStatus | FlightBookingStatus[],
  to: FlightBookingStatus,
  opts: TransitionOpts = {},
): Promise<IFlightBooking | null> {
  const update: UpdateQuery<IFlightBooking> = {
    $set: { ...(opts.set ?? {}), status: to },
    $push: { timeline: entry(to, opts.note, opts.by) },
    ...(opts.inc ? { $inc: opts.inc } : {}),
  };
  return (await FlightBooking.findOneAndUpdate(
    { _id: id, status: Array.isArray(from) ? { $in: from } : from, ...(opts.where ?? {}) },
    update,
    { returnDocument: "after" },
  ).lean()) as IFlightBooking | null;
}

/** Records a note without touching status. */
async function note(id: Id, text: string, by?: string | null, where: Record<string, unknown> = {}) {
  await FlightBooking.updateOne({ _id: id, ...where }, { $push: { timeline: entry("note", text, by) } });
}

async function flagAttention(id: Id, reason: AttentionReason, text: string) {
  await FlightBooking.updateOne(
    { _id: id },
    {
      $set: { needsAttention: { reason, note: text, since: new Date() } },
      $push: { timeline: entry("note", `Needs attention (${reason}): ${text}`) },
    },
  );
  console.error(`[flights] ${sid(id)} needs attention — ${reason}: ${text}`);
}

async function loadById(id: Id): Promise<IFlightBooking | null> {
  await connectDB();
  return (await FlightBooking.findById(id).lean()) as IFlightBooking | null;
}

async function loadByRefOrId(target: string): Promise<IFlightBooking | null> {
  await connectDB();
  if (isFlightRef(target)) {
    return (await FlightBooking.findOne({ ref: target.toUpperCase() }).lean()) as IFlightBooking | null;
  }
  if (Types.ObjectId.isValid(target)) return loadById(target);
  return null;
}

async function mustLoad(target: string): Promise<IFlightBooking> {
  const b = await loadByRefOrId(target);
  if (!b) throw new FlightBookingError("not_found");
  return b;
}

const ctxFor = (b: { _id: Types.ObjectId }): CallContext => ({ flightBookingId: String(b._id) });

function offerRefOf(b: IFlightBooking): SupplierOfferRef {
  return {
    uniqueTransID: b.supplier.uniqueTransID,
    itemCodeRef: b.supplier.itemCodeRef,
    segmentCodeRefs: b.supplier.segmentCodeRefs,
    ...(b.supplier.brandedFareRefs ? { brandedFareRefs: b.supplier.brandedFareRefs } : {}),
  };
}

function holdRefOf(b: IFlightBooking): SupplierHoldRef | null {
  if (!b.supplier.pnr || !b.supplier.bookingCodeRef) return null;
  return {
    uniqueTransID: b.supplier.uniqueTransID,
    itemCodeRef: b.supplier.itemCodeRef,
    priceCodeRef: b.supplier.priceCodeRef,
    bookingCodeRef: b.supplier.bookingCodeRef,
    pnr: b.supplier.pnr,
  };
}

const bookPassengers = (b: IFlightBooking): BookPassenger[] =>
  b.passengers.map((p, i) => ({ ...p, isLead: i === 0 }));

function supplierMessage(e: unknown): string {
  return e instanceof Error ? e.message : String(e);
}

const money = (n: number) => formatCurrency(n, "BDT");

function leadName(b: IFlightBooking): string {
  const p = b.passengers[0];
  return p ? `${p.firstName} ${p.lastName}` : "Traveller";
}

/** min(now + holdMinutes, deadline − 30 min). */
function paymentWindowEnd(now: number, holdMinutes: number, deadline: Date | null): Date {
  const byHold = now + holdMinutes * MIN;
  if (!deadline) return new Date(byHold);
  return new Date(Math.min(byHold, deadline.getTime() - DEADLINE_BUFFER_MIN * MIN));
}

function priceAcceptanceRequired(b: Pick<IFlightBooking, "pricing" | "timeline">): boolean {
  if (b.pricing.priceChangedFrom == null) return false;
  let changed = -1;
  let accepted = -1;
  b.timeline.forEach((t, i) => {
    if (t.status !== "note") return;
    if (t.note?.startsWith("Price changed")) changed = i;
    if (t.note?.startsWith("Price accepted")) accepted = i;
  });
  return changed > accepted;
}

function emailDataFor(b: IFlightBooking, extra: Partial<FlightEmailData> = {}): FlightEmailData {
  return {
    ref: b.ref,
    name: leadName(b),
    pnr: b.supplier.pnr,
    airlinePNRs: b.supplier.airlinePNRs,
    legs: b.offer.legs,
    tickets: b.tickets.map((t) => ({ ...t, name: `${t.firstName} ${t.lastName}` })),
    total: money(b.pricing.grandTotal),
    refundable: b.offer.refundable,
    guestCheckout: !b.customerId,
    ...extra,
  };
}

async function mailCustomer(
  b: IFlightBooking,
  template: string,
  mail: { subject: string; html: string },
): Promise<void> {
  const to = b.contact?.email;
  if (!to) return;
  await sendMail({
    to, subject: mail.subject, html: mail.html, template,
    relatedTo: { entity: "FlightBooking", id: String(b._id) },
  });
}

function mapSupplierFailure(e: unknown): FlightBookingError {
  if (e instanceof FlightBookingError) return e;
  if (e instanceof SupplierError) {
    if (e.code === "session_expired") return new FlightBookingError("search_expired");
    if (e.code === "sold_out") return new FlightBookingError("unavailable");
    if (e.code === "price_changed") return new FlightBookingError("price_changed");
    if (e.code === "deadline_passed") return new FlightBookingError("unavailable");
  }
  console.error("[flights] supplier call failed:", e);
  return new FlightBookingError("supplier_error");
}

// ─── Start / reprice ─────────────────────────────────────────────────────────

interface Priced {
  offer: FlightOffer;
  pricing: { supplierBase: number; supplierTaxes: number; supplierTotal: number; markup: number; markupRuleId: string | null; grandTotal: number };
}

function priceReprice(
  offer: FlightOffer,
  rp: RepriceResult,
  rules: Awaited<ReturnType<typeof loadActiveMarkupRules>>,
): Priced {
  const priced = priceOffer(
    {
      platingCarrier: offer.platingCarrier,
      origin: offer.legs[0].from,
      destination: offer.legs[0].to,
      perPax: rp.perPax,
      supplierBase: rp.supplierBase,
      supplierTaxes: rp.supplierTaxes,
      supplierTotal: rp.supplierTotal,
    },
    rules,
  );
  return {
    offer: {
      ...offer,
      legs: rp.legs.length ? rp.legs : offer.legs,
      bookable: rp.bookable,
      refundable: rp.refundable,
      fare: {
        ...offer.fare,
        supplierBase: rp.supplierBase,
        supplierTaxes: rp.supplierTaxes,
        supplierTotal: rp.supplierTotal,
        perPax: rp.perPax,
        markup: priced.markup,
        total: priced.total,
      },
    },
    pricing: {
      supplierBase: rp.supplierBase,
      supplierTaxes: rp.supplierTaxes,
      supplierTotal: rp.supplierTotal,
      markup: priced.markup,
      markupRuleId: priced.ruleId,
      grandTotal: priced.total,
    },
  };
}

function assertSellable(rp: RepriceResult) {
  if (!(rp.supplierTotal > 0)) throw new FlightBookingError("unavailable");
  if (!rp.bookable && !env.FLIGHTS_DIRECT_TICKET) throw new FlightBookingError("unavailable");
}

export interface StartFlightBookingResult {
  ref: string;
  priceChanged: boolean;
  /** Our previous total for this offer (what the search showed), when it changed. */
  previousTotal: number | null;
  total: number;
  fareRules: FareRule[];
}

/**
 * Reprices the offer with the supplier, applies our markup and creates the
 * `draft` booking. Throws `FlightBookingError` (`search_expired`, `unavailable`,
 * `too_many_open`, `supplier_error`).
 */
export async function startFlightBooking(input: {
  offerId: string;
  customerId?: string | null;
  ip?: string | null;
}): Promise<StartFlightBookingResult> {
  await connectDB();

  const found = await getOfferWithRef(input.offerId);
  if (!found) throw new FlightBookingError("search_expired");
  // Another booking already used this search at the supplier — it cannot Book again.
  if (found.searchBooked) throw new FlightBookingError("search_expired");

  const who = [
    ...(input.customerId ? [{ customerId: input.customerId }] : []),
    ...(input.ip ? [{ holdIp: input.ip }] : []),
  ];
  if (who.length) {
    const open = await FlightBooking.countDocuments({
      status: { $in: ["draft", "details_complete", "held", "awaiting_payment"] },
      createdAt: { $gt: new Date(Date.now() - DRAFT_WINDOW_MIN * MIN) },
      $or: who,
    });
    if (open >= MAX_OPEN_DRAFTS) throw new FlightBookingError("too_many_open");
  }

  const supplier = getSupplier();
  let rp: RepriceResult;
  let fareRules: FareRule[] = [];
  try {
    [rp, fareRules] = await Promise.all([
      supplier.reprice(found.ref),
      supplier.fareRules(found.ref).catch((e) => {
        console.error("[flights] fare rules unavailable:", supplierMessage(e));
        return [] as FareRule[];
      }),
    ]);
  } catch (e) {
    throw mapSupplierFailure(e);
  }
  assertSellable(rp);

  const rules = await loadActiveMarkupRules();
  const { offer, pricing } = priceReprice(found.offer, rp, rules);
  const previousTotal = found.offer.fare.total;
  const priceChanged = rp.priceChanged || pricing.grandTotal !== previousTotal;

  const now = new Date();
  for (let attempt = 0; attempt < 5; attempt++) {
    const ref = generateFlightBookingRef();
    try {
      await FlightBooking.create({
        ref,
        customerId: input.customerId || null,
        status: "draft",
        searchRequest: found.request,
        offer,
        passengers: [],
        contact: null,
        pricing: {
          ...pricing,
          markupRuleId: pricing.markupRuleId,
          discount: 0,
          currency: "BDT",
          priceChangedFrom: priceChanged ? previousTotal : null,
        },
        supplier: {
          uniqueTransID: found.ref.uniqueTransID,
          itemCodeRef: rp.itemCodeRef,
          segmentCodeRefs: found.ref.segmentCodeRefs,
          brandedFareRefs: found.ref.brandedFareRefs ?? "",
          priceCodeRef: rp.priceCodeRef,
          bookable: rp.bookable,
          repricedAt: now,
        },
        holdIp: input.ip ?? null,
        timeline: [
          entry("draft"),
          ...(priceChanged
            ? [entry("note", `Price changed from ${previousTotal} to ${pricing.grandTotal}`)]
            : []),
        ],
      });
      return {
        ref,
        priceChanged,
        previousTotal: priceChanged ? previousTotal : null,
        total: pricing.grandTotal,
        fareRules,
      };
    } catch (e) {
      if ((e as { code?: number }).code === 11000) continue; // ref collision — draw another
      throw e;
    }
  }
  throw new FlightBookingError("supplier_error", "Could not allocate a booking reference. Try again.");
}

/** Fare rules for a booking the caller owns (the supplier is asked again; rules are never stored). */
export async function getFareRulesForOwner(ref: string): Promise<FareRule[]> {
  const b = await loadOwnedFlightBooking(ref);
  if (!b) throw new FlightBookingError("not_found");
  try {
    return await getSupplier().fareRules(offerRefOf(b), ctxFor(b));
  } catch (e) {
    console.error("[flights] fare rules unavailable:", supplierMessage(e));
    return [];
  }
}

/** The customer confirmed the changed total. Moves a repriced draft back to `details_complete` if details exist. */
export async function acceptPriceChange(ref: string): Promise<void> {
  const b = await mustLoad(ref);
  if (b.status !== "draft" && b.status !== "details_complete") throw new FlightBookingError("invalid_state");
  if (!priceAcceptanceRequired(b)) return;
  await note(b._id, `Price accepted at ${b.pricing.grandTotal}`, null, {
    status: { $in: ["draft", "details_complete"] },
    "pricing.grandTotal": b.pricing.grandTotal, // the total they saw is still the total
  });
  if (b.status === "draft" && b.passengers.length > 0 && b.contact) {
    await transition(b._id, "draft", "details_complete", { note: "Details re-confirmed after price change" });
  }
}

/** Validates (again) and stores passenger + contact details. Allowed in `draft` and `details_complete`. */
export async function saveFlightPassengers(
  ref: string,
  passengers: PassengerInput[],
  contact: ContactInput,
  opts: { customerId?: string | null } = {},
): Promise<void> {
  const b = await mustLoad(ref);
  if (b.status !== "draft" && b.status !== "details_complete") throw new FlightBookingError("invalid_state");
  if (priceAcceptanceRequired(b)) throw new FlightBookingError("price_not_accepted");
  if (b.needsAttention) throw new FlightBookingError("outcome_unknown");

  const checked = validateBookingDetails(passengers, contact, { offer: b.offer, searchRequest: b.searchRequest });
  if (!checked.ok) throw new FlightBookingError("invalid_details", checked.message);

  const moved = await transition(b._id, ["draft", "details_complete"], "details_complete", {
    set: { passengers: checked.data.passengers, contact: checked.data.contact },
    note: b.status === "details_complete" ? "Details updated" : undefined,
    // A booking being held right now (lease) must not have its passengers swapped under the supplier call.
    where: { needsAttention: null, $or: [{ holdExpiresAt: null }, { holdExpiresAt: { $lt: new Date() } }] },
  });
  if (!moved) throw new FlightBookingError("invalid_state");

  if (opts.customerId && !b.customerId) {
    await FlightBooking.updateOne({ _id: b._id, customerId: null }, { $set: { customerId: opts.customerId } });
  }
}

// ─── Hold ────────────────────────────────────────────────────────────────────

export type HoldOutcome =
  | { ok: true; status: "held" | "awaiting_payment"; holdExpiresAt: Date }
  | { ok: false; reason: "price_changed"; previousTotal: number; total: number }
  | { ok: false; reason: "deadline_too_close" | "outcome_unknown" | "unavailable" | "supplier_error" | "search_expired"; message: string };

/**
 * The supplier allows one Book per search. Atomically claim the booking's
 * search for this booking (idempotent for the same booking, so a retry is not
 * refused by us). false ⇒ another booking already used it: the customer must
 * search again. A search that no longer exists cannot be checked — allow it and
 * let the supplier decide.
 */
async function claimSearchForBook(b: IFlightBooking): Promise<boolean> {
  const sid = b.offer?.searchId;
  if (!sid || !Types.ObjectId.isValid(sid) || !/^[a-f0-9]{24}$/i.test(sid)) return true;
  const claimed = await FlightSearch.updateOne(
    { _id: sid, $or: [{ bookedBy: null }, { bookedBy: b._id }] },
    { $set: { bookedBy: b._id, bookedAt: new Date() } },
  );
  if (claimed.matchedCount > 0) return true;
  return !(await FlightSearch.exists({ _id: sid }));
}

/**
 * Prepares payment. Hold-then-ticket fares: reprice if stale, then Book (PNR).
 * Direct-ticket fares: nothing is sent to the supplier; the fare is merely
 * reserved on our side. Idempotent — a second call returns the existing hold.
 */
export async function holdOrPrepare(ref: string): Promise<HoldOutcome> {
  const first = await mustLoad(ref);
  if (first.status === "held" || first.status === "awaiting_payment") {
    if (first.holdExpiresAt && first.holdExpiresAt.getTime() > Date.now()) {
      return { ok: true, status: first.status, holdExpiresAt: first.holdExpiresAt };
    }
    throw new FlightBookingError("window_expired");
  }
  if (first.status !== "details_complete") throw new FlightBookingError("invalid_state");
  if (first.needsAttention) throw new FlightBookingError("outcome_unknown");
  if (!first.contact || first.passengers.length === 0) throw new FlightBookingError("invalid_details");
  if (priceAcceptanceRequired(first)) throw new FlightBookingError("price_not_accepted");

  // Claim: only one caller may run Book. The lease lives in holdExpiresAt (a
  // `details_complete` booking has no payment window of its own).
  const b = (await FlightBooking.findOneAndUpdate(
    {
      _id: first._id,
      status: "details_complete",
      needsAttention: null,
      $or: [{ holdExpiresAt: null }, { holdExpiresAt: { $lt: new Date() } }],
    },
    { $set: { holdExpiresAt: new Date(Date.now() + HOLD_LEASE_SEC * 1000) } },
    { returnDocument: "after" },
  ).lean()) as IFlightBooking | null;

  if (!b) {
    const again = await loadById(first._id);
    if (again && (again.status === "held" || again.status === "awaiting_payment") && again.holdExpiresAt) {
      return { ok: true, status: again.status, holdExpiresAt: again.holdExpiresAt };
    }
    throw new FlightBookingError("invalid_state", "Your booking is being processed. Please wait a moment.");
  }

  const releaseLease = () =>
    FlightBooking.updateOne({ _id: b._id, status: "details_complete" }, { $set: { holdExpiresAt: null } });

  try {
    const settings = await readSettings();
    const supplier = getSupplier();
    let current = b;

    // Fare still good? RePrice first if the last one is old.
    const maxAge = (current.supplier.bookable ? REPRICE_HOLD_MAX_AGE_MIN : REPRICE_DIRECT_MAX_AGE_MIN) * MIN;
    if (Date.now() - current.supplier.repricedAt.getTime() > maxAge) {
      const r = await repriceExisting(current, "details_complete");
      if (r.kind === "changed") {
        return { ok: false, reason: "price_changed", previousTotal: r.previousTotal, total: r.total };
      }
      current = r.booking;
    }

    // Direct-ticket: nothing held at the supplier yet.
    if (!current.supplier.bookable) {
      if (!env.FLIGHTS_DIRECT_TICKET) return { ok: false, reason: "unavailable", message: DEFAULT_MESSAGES.unavailable };
      if (!(await claimSearchForBook(current))) {
        await releaseLease();
        return { ok: false, reason: "search_expired", message: DEFAULT_MESSAGES.search_expired };
      }
      const exp = new Date(Date.now() + settings.holdMinutes * MIN);
      const moved = await transition(current._id, "details_complete", "awaiting_payment", {
        set: { holdExpiresAt: exp },
        note: "Direct-ticket fare — nothing held at the airline until payment",
      });
      if (!moved) throw new FlightBookingError("invalid_state");
      return { ok: true, status: "awaiting_payment", holdExpiresAt: exp };
    }

    // Hold-then-ticket: Book creates the PNR. One Book per supplier search — claim it first.
    if (!(await claimSearchForBook(current))) {
      await releaseLease();
      return { ok: false, reason: "search_expired", message: DEFAULT_MESSAGES.search_expired };
    }
    let result;
    try {
      result = await supplier.book(
        {
          ref: {
            uniqueTransID: current.supplier.uniqueTransID,
            itemCodeRef: current.supplier.itemCodeRef,
            priceCodeRef: current.supplier.priceCodeRef,
          },
          passengers: bookPassengers(current),
          contact: current.contact!,
        },
        ctxFor(current),
      );
    } catch (e) {
      if (e instanceof SupplierError && !e.outcomeUnknown) {
        await releaseLease();
        if (e.code === "price_changed" || e.code === "session_expired") {
          // Force a fresh RePrice on the next attempt.
          await FlightBooking.updateOne({ _id: current._id }, { $set: { "supplier.repricedAt": new Date(0) } });
        }
        const mapped = mapSupplierFailure(e);
        if (mapped.code === "price_changed") throw mapped;
        return {
          ok: false,
          reason: mapped.code === "unavailable" ? "unavailable" : mapped.code === "search_expired" ? "search_expired" : "supplier_error",
          message: mapped.message,
        };
      }
      // Timeout / unparseable: the PNR may exist. Block further attempts, tell staff.
      await flagAttention(
        current._id, "outcome_unknown",
        `Book returned no usable answer (${supplierMessage(e)}). A PNR may exist for uniqueTransID ${current.supplier.uniqueTransID}. Do not re-book without checking.`,
      );
      await FlightBooking.updateOne({ _id: current._id, status: "details_complete" }, { $set: { holdExpiresAt: null } });
      return { ok: false, reason: "outcome_unknown", message: DEFAULT_MESSAGES.outcome_unknown };
    }

    if (result.kind === "ticketed") {
      // We have NOT been paid, yet the airline issued tickets. Record everything, do not take money.
      await FlightBooking.updateOne(
        { _id: current._id },
        {
          $set: {
            tickets: result.tickets,
            holdExpiresAt: null,
            "supplier.pnr": result.pnr,
            "supplier.airlinePNRs": result.airlinePNRs,
            "supplier.bookingCodeRef": result.bookingCodeRef,
            "supplier.priceCodeRef": result.priceCodeRef,
            "supplier.itemCodeRef": result.itemCodeRef,
            "supplier.ticketCodeRef": result.ticketCodeRef,
          },
        },
      );
      await flagAttention(
        current._id, "outcome_unknown",
        `Book on a hold-then-ticket fare returned ISSUED tickets (PNR ${result.pnr}) before any payment. Unpaid ticket exists — staff must void it or collect payment.`,
      );
      return { ok: false, reason: "outcome_unknown", message: DEFAULT_MESSAGES.outcome_unknown };
    }

    // Persist every supplier reference in ONE write, together with the status change.
    const now = Date.now();
    const lastPnrCheckAt = new Date(now);
    const deadline = result.ticketingDeadline && result.ticketingDeadline.getTime() > now ? result.ticketingDeadline : null;
    const provisional = deadline
      ? paymentWindowEnd(now, settings.holdMinutes, deadline)
      : new Date(now + Math.min(settings.holdMinutes, 15) * MIN); // deadline unknown → short window until PNR answers
    const held = await transition(current._id, "details_complete", "held", {
      set: {
        holdExpiresAt: provisional,
        "supplier.pnr": result.pnr,
        "supplier.bookingCodeRef": result.bookingCodeRef,
        "supplier.priceCodeRef": result.priceCodeRef,
        "supplier.itemCodeRef": result.itemCodeRef,
        "supplier.airlinePNRs": result.airlinePNRs,
        "supplier.ticketingDeadline": deadline,
        "supplier.lastPnrCheckAt": lastPnrCheckAt,
      },
      note: `PNR ${result.pnr} held${deadline ? `, ticket by ${deadline.toISOString()}` : ""}${result.warnings.length ? ` (${result.warnings.join("; ")})` : ""}`,
    });
    if (!held) {
      // Booked at the supplier but our state moved (staff cancelled?). Keep the refs and shout.
      await FlightBooking.updateOne(
        { _id: current._id },
        {
          $set: {
            "supplier.pnr": result.pnr, "supplier.bookingCodeRef": result.bookingCodeRef,
            "supplier.priceCodeRef": result.priceCodeRef, "supplier.itemCodeRef": result.itemCodeRef,
            "supplier.airlinePNRs": result.airlinePNRs, "supplier.ticketingDeadline": deadline,
          },
        },
      );
      await flagAttention(current._id, "cancel_failed", `PNR ${result.pnr} was created but the booking changed state meanwhile — cancel it at the supplier.`);
      return { ok: false, reason: "supplier_error", message: DEFAULT_MESSAGES.supplier_error };
    }

    // No deadline in the Book answer → ask PNR (authoritative).
    let finalDeadline = deadline;
    let expiresAt = provisional;
    if (!finalDeadline) {
      try {
        const st = await supplier.pnr(holdRefOf(held)!, ctxFor(held));
        if (st.ticketingDeadline && st.ticketingDeadline.getTime() > Date.now()) {
          finalDeadline = st.ticketingDeadline;
          expiresAt = paymentWindowEnd(Date.now(), settings.holdMinutes, finalDeadline);
          await FlightBooking.updateOne(
            { _id: held._id, status: "held" },
            { $set: { "supplier.ticketingDeadline": finalDeadline, holdExpiresAt: expiresAt } },
          );
        } else {
          await note(held._id, "Ticketing deadline unknown after PNR — short payment window applied");
        }
      } catch (e) {
        console.error("[flights] PNR check after Book failed:", supplierMessage(e));
        await note(held._id, "PNR check after Book failed — short payment window applied");
      }
    }

    if (expiresAt.getTime() - Date.now() < MIN_WINDOW_MIN * MIN) {
      await cancelFlightHold(String(held._id), {
        by: null, byRole: "system", reason: "Ticketing deadline too close to hold the seats",
      });
      return { ok: false, reason: "deadline_too_close", message: DEFAULT_MESSAGES.deadline_too_close };
    }

    return { ok: true, status: "held", holdExpiresAt: expiresAt };
  } catch (e) {
    if (e instanceof FlightBookingError) {
      await releaseLease().catch(() => undefined);
      throw e;
    }
    // Anything unexpected between lease and result: do not guess.
    await releaseLease().catch(() => undefined);
    throw mapSupplierFailure(e);
  }
}

type RepriceOutcome =
  | { kind: "same"; booking: IFlightBooking }
  | { kind: "changed"; previousTotal: number; total: number };

/**
 * RePrice a stored booking. If our total is unchanged, refresh the refs and
 * stay in `from`. If it moved, drop the booking back to `draft` with the new
 * pricing so the customer must re-confirm.
 */
async function repriceExisting(
  b: IFlightBooking,
  from: FlightBookingStatus,
): Promise<RepriceOutcome> {
  let rp: RepriceResult;
  try {
    rp = await getSupplier().reprice(offerRefOf(b), ctxFor(b));
  } catch (e) {
    throw mapSupplierFailure(e);
  }
  assertSellable(rp);
  if (rp.bookable !== b.supplier.bookable) throw new FlightBookingError("unavailable");

  const rules = await loadActiveMarkupRules();
  const { offer, pricing } = priceReprice(b.offer, rp, rules);
  const supplierSet = {
    "supplier.priceCodeRef": rp.priceCodeRef,
    "supplier.itemCodeRef": rp.itemCodeRef,
    "supplier.repricedAt": new Date(),
  };

  if (pricing.grandTotal === b.pricing.grandTotal) {
    const updated = (await FlightBooking.findOneAndUpdate(
      { _id: b._id, status: from },
      { $set: supplierSet },
      { returnDocument: "after" },
    ).lean()) as IFlightBooking | null;
    if (!updated) throw new FlightBookingError("invalid_state");
    return { kind: "same", booking: updated };
  }

  const moved = await transition(b._id, from, "draft", {
    set: {
      ...supplierSet,
      offer,
      pricing: { ...pricing, discount: 0, currency: "BDT", priceChangedFrom: b.pricing.grandTotal },
      holdExpiresAt: null,
    },
    note: `Price changed from ${b.pricing.grandTotal} to ${pricing.grandTotal}`,
  });
  if (!moved) throw new FlightBookingError("invalid_state");
  return { kind: "changed", previousTotal: b.pricing.grandTotal, total: pricing.grandTotal };
}

// ─── Payment ─────────────────────────────────────────────────────────────────

export async function startFlightPayment(ref: string): Promise<{ gatewayUrl: string; holdExpiresAt: Date }> {
  let b = await mustLoad(ref);
  if (b.status !== "held" && b.status !== "awaiting_payment") {
    throw new FlightBookingError("invalid_state");
  }
  const contact = b.contact;
  if (!contact || b.passengers.length === 0) throw new FlightBookingError("invalid_details");
  if (!b.holdExpiresAt || b.holdExpiresAt.getTime() - Date.now() < MIN_PAY_START_MIN * MIN) {
    throw new FlightBookingError("window_expired");
  }
  let windowEnd: Date = b.holdExpiresAt;
  if (!isPaymentConfigured()) throw new FlightBookingError("payment_unavailable");

  const supplier = getSupplier();

  // Customer sat on the page? Confirm the hold is alive and the deadline has not moved.
  if (b.supplier.bookable && (!b.supplier.lastPnrCheckAt || Date.now() - b.supplier.lastPnrCheckAt.getTime() > PNR_RECHECK_MIN * MIN)) {
    const hold = holdRefOf(b);
    if (!hold) throw new FlightBookingError("invalid_state");
    try {
      const st = await supplier.pnr(hold, ctxFor(b));
      const deadline = st.ticketingDeadline ?? b.supplier.ticketingDeadline;
      const cap = deadline ? deadline.getTime() - DEADLINE_BUFFER_MIN * MIN : Infinity;
      const newExp = new Date(Math.min(windowEnd.getTime(), cap));
      await FlightBooking.updateOne(
        { _id: b._id, status: "held" },
        { $set: { "supplier.lastPnrCheckAt": new Date(), "supplier.ticketingDeadline": deadline, holdExpiresAt: newExp } },
      );
      if (newExp.getTime() - Date.now() < MIN_PAY_START_MIN * MIN) throw new FlightBookingError("window_expired");
      windowEnd = newExp;
    } catch (e) {
      if (e instanceof FlightBookingError) throw e;
      throw mapSupplierFailure(e);
    }
  }

  // Direct-ticket: the fare is only as good as the last RePrice.
  if (!b.supplier.bookable && Date.now() - b.supplier.repricedAt.getTime() > REPRICE_DIRECT_MAX_AGE_MIN * MIN) {
    const r = await repriceExisting(b, "awaiting_payment");
    if (r.kind === "changed") throw new FlightBookingError("price_changed");
    b = r.booking;
  }

  const amount = b.pricing.grandTotal;
  const tranId = makeTranId(b.ref);
  const payment = await Payment.create({
    bookingModel: "FlightBooking",
    bookingId: b._id,
    tranId,
    amount,
    currency: b.pricing.currency,
    status: "initiated",
  });

  const first = b.offer.legs[0];
  const lastLeg = b.offer.legs[b.offer.legs.length - 1];
  const route = b.offer.legs.length === 1 ? `${first.from}→${first.to}` : `${first.from}→${first.to}…${lastLeg.to}`;
  const session = await createSession({
    tranId,
    amount,
    currency: b.pricing.currency,
    bookingRef: b.ref,
    customerName: leadName(b),
    customerEmail: contact.email,
    customerPhone: `${contact.phoneCountryCode}${contact.phone}`,
    productName: `Flight ${route} · ${first.segments[0]?.flightNumber ?? b.offer.platingCarrier}`,
  });

  if (!session.ok || !session.gatewayUrl) {
    payment.status = "failed";
    payment.failureReason = session.error;
    await payment.save();
    throw new FlightBookingError("supplier_error", session.error ?? "Could not start the payment.");
  }

  // Someone on the gateway page is paying, not abandoning: extend the window by
  // the grace period, but never past the cap (hold age ceiling, deadline − 15 min).
  const settings = await readSettings();
  const heldAt = [...b.timeline].reverse().find((t) => t.status === "held" || t.status === "awaiting_payment")?.at ?? b.createdAt;
  const ceiling = new Date(heldAt).getTime() + (settings.holdMinutes + GATEWAY_GRACE_MIN) * MIN;
  const deadlineCap = b.supplier.ticketingDeadline
    ? b.supplier.ticketingDeadline.getTime() - GRACE_DEADLINE_BUFFER_MIN * MIN
    : Infinity;
  const wanted = Math.min(Date.now() + GATEWAY_GRACE_MIN * MIN, ceiling, deadlineCap);

  const updated = (await FlightBooking.findOneAndUpdate(
    { _id: b._id, status: { $in: ["held", "awaiting_payment"] } },
    { $set: { paymentId: payment._id }, ...(wanted > windowEnd.getTime() ? { $max: { holdExpiresAt: new Date(wanted) } } : {}) },
    { returnDocument: "after" },
  ).lean()) as IFlightBooking | null;

  return { gatewayUrl: session.gatewayUrl, holdExpiresAt: updated?.holdExpiresAt ?? windowEnd };
}

/** A failed / cancelled gateway attempt. The hold stays so the customer can try again until the window ends. */
export async function failFlightPayment(flightBookingId: string, reason: string): Promise<void> {
  await connectDB();
  await note(flightBookingId, `Payment attempt failed: ${reason}`, null, {
    status: { $in: ["held", "awaiting_payment"] },
  });
}

export interface FlightPaidOutcome {
  ok: boolean;
  alreadyDone?: boolean;
  /** Paid, but no ticket can be issued — a refund is being made. */
  refunding?: boolean;
}

/**
 * Called once the gateway has validated a payment. Idempotent: the IPN and the
 * browser redirect may both arrive, concurrently, and only one of them moves
 * the booking to `paid` and starts ticketing.
 */
export async function flightPaid(flightBookingId: string, paymentId: string): Promise<FlightPaidOutcome> {
  await connectDB();
  const pre = await loadById(flightBookingId);
  if (!pre) return { ok: false };

  const payment = await Payment.findById(paymentId);
  const amountOk = payment ? Math.abs(payment.amount - pre.pricing.grandTotal) < 1 : false;

  // A hold-then-ticket booking whose ticketing deadline has passed cannot be ticketed.
  const deadlinePassed =
    pre.supplier.bookable && pre.supplier.ticketingDeadline != null && pre.supplier.ticketingDeadline.getTime() < Date.now();

  if (amountOk && !deadlinePassed) {
    const paid = await transition(flightBookingId, ["held", "awaiting_payment"], "paid", {
      set: { paymentId, holdExpiresAt: null },
      note: `Payment ${payment?.tranId ?? paymentId} received`,
    });
    if (paid) {
      afterResponse(async () => {
        await issueTickets(flightBookingId);
      });
      return { ok: true };
    }
  } else if (payment && !amountOk) {
    const diverted = await divertToRefund(flightBookingId, ["held", "awaiting_payment"], paymentId, "price_mismatch",
      `Paid ${payment.amount} but the booking total is ${pre.pricing.grandTotal}`);
    if (diverted) return { ok: false, refunding: true };
  } else if (deadlinePassed) {
    const diverted = await divertToRefund(flightBookingId, ["held", "awaiting_payment"], paymentId, "paid_after_expiry",
      "Paid after the airline's ticketing deadline");
    if (diverted) return { ok: false, refunding: true };
  }

  // Did not transition. Work out why.
  const b = await loadById(flightBookingId);
  if (!b) return { ok: false };

  if (["paid", "ticketing", "ticketed"].includes(b.status)) {
    if (b.paymentId && String(b.paymentId) === String(paymentId)) return { ok: true, alreadyDone: true };
    // A second, different payment for a booking that is already paid: refund the duplicate.
    await refundDuplicatePayment(b, paymentId);
    return { ok: true, alreadyDone: true };
  }

  if (["cancelled", "expired", "draft", "details_complete"].includes(b.status)) {
    const diverted = await divertToRefund(
      flightBookingId, ["cancelled", "expired", "draft", "details_complete"], paymentId, "paid_after_expiry",
      `Payment ${payment?.tranId ?? paymentId} arrived when the booking was ${b.status}`,
    );
    if (diverted) return { ok: false, refunding: true };
  }

  const latest = await loadById(flightBookingId);
  if (latest && ["refund_due", "refunded"].includes(latest.status) && String(latest.paymentId) === String(paymentId)) {
    return { ok: false, alreadyDone: true, refunding: true };
  }
  if (latest && ["refund_due", "refunded"].includes(latest.status)) {
    await refundDuplicatePayment(latest, paymentId);
    return { ok: false, alreadyDone: true, refunding: true };
  }
  return { ok: false };
}

/** Money taken, no ticket possible: move to refund_due, flag it, refund automatically. */
async function divertToRefund(
  id: Id,
  from: FlightBookingStatus[],
  paymentId: string,
  reason: AttentionReason,
  text: string,
): Promise<boolean> {
  const moved = await transition(id, from, "refund_due", {
    set: {
      paymentId,
      holdExpiresAt: null,
      needsAttention: { reason, note: text, since: new Date() },
    },
    note: text,
  });
  if (!moved) return false;
  console.error(`[flights] ${sid(id)} → refund_due (${reason}): ${text}`);
  await autoRefund(id, text);
  return true;
}

/** A second successful payment for an already-paid booking — return it. */
async function refundDuplicatePayment(b: IFlightBooking, paymentId: string): Promise<void> {
  try {
    const payment = await Payment.findById(paymentId);
    if (!payment || payment.status !== "success") return;
    const refunded = payment.refunds.reduce((s, r) => s + r.amount, 0);
    const amount = payment.amount - refunded;
    if (amount <= 0) return;
    await note(b._id, `Duplicate payment ${payment.tranId} (${money(amount)}) — refunding`);
    if (!payment.bankTranId) {
      await flagAttention(b._id, "refund_failed", `Duplicate payment ${payment.tranId} needs a manual refund (no bank transaction id).`);
      return;
    }
    // Claim the refund on the payment row first so two callers cannot both send it.
    const claimed = await Payment.updateOne(
      { _id: payment._id, "refunds.0": { $exists: false } },
      { $push: { refunds: { amount, reason: "Duplicate payment", at: new Date() } } },
    );
    if (claimed.modifiedCount === 0) return;
    const res = await refundPayment(payment.bankTranId, amount, `Duplicate payment for ${b.ref}`);
    if (!res.ok) {
      await Payment.updateOne({ _id: payment._id }, { $set: { refunds: [] } });
      await flagAttention(b._id, "refund_failed", `Duplicate payment ${payment.tranId} refund failed: ${res.error}`);
    } else if (res.refundRefId) {
      await Payment.updateOne({ _id: payment._id, "refunds.0": { $exists: true } }, { $set: { "refunds.0.refundRefId": res.refundRefId } });
    }
  } catch (e) {
    console.error("[flights] duplicate refund failed:", e);
  }
}

// ─── Refunds ─────────────────────────────────────────────────────────────────

/**
 * Refunds the booking's successful payment in full and moves refund_due →
 * refunded. A lock (`refund` set before the gateway call) stops concurrent
 * callers from refunding twice; on failure it is released and `refund_failed`
 * is flagged.
 */
async function autoRefund(id: Id, reason: string): Promise<{ ok: boolean; error?: string }> {
  const b = await loadById(id);
  if (!b || b.status !== "refund_due") return { ok: false, error: "Booking is not awaiting a refund." };
  if (b.refund) return { ok: false, error: "A refund is already in progress or recorded." };

  const payment = b.paymentId ? await Payment.findById(b.paymentId) : null;
  const fail = async (error: string) => {
    await flagAttention(b._id, "refund_failed", error);
    return { ok: false, error };
  };
  if (!payment || payment.status !== "success") return fail("No successful payment found to refund.");

  const already = payment.refunds.reduce((s, r) => s + r.amount, 0);
  const amount = payment.amount - already;
  if (amount <= 0) {
    await transition(b._id, "refund_due", "refunded", { set: { needsAttention: null }, note: "Payment was already fully refunded" });
    return { ok: true };
  }
  if (!payment.bankTranId) return fail("No bank transaction id on the payment — refund manually in the gateway dashboard.");

  const lock = await FlightBooking.findOneAndUpdate(
    { _id: b._id, status: "refund_due", refund: null },
    { $set: { refund: { amount, at: new Date(), gatewayRef: null, by: null } } },
  ).lean();
  if (!lock) return { ok: false, error: "A refund is already in progress." };

  let res: Awaited<ReturnType<typeof refundPayment>>;
  try {
    res = await refundPayment(payment.bankTranId, amount, reason);
  } catch (e) {
    res = { ok: false, error: supplierMessage(e) };
  }
  if (!res.ok) {
    await FlightBooking.updateOne({ _id: b._id, status: "refund_due" }, { $set: { refund: null } });
    return fail(`Gateway refund failed: ${res.error ?? "unknown error"}`);
  }

  await Payment.updateOne(
    { _id: payment._id },
    { $push: { refunds: { amount, refundRefId: res.refundRefId, reason, at: new Date() } } },
  );
  const done = await transition(b._id, "refund_due", "refunded", {
    set: { "refund.gatewayRef": res.refundRefId ?? null, needsAttention: null },
    note: `Refunded ${money(amount)}${res.refundRefId ? ` (ref ${res.refundRefId})` : ""}`,
  });
  if (done) {
    afterResponse(async () => {
      await mailCustomer(done, "flight-refund", flightRefundTemplate(emailDataFor(done, { refundAmount: money(amount), reason })));
    });
    await audit({
      actor: null, action: "flight.refund", entity: "FlightBooking", entityId: String(b._id),
      after: { amount, reason },
    });
  }
  return { ok: true };
}

// ─── Ticketing ───────────────────────────────────────────────────────────────

export type IssueState =
  | "ticketed"
  | "not_claimed"        // somebody else already holds / finished the claim
  | "outcome_unknown"    // timed out — stays `ticketing`, never retried automatically
  | "failed"             // definite failure — back to `paid` + attention (staff retry)
  | "refunded_pending"   // direct-ticket failed — refund_due
  | "needs_review";      // got an answer we cannot trust (unexpected hold / no ticket numbers)

const hasNumbers = (tickets: IssuedTicket[]) => tickets.some((t) => t.ticketNumbers.length > 0);

/** Marks the booking ticketed and tells the customer. Returns true for the caller that made the change. */
async function finishTicketed(
  id: Id,
  data: {
    tickets: IssuedTicket[];
    ticketCodeRef?: string | null;
    by?: string | null;
    noteText: string;
    supplierSet?: Record<string, unknown>;
  },
): Promise<boolean> {
  const done = await transition(id, ["ticketing", "paid"], "ticketed", {
    set: {
      tickets: data.tickets,
      needsAttention: null,
      holdExpiresAt: null,
      ...(data.ticketCodeRef ? { "supplier.ticketCodeRef": data.ticketCodeRef } : {}),
      ...(data.supplierSet ?? {}),
    },
    note: data.noteText,
    by: data.by,
  });
  if (!done) return false;
  if (done.tickets.length < done.passengers.length) {
    await note(done._id, `Only ${done.tickets.length} of ${done.passengers.length} passengers have ticket entries — check at the supplier.`);
  }
  await mailCustomer(done, "flight-ticketed", flightTicketedTemplate(emailDataFor(done)));
  await audit({
    actor: null, action: "flight.ticketed", entity: "FlightBooking", entityId: String(done._id),
    after: { pnr: done.supplier.pnr, tickets: done.tickets.length },
  });
  return true;
}

/**
 * paid → ticketing → ticketed. The claim is atomic, so a concurrent IPN, the
 * redirect and the cron cannot each call the supplier. The mutation is called
 * AT MOST ONCE per claim and is never retried here: on a timeout we stay in
 * `ticketing` with `outcome_unknown` and let reconcile / staff decide.
 */
export async function issueTickets(flightBookingId: string): Promise<{ state: IssueState }> {
  await connectDB();
  const claimed = await transition(flightBookingId, "paid", "ticketing", {
    set: { lastTicketingAttemptAt: new Date() },
    inc: { ticketingAttempts: 1 },
    note: "Ticketing started",
  });
  if (!claimed) return { state: "not_claimed" };

  const supplier = getSupplier();
  const direct = !claimed.supplier.bookable;

  try {
    if (!direct) {
      const hold = holdRefOf(claimed);
      if (!hold) {
        await FlightBooking.updateOne({ _id: claimed._id, status: "ticketing" }, { $set: { status: "paid" } });
        await flagAttention(claimed._id, "ticketing_failed", "Paid, but this booking has no PNR to ticket.");
        return { state: "failed" };
      }
      const res = await supplier.issueTicket(hold, ctxFor(claimed));
      if (!hasNumbers(res.tickets)) {
        // The supplier said OK without ticket numbers. Do not guess; reconcile will look.
        await flagAttention(claimed._id, "outcome_unknown", "NewTicket answered without ticket numbers — reconcile with the ticketing report.");
        return { state: "needs_review" };
      }
      await finishTicketed(claimed._id, {
        tickets: res.tickets, ticketCodeRef: res.ticketCodeRef, noteText: `Ticketed (${res.tickets.length} tickets)`,
      });
      return { state: "ticketed" };
    }

    // Direct-ticket: the Book call IS the purchase.
    const res = await supplier.book(
      {
        ref: {
          uniqueTransID: claimed.supplier.uniqueTransID,
          itemCodeRef: claimed.supplier.itemCodeRef,
          priceCodeRef: claimed.supplier.priceCodeRef,
        },
        passengers: bookPassengers(claimed),
        contact: claimed.contact!,
      },
      ctxFor(claimed),
    );
    const refs = {
      "supplier.pnr": res.pnr,
      "supplier.airlinePNRs": res.airlinePNRs,
      "supplier.bookingCodeRef": res.bookingCodeRef,
      "supplier.priceCodeRef": res.priceCodeRef,
      "supplier.itemCodeRef": res.itemCodeRef,
    };
    if (res.kind !== "ticketed" || !hasNumbers(res.tickets)) {
      await FlightBooking.updateOne({ _id: claimed._id }, { $set: refs });
      await flagAttention(
        claimed._id, "ticketing_failed",
        `Direct-ticket Book returned ${res.kind === "held" ? "a hold (PNR " + res.pnr + ") instead of tickets" : "no ticket numbers"}. Money taken; staff must decide: ticket, cancel and refund.`,
      );
      return { state: "needs_review" };
    }
    await finishTicketed(claimed._id, {
      tickets: res.tickets, ticketCodeRef: res.ticketCodeRef, supplierSet: refs,
      noteText: `Ticketed by direct Book (${res.tickets.length} tickets)`,
    });
    return { state: "ticketed" };
  } catch (e) {
    if (e instanceof SupplierError && !e.outcomeUnknown) {
      const text = `${direct ? "Book" : "NewTicket"} failed: ${e.code} — ${e.message}`;
      if (direct) {
        // Nothing was issued and nothing is held: give the money back.
        await divertToRefund(claimed._id, ["ticketing"], String(claimed.paymentId), "ticketing_failed", text);
        return { state: "refunded_pending" };
      }
      // Definitely not ticketed (e.g. insufficient agent balance): back to `paid` so staff can retry.
      await transition(claimed._id, "ticketing", "paid", {
        set: { needsAttention: { reason: "ticketing_failed", note: text, since: new Date() } },
        note: text,
      });
      console.error(`[flights] ${claimed.ref} ticketing failed: ${text}`);
      return { state: "failed" };
    }
    // Timeout or something we cannot classify: the supplier may have acted. Never retry.
    await flagAttention(
      claimed._id, "outcome_unknown",
      `${direct ? "Book" : "NewTicket"} had no usable answer (${supplierMessage(e)}). Do NOT retry before checking the supplier's ticketing report.`,
    );
    return { state: "outcome_unknown" };
  }
}

export type ReconcileState = "ticketed" | "pending" | "needs_staff" | "supplier_error" | "skipped";

/**
 * Looks the booking up in the supplier's ticketing report. Issued with ticket
 * numbers → ticketed. Nothing after RECONCILE_GIVE_UP_MIN → leave it flagged for staff.
 */
export async function reconcileTicketing(flightBookingId: string): Promise<{ state: ReconcileState; detail?: string }> {
  const b = await loadById(flightBookingId);
  if (!b || b.status !== "ticketing") return { state: "skipped" };

  let report;
  try {
    report = await getSupplier().ticketingReport(b.supplier.uniqueTransID, ctxFor(b));
  } catch (e) {
    console.error("[flights] reconcile failed:", supplierMessage(e));
    await FlightBooking.updateOne({ _id: b._id }, { $set: { "supplier.lastPnrCheckAt": new Date() } });
    return { state: "supplier_error", detail: supplierMessage(e) };
  }
  await FlightBooking.updateOne({ _id: b._id }, { $set: { "supplier.lastPnrCheckAt": new Date() } });

  if (report && /issued|ticketed/i.test(report.status) && hasNumbers(report.tickets)) {
    const did = await finishTicketed(b._id, {
      tickets: report.tickets,
      supplierSet: report.pnr ? { "supplier.pnr": report.pnr } : undefined,
      noteText: "Ticketing confirmed by the supplier's ticketing report",
    });
    return { state: did ? "ticketed" : "skipped" };
  }

  if (report && /cancel|refund|void/i.test(report.status)) {
    await flagAttention(b._id, "ticketing_failed", `Supplier reports this booking as "${report.status}" — paid but not ticketed. Staff decision needed.`);
    return { state: "needs_staff", detail: report.status };
  }

  const since = b.lastTicketingAttemptAt?.getTime() ?? b.updatedAt.getTime();
  if (Date.now() - since > RECONCILE_GIVE_UP_MIN * MIN) {
    if (!b.needsAttention) {
      await flagAttention(b._id, "outcome_unknown", `No ticket in the supplier's report ${RECONCILE_GIVE_UP_MIN}+ minutes after ticketing started. Staff decision needed.`);
    }
    return { state: "needs_staff" };
  }
  return { state: "pending" };
}

// ─── Cancel ──────────────────────────────────────────────────────────────────

export interface CancelOpts {
  by: string | null;
  byRole: string;
  reason: string;
  /** `expired` for sweeper timeouts. */
  finalStatus?: "cancelled" | "expired";
  actor?: SessionUser | null;
}

/**
 * Cancels an unpaid booking. `held`: the local state flips first (so a payment
 * landing now takes the refund path), then the supplier PNR is cancelled. If
 * the supplier cancel fails we flag `cancel_failed` and either keep the local
 * cancellation (deadline already passed — the airline will drop the PNR) or put
 * the booking back to `held` so the cancel can be retried.
 */
export async function cancelFlightHold(
  refOrId: string,
  opts: CancelOpts,
): Promise<{ ok: boolean; status: FlightBookingStatus; supplierCancelled: boolean }> {
  const b = await mustLoad(refOrId);
  const cancellable: FlightBookingStatus[] = ["held", "awaiting_payment", "details_complete", "draft"];
  if (!cancellable.includes(b.status)) throw new FlightBookingError("invalid_state", "This booking can no longer be cancelled here.");
  if ((b.status === "draft" || b.status === "details_complete") && b.needsAttention?.reason === "outcome_unknown") {
    throw new FlightBookingError("outcome_unknown");
  }

  const final = opts.finalStatus ?? "cancelled";
  const wasHeld = b.status === "held";
  const moved = await transition(b._id, b.status, final, {
    set: {
      holdExpiresAt: null,
      cancellation: { by: opts.by, byRole: opts.byRole, reason: opts.reason, at: new Date() },
    },
    note: opts.reason,
    by: opts.by,
  });
  if (!moved) throw new FlightBookingError("invalid_state", "This booking changed while cancelling. Please refresh.");

  let supplierCancelled = false;
  let status: FlightBookingStatus = final;
  let ok = true;

  const hold = wasHeld ? holdRefOf(b) : null;
  if (hold) {
    try {
      const r = await getSupplier().cancel(hold, ctxFor(b));
      if (!r.cancelled) throw new Error("Supplier answered cancelled=false");
      supplierCancelled = true;
      await note(b._id, "PNR cancelled at the supplier");
    } catch (e) {
      const text = `Supplier cancel of PNR ${hold.pnr} failed: ${supplierMessage(e)}`;
      await flagAttention(b._id, "cancel_failed", text);
      const deadlinePassed = b.supplier.ticketingDeadline != null && b.supplier.ticketingDeadline.getTime() < Date.now();
      if (!deadlinePassed) {
        // The PNR is still alive: put the hold back so cancel can be retried.
        const back = await transition(b._id, final, "held", {
          set: { holdExpiresAt: b.holdExpiresAt, cancellation: null },
          note: "Cancel failed at the supplier — hold restored",
        });
        if (back) {
          status = "held";
          ok = false;
        }
      }
    }
  }

  if (ok && opts.byRole !== "system") {
    const fresh = await loadById(b._id);
    if (fresh) {
      afterResponse(() => mailCustomer(fresh, "flight-cancelled", flightCancelledTemplate(emailDataFor(fresh, { reason: opts.reason }))));
    }
  }
  await audit({
    actor: opts.actor ?? null, action: "flight.cancel", entity: "FlightBooking", entityId: String(b._id),
    reason: opts.reason, after: { status, supplierCancelled },
  });
  return { ok, status, supplierCancelled };
}

async function hasSuccessfulPayment(id: Id): Promise<Types.ObjectId | null> {
  const p = await Payment.findOne({ bookingModel: "FlightBooking", bookingId: id, status: "success" }).select("_id").lean();
  return p?._id ?? null;
}

/** Expires one booking if its window has passed unpaid. Used by page loads (best effort). */
async function expireIfDue(b: IFlightBooking): Promise<boolean> {
  if (!["held", "awaiting_payment"].includes(b.status)) return false;
  if (!b.holdExpiresAt || b.holdExpiresAt.getTime() >= Date.now()) return false;
  const paid = await hasSuccessfulPayment(b._id);
  if (paid) {
    await flightPaid(String(b._id), String(paid));
    return true;
  }
  await cancelFlightHold(String(b._id), {
    by: null, byRole: "system", reason: "Payment not completed in time", finalStatus: "expired",
  });
  return true;
}

// ─── Sweeper ─────────────────────────────────────────────────────────────────

export interface SweepResult {
  expired: number;
  repairedPayments: number;
  ticketingStarted: number;
  reconciled: number;
  refundsRetried: number;
  staleDrafts: number;
  errors: number;
}

const BATCH = 25;

/** Cron entry point. Per-booking try/catch; bounded batches; never retries a supplier mutation. */
export async function sweepFlights(): Promise<SweepResult> {
  await connectDB();
  const out: SweepResult = {
    expired: 0, repairedPayments: 0, ticketingStarted: 0, reconciled: 0, refundsRetried: 0, staleDrafts: 0, errors: 0,
  };
  const now = Date.now();
  const guard = async (label: string, id: Id, fn: () => Promise<void>) => {
    try {
      await fn();
    } catch (e) {
      out.errors++;
      console.error(`[flights] sweep ${label} ${sid(id)} failed:`, e);
    }
  };

  // 1 · holds past their window with no successful payment
  const expiring = (await FlightBooking.find({
    status: { $in: ["held", "awaiting_payment"] },
    holdExpiresAt: { $lt: new Date(now) },
  }).sort({ holdExpiresAt: 1 }).limit(BATCH).lean()) as IFlightBooking[];
  for (const b of expiring) {
    await guard("expire", b._id, async () => {
      const paid = await hasSuccessfulPayment(b._id);
      if (paid) {
        // Payment succeeded but the booking never moved — repair instead of cancelling.
        await flightPaid(String(b._id), String(paid));
        out.repairedPayments++;
        return;
      }
      await cancelFlightHold(String(b._id), {
        by: null, byRole: "system", reason: "Payment not completed in time", finalStatus: "expired",
      });
      out.expired++;
    });
  }

  // Abandoned drafts: nothing held anywhere, just tidy up.
  const staleCutoff = new Date(now - 24 * 60 * MIN);
  const stale = await FlightBooking.updateMany(
    { status: { $in: ["draft", "details_complete"] }, updatedAt: { $lt: staleCutoff }, needsAttention: null },
    { $set: { status: "expired", holdExpiresAt: null }, $push: { timeline: entry("expired", "Abandoned checkout") } },
  );
  out.staleDrafts = stale.modifiedCount;

  // 2 · paid but never ticketed (crash between payment and ticketing). Only first attempts:
  // anything that has already tried ticketing is a staff / reconcile matter.
  const paidIdle = (await FlightBooking.find({
    status: "paid", ticketingAttempts: 0, needsAttention: null,
    updatedAt: { $lt: new Date(now - 60_000) },
  }).limit(BATCH).select("_id").lean()) as Pick<IFlightBooking, "_id">[];
  for (const b of paidIdle) {
    await guard("issue", b._id, async () => {
      const r = await issueTickets(String(b._id));
      if (r.state !== "not_claimed") out.ticketingStarted++;
    });
  }

  // 3 · ticketing for a while → ask the supplier what happened
  const twoMin = new Date(now - 2 * MIN);
  const ticketing = (await FlightBooking.find({
    status: "ticketing",
    lastTicketingAttemptAt: { $lt: twoMin },
    $or: [{ "supplier.lastPnrCheckAt": null }, { "supplier.lastPnrCheckAt": { $lt: twoMin } }],
  }).limit(BATCH).select("_id").lean()) as Pick<IFlightBooking, "_id">[];
  for (const b of ticketing) {
    await guard("reconcile", b._id, async () => {
      const r = await reconcileTicketing(String(b._id));
      if (r.state !== "skipped") out.reconciled++;
    });
  }

  // 4 · refunds that were never made
  const refunds = (await FlightBooking.find({ status: "refund_due", refund: null }).limit(BATCH).select("_id").lean()) as Pick<IFlightBooking, "_id">[];
  for (const b of refunds) {
    await guard("refund", b._id, async () => {
      await autoRefund(b._id, "Refund for a flight booking that could not be completed");
      out.refundsRetried++;
    });
  }

  return out;
}

// ─── Staff operations ────────────────────────────────────────────────────────

const STAFF_ROLE = (u: SessionUser) => `${u.role}${u.platformRole ? `:${u.platformRole}` : ""}`;

/**
 * Safe retry of ticketing: first asks the supplier whether tickets already
 * exist (and records them if so); only if the report says not issued does it
 * call NewTicket / Book again. Refuses when the supplier cannot be asked.
 */
export async function staffRetryTicketing(
  id: string,
  staff: SessionUser,
): Promise<{ result: "already_issued" | "retried"; state?: IssueState }> {
  const b = await mustLoad(id);
  if (!b.needsAttention || !["ticketing", "paid"].includes(b.status)) {
    throw new FlightBookingError("invalid_state", "Retry is only for flagged bookings that are paid or ticketing.");
  }

  let report;
  try {
    report = await getSupplier().ticketingReport(b.supplier.uniqueTransID, ctxFor(b));
  } catch (e) {
    throw new FlightBookingError("supplier_error", `Could not verify with the supplier first (${supplierMessage(e)}). Not retrying.`);
  }

  if (report && /issued|ticketed/i.test(report.status)) {
    if (!hasNumbers(report.tickets)) {
      throw new FlightBookingError("invalid_state", "The supplier shows this as Issued but returned no ticket numbers. Record them manually and mark resolved.");
    }
    await finishTicketed(b._id, {
      tickets: report.tickets, by: staff.id,
      supplierSet: report.pnr ? { "supplier.pnr": report.pnr } : undefined,
      noteText: "Already issued at the supplier — recorded by staff retry",
    });
    await audit({ actor: staff, action: "flight.retry_ticketing", entity: "FlightBooking", entityId: String(b._id), after: { result: "already_issued" } });
    return { result: "already_issued" };
  }

  if (b.status === "ticketing") {
    const back = await transition(b._id, "ticketing", "paid", {
      note: `Staff confirmed not issued at the supplier (report: ${report?.status ?? "no record"}) — retrying`,
      by: staff.id,
      set: { needsAttention: null },
    });
    if (!back) throw new FlightBookingError("invalid_state");
  } else {
    await FlightBooking.updateOne(
      { _id: b._id, status: "paid" },
      { $set: { needsAttention: null }, $push: { timeline: entry("note", "Staff retry", staff.id) } },
    );
  }
  const r = await issueTickets(String(b._id));
  await audit({
    actor: staff, action: "flight.retry_ticketing", entity: "FlightBooking", entityId: String(b._id),
    after: { result: "retried", state: r.state, role: STAFF_ROLE(staff) },
  });
  return { result: "retried", state: r.state };
}

export async function staffReconcile(id: string, staff: SessionUser) {
  const b = await mustLoad(id);
  const r = await reconcileTicketing(String(b._id));
  await audit({ actor: staff, action: "flight.reconcile", entity: "FlightBooking", entityId: String(b._id), after: r });
  return r;
}

/** Re-reads the PNR and stores the (authoritative) ticketing deadline. */
export async function staffRefreshPnr(
  id: string,
  staff: SessionUser,
): Promise<{ status: string; ticketingDeadline: Date | null }> {
  const b = await mustLoad(id);
  const hold = holdRefOf(b);
  if (!hold) throw new FlightBookingError("invalid_state", "This booking has no PNR yet.");
  let st;
  try {
    st = await getSupplier().pnr(hold, ctxFor(b));
  } catch (e) {
    throw mapSupplierFailure(e);
  }
  await FlightBooking.updateOne(
    { _id: b._id },
    {
      $set: {
        "supplier.lastPnrCheckAt": new Date(),
        ...(st.ticketingDeadline ? { "supplier.ticketingDeadline": st.ticketingDeadline } : {}),
      },
      $push: { timeline: entry("note", `PNR refreshed by staff: ${st.status}${st.ticketingDeadline ? `, deadline ${st.ticketingDeadline.toISOString()}` : ""}`, staff.id) },
    },
  );
  await audit({ actor: staff, action: "flight.refresh_pnr", entity: "FlightBooking", entityId: String(b._id), after: { status: st.status } });
  return { status: st.status, ticketingDeadline: st.ticketingDeadline };
}

export async function staffMarkResolved(id: string, staff: SessionUser, text: string): Promise<void> {
  const b = await mustLoad(id);
  if (!text.trim()) throw new FlightBookingError("invalid_details", "Add a note explaining how this was resolved.");
  if (!b.needsAttention) return;
  await FlightBooking.updateOne(
    { _id: b._id },
    { $set: { needsAttention: null }, $push: { timeline: entry("note", `Resolved by staff: ${text.trim()}`, staff.id) } },
  );
  await audit({
    actor: staff, action: "flight.resolve", entity: "FlightBooking", entityId: String(b._id),
    before: b.needsAttention, reason: text.trim(),
  });
}

export async function staffCancelHold(id: string, staff: SessionUser, reason: string) {
  const r = await cancelFlightHold(id, { by: staff.id, byRole: STAFF_ROLE(staff), reason, actor: staff });
  return r;
}

/**
 * Records a refund against the booking's payment. Uses the gateway unless
 * `manual` (refund already made elsewhere). Amount may be partial; the booking
 * moves to `refunded` when it is a `refund_due` booking or the whole payment
 * has been returned.
 */
export async function staffRecordRefund(
  id: string,
  staff: SessionUser,
  amount: number,
  text: string,
  opts: { manual?: boolean } = {},
): Promise<{ refunded: number; status: FlightBookingStatus; gatewayRef: string | null }> {
  const b = await mustLoad(id);
  if (!Number.isInteger(amount) || amount <= 0) throw new FlightBookingError("invalid_details", "Enter a whole-taka refund amount.");
  if (!text.trim()) throw new FlightBookingError("invalid_details", "Add a note for the refund.");
  if (["draft", "details_complete", "held", "awaiting_payment"].includes(b.status)) {
    throw new FlightBookingError("invalid_state", "Nothing has been paid on this booking.");
  }

  const payment = b.paymentId ? await Payment.findById(b.paymentId) : await Payment.findOne({ bookingModel: "FlightBooking", bookingId: b._id, status: "success" });
  if (!payment || payment.status !== "success") throw new FlightBookingError("invalid_state", "No successful payment on this booking.");

  const already = payment.refunds.reduce((s, r) => s + r.amount, 0);
  const remaining = payment.amount - already;
  if (amount > remaining) throw new FlightBookingError("invalid_details", `At most ${money(remaining)} can still be refunded.`);

  // Reserve the refund on the payment row first (conditional on nobody else having
  // added one meanwhile), so two staff members cannot both send it to the gateway.
  const reservedAt = new Date();
  const reserved = await Payment.updateOne(
    { _id: payment._id, refunds: { $size: payment.refunds.length } },
    { $push: { refunds: { amount, reason: text, by: staff.id, at: reservedAt } } },
  );
  if (reserved.modifiedCount === 0) throw new FlightBookingError("invalid_state", "Another refund was just recorded. Refresh and check the amounts.");

  let gatewayRef: string | null = null;
  if (!opts.manual) {
    const release = () => Payment.updateOne({ _id: payment._id }, { $pull: { refunds: { at: reservedAt } } });
    if (!payment.bankTranId) {
      await release();
      throw new FlightBookingError("invalid_state", "No bank transaction id — refund in the gateway dashboard and record it as manual.");
    }
    const res = await refundPayment(payment.bankTranId, amount, text.slice(0, 255));
    if (!res.ok) {
      await release();
      await flagAttention(b._id, "refund_failed", `Gateway refund of ${money(amount)} failed: ${res.error}`);
      throw new FlightBookingError("supplier_error", res.error ?? "The gateway declined the refund.");
    }
    gatewayRef = res.refundRefId ?? null;
    if (gatewayRef) {
      await Payment.updateOne({ _id: payment._id, "refunds.at": reservedAt }, { $set: { "refunds.$.refundRefId": gatewayRef } });
    }
  }

  const total = already + amount;
  const full = total >= payment.amount;
  const refundField = { amount: total, at: new Date(), gatewayRef, by: staff.id };
  let status: FlightBookingStatus = b.status;
  const finalise = b.status === "refund_due" || (full && ["ticketed", "cancelled", "expired", "paid"].includes(b.status));
  if (finalise) {
    const moved = await transition(b._id, b.status, "refunded", {
      set: { refund: refundField, needsAttention: null },
      note: `Refund ${money(amount)} recorded by staff${opts.manual ? " (manual)" : ""}: ${text}`,
      by: staff.id,
    });
    if (moved) {
      status = "refunded";
      afterResponse(() => mailCustomer(moved, "flight-refund", flightRefundTemplate(emailDataFor(moved, { refundAmount: money(amount), reason: text }))));
    }
  } else {
    await FlightBooking.updateOne(
      { _id: b._id },
      { $set: { refund: refundField }, $push: { timeline: entry("note", `Partial refund ${money(amount)} recorded by staff${opts.manual ? " (manual)" : ""}: ${text}`, staff.id) } },
    );
  }
  await audit({
    actor: staff, action: "flight.refund", entity: "FlightBooking", entityId: String(b._id),
    reason: text, after: { amount, manual: Boolean(opts.manual), gatewayRef, status },
  });
  return { refunded: amount, status, gatewayRef };
}

// ─── Reads ───────────────────────────────────────────────────────────────────

/** Plain JSON copy — safe to hand to client components (ObjectIds → strings, Dates → ISO). */
function plain<T>(x: unknown): T {
  return JSON.parse(JSON.stringify(x)) as T;
}

/**
 * The booking if the caller may see it. A booking with no customer is
 * credentialed by its (unguessable) reference; one with a customer needs that
 * user or platform staff. Reads the session, so it needs a request context.
 */
export async function loadOwnedFlightBooking(ref: string): Promise<IFlightBooking | null> {
  if (!isFlightRef(ref)) return null;
  await connectDB();
  const b = (await FlightBooking.findOne({ ref: ref.toUpperCase() }).lean()) as IFlightBooking | null;
  if (!b) return null;
  if (b.customerId) {
    const { getSessionUser } = await import("@/lib/auth/guards");
    const user = await getSessionUser();
    if (user?.id !== String(b.customerId) && user?.role !== "platform") return null;
  }
  return b;
}

export interface SafePassenger extends Omit<PassengerInput, "document"> {
  document: { numberMasked: string; expiry: string; issuingCountry: string; nationality: string } | null;
}

export interface SafeFlightBooking {
  ref: string;
  status: FlightBookingStatus;
  createdAt: string;
  searchRequest: FlightSearchRequest;
  offer: Omit<FlightOffer, "fare"> & { fare: { currency: "BDT"; total: number } };
  passengers: SafePassenger[];
  contact: ContactInput | null;
  total: number;
  currency: "BDT";
  /** Set while the customer must still confirm a changed fare. */
  priceChange: { from: number; to: number; acceptanceRequired: boolean } | null;
  directTicket: boolean;
  /** Customer-visible only once tickets exist. */
  pnr: string | null;
  airlinePNRs: string[];
  tickets: IssuedTicket[];
  /** End of the payment window (held / awaiting_payment). */
  payBefore: string | null;
  /** True when staff are looking at it (flagged, or a refund is due). */
  needsSupport: boolean;
  cancellation: { reason: string; at: string } | null;
  refund: { amount: number; at: string } | null;
  timeline: { status: string; at: string }[];
  canCancel: boolean;
}

function maskDoc(n: string): string {
  return n.length <= 4 ? "••••" : `${"•".repeat(n.length - 4)}${n.slice(-4)}`;
}

function toSafe(b: IFlightBooking): SafeFlightBooking {
  const ticketed = b.status === "ticketed";
  const { fare, ...offerRest } = b.offer;
  return plain<SafeFlightBooking>({
    ref: b.ref,
    status: b.status,
    createdAt: b.createdAt,
    searchRequest: b.searchRequest,
    offer: { ...offerRest, fare: { currency: fare.currency, total: b.pricing.grandTotal } },
    passengers: b.passengers.map((p) => ({
      ...p,
      document: p.document
        ? { numberMasked: maskDoc(p.document.number), expiry: p.document.expiry, issuingCountry: p.document.issuingCountry, nationality: p.document.nationality }
        : null,
    })),
    contact: b.contact,
    total: b.pricing.grandTotal,
    currency: b.pricing.currency,
    priceChange:
      b.pricing.priceChangedFrom != null
        ? { from: b.pricing.priceChangedFrom, to: b.pricing.grandTotal, acceptanceRequired: priceAcceptanceRequired(b) }
        : null,
    directTicket: !b.supplier.bookable,
    pnr: ticketed ? b.supplier.pnr : null,
    airlinePNRs: ticketed ? b.supplier.airlinePNRs : [],
    tickets: ticketed ? b.tickets : [],
    payBefore: ["held", "awaiting_payment"].includes(b.status) ? b.holdExpiresAt : null,
    needsSupport: Boolean(b.needsAttention) || b.status === "refund_due",
    cancellation: b.cancellation ? { reason: b.cancellation.reason, at: b.cancellation.at } : null,
    refund: b.refund ? { amount: b.refund.amount, at: b.refund.at } : null,
    timeline: b.timeline.filter((t) => t.status !== "note").map((t) => ({ status: t.status, at: t.at })),
    canCancel: ["draft", "details_complete", "held", "awaiting_payment"].includes(b.status) && !b.needsAttention,
  });
}

/** Booking view for its owner — supplier refs stripped, document numbers masked, supplier net hidden. */
export async function getFlightBookingForOwner(ref: string): Promise<SafeFlightBooking | null> {
  let b = await loadOwnedFlightBooking(ref);
  if (!b) return null;
  try {
    // An unpaid hold past its window is released as soon as anybody looks.
    if (await expireIfDue(b)) b = (await loadById(b._id)) ?? b;
  } catch (e) {
    console.error("[flights] opportunistic expiry failed:", e);
  }
  return toSafe(b);
}

export interface FlightBookingSummary {
  ref: string;
  status: FlightBookingStatus;
  createdAt: string;
  route: string;
  departure: string;
  total: number;
  pnr: string | null;
  passengers: number;
}

function routeOf(b: IFlightBooking): string {
  const legs = b.offer.legs;
  if (legs.length === 1) return `${legs[0].from} → ${legs[0].to}`;
  if (legs.length === 2 && legs[0].from === legs[1].to) return `${legs[0].from} ⇄ ${legs[0].to}`;
  return legs.map((l) => `${l.from}→${l.to}`).join(", ");
}

export async function listCustomerFlightBookings(userId: string): Promise<FlightBookingSummary[]> {
  await connectDB();
  const rows = (await FlightBooking.find({
    customerId: userId,
    // Abandoned drafts are noise in an account list.
    status: { $nin: ["draft"] },
  }).sort({ createdAt: -1 }).limit(50).lean()) as IFlightBooking[];
  return plain<FlightBookingSummary[]>(
    rows.map((b) => ({
      ref: b.ref, status: b.status, createdAt: b.createdAt, route: routeOf(b),
      departure: b.offer.legs[0]?.departure ?? "", total: b.pricing.grandTotal,
      pnr: b.status === "ticketed" ? b.supplier.pnr : null,
      passengers: b.passengers.length,
    })),
  );
}

export interface AdminFlightRow extends FlightBookingSummary {
  id: string;
  lead: string;
  email: string | null;
  needsAttention: { reason: AttentionReason; note: string; since: string } | null;
  customerId: string | null;
}

const escapeRegex = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const ADMIN_PAGE_SIZE = 25;

/** Platform staff only — the caller must have passed `requirePlatform`. */
export async function listFlightBookingsForAdmin(input: {
  status?: FlightBookingStatus;
  attention?: boolean;
  q?: string;
  page?: number;
}): Promise<{ items: AdminFlightRow[]; total: number; page: number; pageSize: number }> {
  await connectDB();
  const page = Math.max(1, Math.floor(input.page ?? 1));
  const filter: Record<string, unknown> = {};
  if (input.status) filter.status = input.status;
  const and: Record<string, unknown>[] = [];
  if (input.attention) and.push({ $or: [{ needsAttention: { $ne: null } }, { status: "refund_due" }] });
  const q = input.q?.trim().slice(0, 60);
  if (q) {
    const rx = new RegExp(escapeRegex(q), "i");
    and.push({ $or: [{ ref: rx }, { "supplier.pnr": rx }, { "contact.email": rx }, { "passengers.lastName": rx }, { "supplier.uniqueTransID": rx }] });
  }
  if (and.length) filter.$and = and;

  const [rows, total] = await Promise.all([
    FlightBooking.find(filter).sort({ createdAt: -1 }).skip((page - 1) * ADMIN_PAGE_SIZE).limit(ADMIN_PAGE_SIZE).lean() as unknown as Promise<IFlightBooking[]>,
    FlightBooking.countDocuments(filter),
  ]);
  return {
    items: plain<AdminFlightRow[]>(
      rows.map((b) => ({
        id: String(b._id), ref: b.ref, status: b.status, createdAt: b.createdAt, route: routeOf(b),
        departure: b.offer.legs[0]?.departure ?? "", total: b.pricing.grandTotal, pnr: b.supplier.pnr,
        passengers: b.passengers.length, lead: leadName(b), email: b.contact?.email ?? null,
        needsAttention: b.needsAttention, customerId: b.customerId ? String(b.customerId) : null,
      })),
    ),
    total,
    page,
    pageSize: ADMIN_PAGE_SIZE,
  };
}

/** Everything, supplier refs included (call logs are already redacted at write time). Platform staff only. */
export async function getFlightBookingForAdmin(idOrRef: string) {
  const b = await loadByRefOrId(idOrRef);
  if (!b) return null;
  const [payments, callLogs] = await Promise.all([
    Payment.find({ bookingModel: "FlightBooking", bookingId: b._id }).sort({ createdAt: -1 }).lean(),
    SupplierCallLog.find({ flightBookingId: b._id }).sort({ createdAt: -1 }).limit(100).lean(),
  ]);
  return {
    booking: plain<IFlightBooking>(b),
    payments: plain<(typeof payments)[number][]>(payments),
    callLogs: plain<(typeof callLogs)[number][]>(callLogs),
  };
}
