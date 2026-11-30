/**
 * Supplier ⇄ domain mapping. Pure functions, no I/O — everything here is unit
 * tested against the recorded UAT payloads (scripts/test-flights-mapping.ts).
 */
import {
  PAX_TYPES,
  SupplierError,
  type BaggageAllowance,
  type BookPassenger,
  type BookResult,
  type ContactInput,
  type FareRule,
  type FlightLeg,
  type FlightOffer,
  type FlightSearchRequest,
  type FlightSegment,
  type IssuedTicket,
  type OfferFare,
  type PaxFare,
  type PaxType,
  type PnrStatus,
  type RepriceResult,
  type SupplierOfferRef,
  type TicketResult,
  type TicketingReport,
} from "@/lib/flights/types";
import {
  minutesBetweenLocal,
  parseDeadline,
  parseDurationMinutes,
  toLocalIso,
} from "@/lib/flights/time";
import {
  RawBook,
  RawOffer,
  RawPnr,
  RawReprice,
  RawTicket,
  RawTicketingReport,
  type RawDirection,
  type RawSegment,
} from "@/lib/flights/supplier/raw";

// ─── Geography ───────────────────────────────────────────────────────────────

/**
 * Small built-in IATA → ISO-2 map. Only needs to be right about the airports
 * we can reason about for the domestic/international decision; unknown codes
 * are treated as "country unknown" ⇒ international (the safe default, since
 * international requires a passport).
 */
const AIRPORT_COUNTRY: Record<string, string> = {
  // Bangladesh
  DAC: "BD", CGP: "BD", CXB: "BD", ZYL: "BD", JSR: "BD", RJH: "BD", SPD: "BD", BZL: "BD", IRD: "BD",
  // Frequent international neighbours
  DXB: "AE", AUH: "AE", SHJ: "AE", DOH: "QA", JED: "SA", RUH: "SA", MED: "SA", DMM: "SA", KWI: "KW",
  MCT: "OM", BAH: "BH", SIN: "SG", KUL: "MY", BKK: "TH", DMK: "TH", HKG: "HK", CAN: "CN", PEK: "CN",
  PVG: "CN", NRT: "JP", HND: "JP", ICN: "KR", DEL: "IN", CCU: "IN", BOM: "IN", MAA: "IN", BLR: "IN",
  HYD: "IN", GAU: "IN", IXB: "IN", KTM: "NP", CMB: "LK", MLE: "MV", KHI: "PK", ISB: "PK", LHE: "PK",
  IST: "TR", LHR: "GB", LGW: "GB", MAN: "GB", CDG: "FR", FRA: "DE", AMS: "NL", JFK: "US", EWR: "US",
  ORD: "US", LAX: "US", YYZ: "CA", SYD: "AU", MEL: "AU", CAI: "EG", ADD: "ET", NBO: "KE",
};

export function countryOfAirport(iata: string): string | null {
  return AIRPORT_COUNTRY[iata.toUpperCase()] ?? null;
}

/** Every segment's from/to in one known country. Unknown airports ⇒ international. */
export function isDomestic(legs: FlightLeg[]): boolean {
  const countries = new Set<string | null>();
  for (const leg of legs) {
    for (const seg of leg.segments) {
      countries.add(countryOfAirport(seg.from));
      countries.add(countryOfAirport(seg.to));
    }
  }
  return countries.size === 1 && !countries.has(null);
}

// ─── Passenger helpers ───────────────────────────────────────────────────────

/** Age on the date of first departure → supplier passenger type (infants handled by caller). */
export function paxTypeForAge(age: number, withSeat = false): PaxType {
  if (age < 2) return withSeat ? "INS" : "INF";
  if (age <= 4) return "CNN";
  if (age <= 11) return "CHD";
  return "ADT";
}

function asPaxType(code: string | null | undefined): PaxType {
  const up = (code ?? "").toUpperCase();
  return (PAX_TYPES as readonly string[]).includes(up) ? (up as PaxType) : "ADT";
}

const COUNT_KEYS: ["adt" | "chd" | "cnn" | "inf" | "ins", PaxType][] = [
  ["adt", "ADT"], ["chd", "CHD"], ["cnn", "CNN"], ["inf", "INF"], ["ins", "INS"],
];

// ─── Request mapping ─────────────────────────────────────────────────────────

/**
 * Supplier Search only knows `infants` (a total) — INS vs INF is a Book-time
 * distinction, so infantsWithSeat is deliberately not sent here.
 */
export function toSupplierSearchBody(req: FlightSearchRequest) {
  return {
    routes: req.routes.map((r) => ({
      origin: r.origin,
      destination: r.destination,
      departureDate: r.departureDate,
    })),
    adults: req.adults,
    childs: req.childAges.length,
    infants: req.infants,
    cabinClass: req.cabinClass,
    preferredCarriers: req.preferredCarriers,
    prohibitedCarriers: req.prohibitedCarriers,
    childrenAges: req.childAges,
  };
}

const SUPPLIER_TITLE: Record<string, string> = { Mr: "Mr", Mrs: "Mrs", Ms: "Ms", Mstr: "Mstr", Miss: "Ms" };

export function toSupplierPassengers(passengers: BookPassenger[], contact: ContactInput) {
  return passengers.map((p) => {
    const d = p.document;
    return {
      nameElement: {
        title: SUPPLIER_TITLE[p.title] ?? p.title,
        firstName: p.firstName.trim(),
        lastName: p.lastName.trim(),
      },
      gender: p.gender,
      passengerType: p.paxType,
      dateOfBirth: p.dateOfBirth,
      // Domestic travellers may have no passport: the supplier still wants the object, with empty strings.
      documentInfo: {
        documentNumber: d?.number ?? "",
        expireDate: d?.expiry ?? "",
        documentType: "",
        issuingCountry: d?.issuingCountry ?? "",
        nationality: d?.nationality ?? p.nationality ?? "",
        frequentFlyerNumber: p.frequentFlyerNumber ?? "",
        passportCopy: "",
        visaCopy: "",
        postCode: "",
      },
      contactInfo: {
        phone: contact.phone,
        email: contact.email,
        phoneCountryCode: contact.phoneCountryCode,
        countryCode: contact.countryCode,
        cityName: contact.city ?? "",
      },
      isLeadPassenger: p.isLead,
    };
  });
}

// ─── Itinerary mapping ───────────────────────────────────────────────────────

function cleanTerminal(t: string | null | undefined): string | undefined {
  if (!t) return undefined;
  const s = t.trim();
  return s && s !== "0" ? s : undefined;
}

function mapBaggage(raw: RawSegment["baggage"]): BaggageAllowance[] {
  const out: BaggageAllowance[] = [];
  for (const b of raw ?? []) {
    const amount = typeof b.amount === "string" ? parseFloat(b.amount) : b.amount;
    if (amount == null || !Number.isFinite(amount)) continue;
    out.push({
      paxType: asPaxType(b.passengerTypeCode),
      amount,
      units: (b.units ?? "kg").toLowerCase(),
    });
  }
  return out;
}

function segmentDuration(seg: RawSegment): number {
  const fromList = parseDurationMinutes(seg.duration?.[0]);
  if (fromList != null) return fromList;
  const fromDetail = parseDurationMinutes(seg.details?.[0]?.flightTime);
  if (fromDetail != null) return fromDetail;
  // Last resort: wall-clock difference (wrong across zones, but never absurd for short hops).
  const dep = toLocalIso(seg.departure);
  const arr = toLocalIso(seg.arrival);
  return dep && arr ? Math.max(0, minutesBetweenLocal(dep, arr)) : 0;
}

function displayFlightNumber(carrier: string, raw: string | number | null | undefined): string {
  const n = String(raw ?? "").trim();
  if (!n) return carrier;
  if (carrier && n.toUpperCase().startsWith(carrier)) return `${carrier} ${n.slice(carrier.length).trim()}`;
  return `${carrier} ${n}`;
}

function mapSegment(raw: RawSegment): FlightSegment {
  const detail = raw.details?.[0];
  const carrier = (raw.airlineCode ?? "").toUpperCase();
  const seats = raw.bookingCount != null ? parseInt(String(raw.bookingCount), 10) : NaN;
  return {
    from: raw.from.toUpperCase(),
    to: raw.to.toUpperCase(),
    fromAirport: raw.fromAirport ?? detail?.originName ?? raw.from,
    toAirport: raw.toAirport ?? detail?.destinationName ?? raw.to,
    fromTerminal: cleanTerminal(detail?.originTerminal),
    toTerminal: cleanTerminal(detail?.destinationTerminal),
    departure: toLocalIso(raw.departure) ?? raw.departure,
    arrival: toLocalIso(raw.arrival) ?? raw.arrival,
    airline: raw.airline ?? carrier,
    airlineCode: carrier,
    flightNumber: displayFlightNumber(carrier, raw.flightNumber),
    aircraft: raw.plane?.[0] ?? detail?.equipment ?? undefined,
    durationMinutes: segmentDuration(raw),
    bookingClass: raw.bookingClass ?? "",
    cabin: raw.cabinClass ?? raw.serviceClass ?? "",
    seatsLeft: Number.isFinite(seats) ? seats : undefined,
    baggage: mapBaggage(raw.baggage),
    handBaggage: raw.handBaggage ?? undefined,
  };
}

export function mapLeg(dir: RawDirection): FlightLeg {
  const segments = dir.segments.map(mapSegment);
  const first = segments[0];
  const last = segments[segments.length - 1];

  const layovers: FlightLeg["layovers"] = [];
  for (let i = 0; i < segments.length - 1; i++) {
    const a = segments[i];
    const b = segments[i + 1];
    // A connection happens at ONE airport, so the two local times share a zone.
    layovers.push({ airport: a.to, minutes: Math.max(0, minutesBetweenLocal(a.arrival, b.departure)) });
  }

  const sum = segments.reduce((n, s) => n + s.durationMinutes, 0) + layovers.reduce((n, l) => n + l.minutes, 0);
  const duration = parseDurationMinutes(dir.travelTime) ?? sum;

  return {
    from: (dir.from ?? first.from).toUpperCase(),
    to: (dir.to ?? last.to).toUpperCase(),
    fromAirport: dir.fromAirport ?? first.fromAirport,
    toAirport: dir.toAirport ?? last.toAirport,
    departure: first.departure,
    arrival: last.arrival,
    durationMinutes: duration,
    stops: typeof dir.stops === "number" ? dir.stops : segments.length - 1,
    segments,
    layovers,
  };
}

/** `directions[][]` — one array of OPTIONS per leg; we take the first option of each. */
export function mapDirections(directions: RawDirection[][] | null | undefined): { legs: FlightLeg[]; chosen: RawDirection[] } {
  const chosen: RawDirection[] = [];
  for (const options of directions ?? []) {
    if (options?.[0]) chosen.push(options[0]);
  }
  return { legs: chosen.map(mapLeg), chosen };
}

// ─── Pricing mapping ─────────────────────────────────────────────────────────

interface PricedRaw {
  totalPrice?: number | null;
  basePrice?: number | null;
  passengerFares?: Partial<Record<"adt" | "chd" | "cnn" | "inf" | "ins", { basePrice?: number | null; taxes?: number | null; ait?: number | null; totalPrice?: number | null } | null | undefined>> | null;
  passengerCounts?: Partial<Record<"adt" | "chd" | "cnn" | "inf" | "ins", number | null | undefined>> | null;
}

/**
 * Supplier per-pax `totalPrice` = base + taxes + ait, so AIT is folded into
 * `taxes` to keep base + taxes = total (this is what the customer is charged).
 * Offer-level taxes are likewise derived as total − base.
 */
export function mapFare(raw: PricedRaw): Omit<OfferFare, "markup" | "total"> {
  const perPax: Partial<Record<PaxType, PaxFare>> = {};
  for (const [key, type] of COUNT_KEYS) {
    const count = raw.passengerCounts?.[key] ?? 0;
    const f = raw.passengerFares?.[key];
    if (!count || count <= 0 || !f) continue;
    const base = Math.round(f.basePrice ?? 0);
    const total = Math.round(f.totalPrice ?? base + (f.taxes ?? 0) + (f.ait ?? 0));
    perPax[type] = { count, base, taxes: total - base, total };
  }
  const supplierTotal = Math.round(raw.totalPrice ?? 0);
  const supplierBase = Math.round(raw.basePrice ?? 0);
  return {
    currency: "BDT",
    supplierBase,
    supplierTaxes: supplierTotal - supplierBase,
    supplierTotal,
    perPax,
  };
}

// ─── Search ──────────────────────────────────────────────────────────────────

export type SupplierSearchOffer = {
  offer: Omit<FlightOffer, "id" | "searchId" | "fare"> & { fare: Omit<OfferFare, "markup" | "total"> };
  ref: SupplierOfferRef;
};

export function mapOffer(raw: RawOffer): SupplierSearchOffer | null {
  const { legs, chosen } = mapDirections(raw.directions as RawDirection[][] | null | undefined);
  if (legs.length === 0) return null;
  const fare = mapFare(raw);
  if (fare.supplierTotal <= 0) return null;
  const segmentCodeRefs = chosen.flatMap((d) => d.segments.map((s) => s.segmentCodeRef ?? "")).filter(Boolean);
  const carrier = (raw.platingCarrier ?? legs[0].segments[0].airlineCode).toUpperCase();
  return {
    offer: {
      platingCarrier: carrier,
      platingCarrierName: raw.platingCarrierName ?? carrier,
      legs,
      refundable: raw.refundable === true,
      bookable: raw.bookable !== false,
      domestic: isDomestic(legs),
      fare,
      hasBrandedFares: Array.isArray(raw.brandedFares) && raw.brandedFares.length > 0,
    },
    ref: { uniqueTransID: raw.uniqueTransID, itemCodeRef: raw.itemCodeRef, segmentCodeRefs },
  };
}

/** Parses `airSearchResponses` leniently: one malformed offer never fails the search. */
export function mapSearchData(data: {
  airSearchResponses?: unknown[] | null;
  airlineFilters?: { airlineCode?: string | null; airlineName?: string | null; minPrice?: number | null }[] | null;
  stops?: number[] | null;
}): { offers: SupplierSearchOffer[]; filters: { airlines: { code: string; name: string; minPrice: number }[]; stops: number[] }; skipped: number } {
  const offers: SupplierSearchOffer[] = [];
  let skipped = 0;
  for (const item of data.airSearchResponses ?? []) {
    const parsed = RawOffer.safeParse(item);
    const mapped = parsed.success ? mapOffer(parsed.data) : null;
    if (mapped) offers.push(mapped);
    else skipped++;
  }
  return {
    offers,
    skipped,
    filters: {
      airlines: (data.airlineFilters ?? [])
        .filter((a) => a.airlineCode)
        .map((a) => ({ code: a.airlineCode as string, name: a.airlineName ?? (a.airlineCode as string), minPrice: Math.round(a.minPrice ?? 0) })),
      stops: [...(data.stops ?? [])],
    },
  };
}

// ─── Fare rules / Reprice ────────────────────────────────────────────────────

export function mapFareRules(data: { fareRuleDetails?: { type?: string | null; fareRuleDetail?: string | null }[] | null }): FareRule[] {
  return (data.fareRuleDetails ?? [])
    .filter((r) => r.fareRuleDetail)
    .map((r) => ({ type: r.type ?? "Rule", text: (r.fareRuleDetail as string).replace(/\r\n/g, "\n") }));
}

export function mapReprice(raw: RawReprice): RepriceResult {
  const { legs } = mapDirections(raw.directions as RawDirection[][] | null | undefined);
  const fare = mapFare(raw);
  return {
    priceChanged: raw.isPriceChanged === true,
    bookable: raw.bookable !== false,
    refundable: raw.refundable === true,
    priceCodeRef: raw.priceCodeRef,
    itemCodeRef: raw.itemCodeRef,
    supplierBase: fare.supplierBase,
    supplierTaxes: fare.supplierTaxes,
    supplierTotal: fare.supplierTotal,
    perPax: fare.perPax,
    legs,
  };
}

// ─── Book / Ticket / PNR ─────────────────────────────────────────────────────

function cleanWarnings(w: (string | null)[] | null | undefined): string[] {
  return (w ?? []).map((x) => (x ?? "").trim()).filter(Boolean);
}

function mapTickets(infos: RawTicket["ticketInfoes"]): IssuedTicket[] {
  return (infos ?? []).map((t) => ({
    paxType: asPaxType(t.passengerInfo?.passengerType),
    firstName: t.passengerInfo?.nameElement?.firstName ?? "",
    lastName: t.passengerInfo?.nameElement?.lastName ?? "",
    ticketNumbers: (t.ticketNumbers ?? []).filter(Boolean),
  }));
}

/**
 * Book answers in one of two shapes (see plan §6.3): a hold ("Created", PNR,
 * ticketingTimeLimit) or — for direct-ticket fares — a NewTicket-style payload.
 * Anything we cannot make sense of is "unknown": for Book that means OUTCOME
 * UNKNOWN, never a definite failure.
 */
export function mapBook(
  raw: RawBook,
  fallback: { priceCodeRef: string; itemCodeRef: string },
  now: Date = new Date(),
): BookResult {
  const pnr = (raw.pnr ?? raw.bookingRefNumber ?? "").trim();
  if (!pnr) throw new SupplierError("unknown", "Book response carried no PNR", { endpoint: "book" });
  const bookingCodeRef = raw.bookingCodeRef ?? "";
  if (!bookingCodeRef) throw new SupplierError("unknown", "Book response carried no bookingCodeRef", { endpoint: "book" });

  const warnings = cleanWarnings(raw.warnings);
  const airlinePNRs = (raw.airlinesPNR ?? []).filter(Boolean);
  const priceCodeRef = raw.priceCodeRef || fallback.priceCodeRef;
  const itemCodeRef = raw.itemCodeRef || fallback.itemCodeRef;

  const direct = (raw.ticketInfoes && raw.ticketInfoes.length > 0) || !raw.bookingStatus;
  if (direct) {
    const tickets = mapTickets(raw.ticketInfoes);
    if (tickets.length === 0 || tickets.every((t) => t.ticketNumbers.length === 0)) {
      warnings.push("Direct-ticket response contained no ticket numbers");
    }
    return {
      kind: "ticketed",
      pnr,
      airlinePNRs: airlinePNRs.length ? airlinePNRs : [pnr],
      bookingCodeRef,
      priceCodeRef,
      itemCodeRef,
      ticketCodeRef: raw.ticketCodeRef ?? "",
      tickets,
      warnings,
    };
  }

  const rawLimit = (raw.ticketingTimeLimit ?? "").trim();
  // Book documents/sends dd/MM/yyyy (verified: booked 03-Jun-2025 17:55 → "05/06/2025 17:55:00").
  const ticketingDeadline = parseDeadline(rawLimit, "dmy", now);
  if (rawLimit && !ticketingDeadline) warnings.push(`Unparseable ticketingTimeLimit "${rawLimit}" — check PNR`);

  return {
    kind: "held",
    pnr,
    airlinePNRs: airlinePNRs.length ? airlinePNRs : [pnr],
    bookingCodeRef,
    priceCodeRef,
    itemCodeRef,
    ticketingDeadline,
    warnings,
  };
}

export function mapPnr(raw: RawPnr, fallbackPnr: string, now: Date = new Date()): PnrStatus {
  const rawLimit = (raw.lastTicketTime ?? "").trim();
  // PNR documents MM/dd/yyyy (sample "05/09/2026 16:06:00" fetched on 07-May-2026).
  const ticketingDeadline = parseDeadline(rawLimit, "mdy", now);
  const warnings = cleanWarnings(raw.warnings);
  if (rawLimit && !ticketingDeadline) warnings.push(`Unparseable lastTicketTime "${rawLimit}"`);
  return {
    pnr: raw.pnr ?? raw.bookingRef ?? fallbackPnr,
    status: raw.status ?? "",
    ticketingDeadline,
    warnings,
  };
}

export function mapTicket(raw: RawTicket): TicketResult {
  const tickets = mapTickets(raw.ticketInfoes);
  const warnings = cleanWarnings(raw.warnings);
  if (tickets.length === 0 || tickets.every((t) => t.ticketNumbers.length === 0)) {
    // Success envelope without ticket numbers: caller must reconcile, not assume.
    throw new SupplierError("unknown", "NewTicket succeeded but returned no ticket numbers", { endpoint: "issueTicket" });
  }
  return { ticketCodeRef: raw.ticketCodeRef ?? "", tickets, warnings };
}

/** AirTicketingDetails — top-level payload, no item1/item2 envelope. */
export function mapTicketingReport(raw: RawTicketingReport): TicketingReport | null {
  const info = raw.ticketInfo;
  if (!info) return null;
  const tickets: IssuedTicket[] = (raw.passengerInfo ?? []).map((p) => ({
    paxType: asPaxType(p.passengerType),
    firstName: p.first ?? "",
    lastName: p.last ?? "",
    ticketNumbers: (p.ticketNumbers ?? "").split(",").map((s) => s.trim()).filter(Boolean),
  }));
  return {
    status: info.status ?? "",
    isPaid: info.isPaid === true,
    isCompleted: info.isCompleted === true,
    ticketingPrice: Math.round(info.ticketingPrice ?? 0),
    pnr: info.pnr ?? "",
    tickets,
  };
}
