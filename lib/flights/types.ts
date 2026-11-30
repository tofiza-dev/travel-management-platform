/**
 * Flight module — shared domain contract.
 *
 * Everything the UI, the booking flow and the supplier adapter agree on lives
 * here. Supplier-shaped (raw) types stay inside `lib/flights/supplier/`; nothing
 * outside that folder should know what the supplier's JSON looks like.
 *
 * Safe to import from client components: types and plain constants only.
 */

// ─── Codes ───────────────────────────────────────────────────────────────────

/** Supplier cabin enum. */
export const CABIN_CLASSES = {
  1: "Economy",
  2: "Premium Economy",
  3: "Business",
  4: "First",
  5: "Premium First",
} as const;
export type CabinClass = keyof typeof CABIN_CLASSES;

/**
 * ADT 12+ · CHD 5–11 · CNN 2–4 · INF under 2 on lap · INS under 2 with own seat.
 * Ages are measured on the date of the first departure.
 */
export const PAX_TYPES = ["ADT", "CHD", "CNN", "INF", "INS"] as const;
export type PaxType = (typeof PAX_TYPES)[number];

export const PAX_TITLES = ["Mr", "Mrs", "Ms", "Mstr", "Miss"] as const;
export type PaxTitle = (typeof PAX_TITLES)[number];

export const MAX_PASSENGERS = 9;
export const MAX_LEGS = 5;

/** Supplier and display timezone. Verified from sample payloads (server stamps are UTC+6). */
export const SUPPLIER_TZ = "Asia/Dhaka";

// ─── Search ──────────────────────────────────────────────────────────────────

export type TripType = "one-way" | "round-trip" | "multi-city";

export interface SearchRoute {
  origin: string;        // IATA, upper-case
  destination: string;   // IATA, upper-case
  departureDate: string; // YYYY-MM-DD
}

export interface FlightSearchRequest {
  tripType: TripType;
  routes: SearchRoute[];   // 1 one-way, 2 round-trip (2nd is the return), 2..MAX_LEGS multi-city
  adults: number;          // ≥ 1
  childAges: number[];     // one entry per child, each 2..11
  infants: number;         // ≤ adults
  infantsWithSeat: number; // ≤ infants; those count as INS instead of INF
  cabinClass: CabinClass;
  preferredCarriers: string[];
  prohibitedCarriers: string[];
}

// ─── Offers ──────────────────────────────────────────────────────────────────

export interface BaggageAllowance {
  paxType: PaxType;
  amount: number;
  units: string; // "kg" | "pc" ...
}

export interface FlightSegment {
  from: string;
  to: string;
  fromAirport: string;
  toAirport: string;
  fromTerminal?: string;
  toTerminal?: string;
  /** Local wall-clock time at the airport, "YYYY-MM-DDTHH:mm:ss" (no offset). */
  departure: string;
  arrival: string;
  airline: string;
  airlineCode: string;
  operatingAirlineCode?: string;
  flightNumber: string;   // "BS 141" — carrier + number, display-ready
  aircraft?: string;
  durationMinutes: number;
  bookingClass: string;   // RBD
  cabin: string;          // "Economy" …
  seatsLeft?: number;
  baggage: BaggageAllowance[];
  handBaggage?: string;
}

export interface FlightLeg {
  from: string;
  to: string;
  fromAirport: string;
  toAirport: string;
  departure: string;      // first segment departure (local)
  arrival: string;        // last segment arrival (local)
  durationMinutes: number; // door to door incl. layovers
  stops: number;
  segments: FlightSegment[];
  layovers: { airport: string; minutes: number }[];
}

export interface PaxFare {
  count: number;
  base: number;   // per passenger
  taxes: number;  // per passenger
  total: number;  // per passenger, supplier price
}

export interface OfferFare {
  currency: "BDT";
  /** Supplier figures for the whole booking (all passengers). */
  supplierBase: number;
  supplierTaxes: number;
  supplierTotal: number;
  /** Our markup on top, from the markup rules (see lib/flights/pricing.ts). */
  markup: number;
  /** What the customer pays. supplierTotal + markup. Integer BDT. */
  total: number;
  perPax: Partial<Record<PaxType, PaxFare>>;
}

export interface FlightOffer {
  /** `${searchId}.${index}` — our id, safe in URLs. Never a supplier reference. */
  id: string;
  searchId: string;
  platingCarrier: string;
  platingCarrierName: string;
  legs: FlightLeg[];
  refundable: boolean;
  /** false ⇒ direct-ticket fare (Book issues tickets immediately). */
  bookable: boolean;
  /** True if every segment is within one country (domestic rules apply). */
  domestic: boolean;
  fare: OfferFare;
  hasBrandedFares: boolean;
}

export interface SearchFilters {
  airlines: { code: string; name: string; minPrice: number }[];
  stops: number[];
  minPrice: number;
  maxPrice: number;
}

export interface FlightSearchResult {
  searchId: string;
  request: FlightSearchRequest;
  offers: FlightOffer[];
  filters: SearchFilters;
  createdAt: string; // ISO
  expiresAt: string; // ISO — after this, re-search
}

export interface FareRule {
  type: string;
  text: string; // multi-line GDS text — render monospace
}

// ─── Passengers ──────────────────────────────────────────────────────────────

export interface PassengerInput {
  paxType: PaxType;
  title: PaxTitle;
  firstName: string;   // as on passport, Latin letters, spaces allowed
  lastName: string;
  gender: "Male" | "Female";
  dateOfBirth: string; // YYYY-MM-DD
  /** Required for international itineraries; optional for domestic. */
  document?: {
    number: string;
    expiry: string;          // YYYY-MM-DD
    issuingCountry: string;  // ISO-2
    nationality: string;     // ISO-2
  } | null;
  nationality: string;       // ISO-2, always required
  frequentFlyerNumber?: string;
}

export interface ContactInput {
  email: string;
  phone: string;            // national number, digits only
  phoneCountryCode: string; // "+880"
  countryCode: string;      // ISO-2
  city?: string;
}

// ─── Booking state ───────────────────────────────────────────────────────────

/**
 * draft            → repriced, waiting for passenger details
 * details_complete → passengers saved, not yet held / paid
 * held             → PNR created (hold-then-ticket fares), awaiting payment
 * awaiting_payment → direct-ticket fare, nothing held, awaiting payment
 * paid             → payment validated, ticketing not yet started
 * ticketing        → NewTicket (or direct Book) in flight / outcome being reconciled
 * ticketed         → e-tickets issued ✔
 * cancelled        → hold released (by us, the customer or staff)
 * expired          → hold / payment window passed without payment
 * refund_due       → money taken, no ticket possible — refund owed
 * refunded         → refund completed
 */
export const FLIGHT_BOOKING_STATUSES = [
  "draft",
  "details_complete",
  "held",
  "awaiting_payment",
  "paid",
  "ticketing",
  "ticketed",
  "cancelled",
  "expired",
  "refund_due",
  "refunded",
] as const;
export type FlightBookingStatus = (typeof FLIGHT_BOOKING_STATUSES)[number];

export const FLIGHT_TERMINAL_STATUSES: readonly FlightBookingStatus[] = [
  "ticketed", "cancelled", "expired", "refunded",
];

export const ATTENTION_REASONS = [
  "outcome_unknown",   // Book/NewTicket timed out or returned something unparseable
  "ticketing_failed",  // NewTicket definitely failed after payment
  "cancel_failed",     // supplier Cancel failed
  "refund_failed",     // automatic refund failed
  "paid_after_expiry", // payment arrived after the hold was released
  "price_mismatch",    // supplier price at hold/ticket ≠ what the customer agreed
] as const;
export type AttentionReason = (typeof ATTENTION_REASONS)[number];

// ─── Supplier port ───────────────────────────────────────────────────────────

/** Opaque references carried between supplier calls. Server-only data. */
export interface SupplierOfferRef {
  uniqueTransID: string;
  itemCodeRef: string;
  segmentCodeRefs: string[];
  brandedFareRefs?: string;
}

export interface SupplierHoldRef {
  uniqueTransID: string;
  itemCodeRef: string;
  priceCodeRef: string;
  bookingCodeRef: string;
  pnr: string;
}

export interface RepriceResult {
  priceChanged: boolean;
  bookable: boolean;
  refundable: boolean;
  priceCodeRef: string;
  itemCodeRef: string; // refreshed — use this one from now on
  supplierBase: number;
  supplierTaxes: number;
  supplierTotal: number;
  perPax: Partial<Record<PaxType, PaxFare>>;
  legs: FlightLeg[];
}

export interface IssuedTicket {
  paxType: PaxType;
  firstName: string;
  lastName: string;
  ticketNumbers: string[];
}

export type BookResult =
  | {
      kind: "held";
      pnr: string;
      airlinePNRs: string[];
      bookingCodeRef: string;
      priceCodeRef: string;
      itemCodeRef: string;
      /** Parsed to an absolute instant; null when the supplier gave none or it was unparseable. */
      ticketingDeadline: Date | null;
      warnings: string[];
    }
  | {
      kind: "ticketed"; // direct-ticket branch
      pnr: string;
      airlinePNRs: string[];
      bookingCodeRef: string;
      priceCodeRef: string;
      itemCodeRef: string;
      ticketCodeRef: string;
      tickets: IssuedTicket[];
      warnings: string[];
    };

export interface PnrStatus {
  pnr: string;
  status: string;            // "Booked" …
  ticketingDeadline: Date | null;
  warnings: string[];
}

export interface TicketResult {
  ticketCodeRef: string;
  tickets: IssuedTicket[];
  warnings: string[];
}

export interface TicketingReport {
  status: string;            // "Issued" | "Cancelled" | "Refunded" | …
  isPaid: boolean;
  isCompleted: boolean;
  ticketingPrice: number;
  pnr: string;
  tickets: IssuedTicket[];
}

export interface BookPassenger extends PassengerInput {
  isLead: boolean;
}

/** Context passed so every supplier call can be logged against a booking. */
export interface CallContext {
  flightBookingId?: string;
}

/**
 * The supplier port. `lib/flights/supplier/index.ts` exports `getSupplier()`
 * returning the live implementation or, when FLIGHT_SUPPLIER=fixtures, one
 * backed by the recorded UAT payloads. Booking-flow code depends on this
 * interface only, so tests can inject a fake.
 *
 * Every method throws `SupplierError` on failure.
 */
export interface FlightSupplier {
  search(req: FlightSearchRequest, ctx?: CallContext): Promise<{
    offers: Array<{ offer: Omit<FlightOffer, "id" | "searchId" | "fare"> & { fare: Omit<OfferFare, "markup" | "total"> }; ref: SupplierOfferRef }>;
    filters: Omit<SearchFilters, "minPrice" | "maxPrice">;
  }>;
  fareRules(ref: SupplierOfferRef, ctx?: CallContext): Promise<FareRule[]>;
  reprice(ref: SupplierOfferRef, ctx?: CallContext): Promise<RepriceResult>;
  book(input: {
    ref: { uniqueTransID: string; itemCodeRef: string; priceCodeRef: string };
    passengers: BookPassenger[];
    contact: ContactInput;
  }, ctx?: CallContext): Promise<BookResult>;
  pnr(ref: SupplierHoldRef, ctx?: CallContext): Promise<PnrStatus>;
  issueTicket(ref: SupplierHoldRef, ctx?: CallContext): Promise<TicketResult>;
  cancel(ref: SupplierHoldRef, ctx?: CallContext): Promise<{ cancelled: boolean }>;
  /** null when the supplier has no record (yet). */
  ticketingReport(uniqueTransID: string, ctx?: CallContext): Promise<TicketingReport | null>;
}

export type SupplierErrorCode =
  | "not_configured"
  | "auth"
  | "rate_limited"
  | "session_expired"  // search session stale — re-search
  | "price_changed"
  | "sold_out"
  | "deadline_passed"
  | "invalid_request"  // 400 / validation message
  | "upstream"         // 5xx / supplier-side failure with a definite answer
  | "timeout"          // no answer — OUTCOME UNKNOWN for Book/NewTicket/Cancel
  | "unknown";

export class SupplierError extends Error {
  constructor(
    public readonly code: SupplierErrorCode,
    message: string,
    public readonly meta: { endpoint?: string; httpStatus?: number; apiRef?: number; uniqueTransID?: string } = {},
  ) {
    super(message);
    this.name = "SupplierError";
  }

  /** True when we cannot know whether the supplier acted (never auto-retry a mutation then). */
  get outcomeUnknown(): boolean {
    return this.code === "timeout" || this.code === "unknown";
  }
}
