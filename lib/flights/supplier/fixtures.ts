/**
 * FixtureSupplier — FLIGHT_SUPPLIER=fixtures. Serves sanitized copies of the
 * recorded UAT payloads (scripts/fixtures/flights/*.json), rewritten so that
 * results match the request (endpoints, dates, passenger mix and prices).
 * Stateless for search/reprice (everything needed is encoded in the fake refs);
 * book / ticket / cancel keep a small in-memory ledger so pnr() and
 * ticketingReport() answer consistently within one server process.
 *
 * MAGIC SUFFIXES — append to a stored `itemCodeRef` (or `priceCodeRef`) in tests
 * to steer the fixture; they are carried through reprice → book → pnr/ticket:
 *   #PRICECHANGE      reprice: isPriceChanged:true, totals +5% (suffix is consumed)
 *   #DIRECT           reprice: bookable:false · book: kind "ticketed" (direct ticketing)
 *   #SOLDOUT          book: throws SupplierError("sold_out")
 *   #TIMEOUT          book: throws SupplierError("timeout") — nothing is booked
 *   #TICKETFAIL       issueTicket: throws SupplierError("upstream", insufficient balance)
 *   #TICKETTIMEOUT    issueTicket: throws "timeout" BUT the tickets ARE issued
 *                     (ticketingReport later shows Issued — the reconcile path)
 *   #TICKETLOST       issueTicket: throws "timeout" and nothing is issued
 */
import { createHash, randomBytes } from "node:crypto";
import { readFileSync } from "node:fs";
import path from "node:path";
import {
  CABIN_CLASSES,
  SupplierError,
  type BookPassenger,
  type BookResult,
  type CallContext,
  type ContactInput,
  type FareRule,
  type FlightSearchRequest,
  type FlightSupplier,
  type IssuedTicket,
  type PnrStatus,
  type RepriceResult,
  type SupplierHoldRef,
  type SupplierOfferRef,
  type TicketResult,
  type TicketingReport,
} from "@/lib/flights/types";
import { RawBook, RawOffer, RawReprice } from "@/lib/flights/supplier/raw";
import { countryOfAirport, mapBook, mapOffer, mapReprice, paxTypeForAge, type SupplierSearchOffer } from "@/lib/flights/mapping";
import { addDaysISO, localToPseudoUtcMs } from "@/lib/flights/time";

/* eslint-disable @typescript-eslint/no-explicit-any */
type Json = any;

// ─── Fixture loading ─────────────────────────────────────────────────────────

const FIXTURE_DIR = path.join(process.cwd(), "scripts", "fixtures", "flights");
const cache = new Map<string, Json>();

function fixture(name: string): Json {
  let v = cache.get(name);
  if (!v) {
    v = JSON.parse(readFileSync(path.join(FIXTURE_DIR, `${name}.json`), "utf8"));
    cache.set(name, v);
  }
  return structuredClone(v);
}

function fixtureName(req: FlightSearchRequest): string {
  if (req.tripType === "round-trip") return "roundtrip-search";
  if (req.tripType === "multi-city") return "multicity-search";
  return "oneway-search";
}

// ─── Fake refs ───────────────────────────────────────────────────────────────

const FLAG_RE = /((?:#[A-Z]+)+)$/;

function splitFlags(ref: string): { base: string; flags: Set<string> } {
  const m = FLAG_RE.exec(ref);
  if (!m) return { base: ref, flags: new Set() };
  return { base: ref.slice(0, m.index), flags: new Set(m[1].split("#").filter(Boolean)) };
}

function flagString(flags: Iterable<string>): string {
  return [...flags].map((f) => `#${f}`).join("");
}

interface RefPayload { r: FlightSearchRequest; i: number }

function encodePayload(p: RefPayload): string {
  return Buffer.from(JSON.stringify(p)).toString("base64url");
}

function decodeItemRef(itemCodeRef: string): { payload: RefPayload; flags: Set<string> } {
  const { base, flags } = splitFlags(itemCodeRef);
  const m = /^FX[1P]\.(.+)$/.exec(base);
  if (!m) throw new SupplierError("session_expired", "Fixture ref not recognised — search again", { endpoint: "fixtures" });
  try {
    return { payload: JSON.parse(Buffer.from(m[1], "base64url").toString("utf8")), flags };
  } catch {
    throw new SupplierError("session_expired", "Fixture ref is corrupt — search again", { endpoint: "fixtures" });
  }
}

function requestHash(req: FlightSearchRequest): string {
  return createHash("sha1").update(JSON.stringify(req)).digest("hex").slice(0, 12).toUpperCase();
}

// ─── Rewriting a fixture to match the request ────────────────────────────────

const AIRPORT_NAMES: Record<string, string> = {
  DAC: "Hazrat Shahjalal International Airport",
  CGP: "Shah Amanat International Airport",
  CXB: "Cox's Bazar Airport",
  ZYL: "Osmani International Airport",
  JSR: "Jessore Airport",
  RJH: "Shah Makhdum Airport",
  SPD: "Saidpur Airport",
  BZL: "Barisal Airport",
  DXB: "Dubai International Airport",
  SIN: "Singapore Changi Airport",
  DEL: "Indira Gandhi International Airport",
  CCU: "Netaji Subhas Chandra Bose International Airport",
  BKK: "Suvarnabhumi Airport",
  KUL: "Kuala Lumpur International Airport",
};
const HUBS = ["DXB", "SIN", "DEL", "KUL", "BKK"];

function airportName(code: string): string {
  return AIRPORT_NAMES[code] ?? `${code} Airport`;
}

function shiftDateTime(value: string | null | undefined, days: number): string | null | undefined {
  if (!value || days === 0) return value;
  return `${addDaysISO(value.slice(0, 10), days)}${value.slice(10)}`;
}

function dayDiff(from: string, to: string): number {
  const f = Date.parse(`${from}T00:00:00Z`);
  const t = Date.parse(`${to}T00:00:00Z`);
  return Math.round((t - f) / 86_400_000);
}

/** Makes one fixture direction (leg option) fly origin → destination on `date`. */
function rewriteLeg(dir: Json, origin: string, destination: string, date: string, cabin: string): Json {
  const segs: Json[] = dir.segments;
  const shift = dayDiff(segs[0].departure.slice(0, 10), date);
  const oldO = segs[0].from;
  const oldD = segs[segs.length - 1].to;
  const hub = HUBS.find((h) => h !== origin && h !== destination) ?? "DXB";

  const mapCode = (c: string): string => {
    if (c === oldO) return origin;
    if (c === oldD) return destination;
    return c === origin || c === destination ? hub : c; // keep connections from colliding with the new endpoints
  };

  dir.from = origin;
  dir.to = destination;
  dir.fromAirport = airportName(origin);
  dir.toAirport = airportName(destination);
  for (const s of segs) {
    const f = mapCode(s.from);
    const t = mapCode(s.to);
    if (f !== s.from) s.fromAirport = airportName(f);
    if (t !== s.to) s.toAirport = airportName(t);
    s.from = f;
    s.to = t;
    s.departure = shiftDateTime(s.departure, shift);
    s.arrival = shiftDateTime(s.arrival, shift);
    s.cabinClass = cabin;
    for (const d of s.details ?? []) {
      d.origin = s.from;
      d.destination = s.to;
      d.originName = s.fromAirport;
      d.destinationName = s.toAirport;
      d.departure = shiftDateTime(d.departure, shift);
      d.arrival = shiftDateTime(d.arrival, shift);
    }
  }
  collapseDomestic(dir, origin, destination);
  return dir;
}

/** A domestic hop is a short direct flight — collapse the long-haul itinerary to one ~1h05 segment. */
function collapseDomestic(dir: Json, origin: string, destination: string): void {
  const co = countryOfAirport(origin);
  if (!co || co !== countryOfAirport(destination)) return;
  const seg = dir.segments[0];
  const dep = localToPseudoUtcMs(String(seg.departure).replace(" ", "T"));
  const arr = new Date(dep + 65 * 60_000).toISOString().slice(0, 19).replace("T", " ");
  Object.assign(seg, { from: origin, to: destination, fromAirport: airportName(origin), toAirport: airportName(destination), arrival: arr, duration: ["1h 05m"], plane: ["ATR 72-600"] });
  seg.details = [{ origin, originName: airportName(origin), originTerminal: "1", destination, destinationName: airportName(destination), destinationTerminal: "1", departure: seg.departure, arrival: arr, flightTime: "1h 05m", travelTime: "1h 05m", equipment: "ATR 72-600" }];
  dir.segments = [seg];
  dir.stops = 0;
  dir.travelTime = "1h 05m";
}

const UNIT_FACTOR: Record<string, number> = { adt: 1, chd: 0.75, cnn: 0.75, inf: 0.1, ins: 0.75 };
const FARE_KEYS = ["adt", "chd", "cnn", "inf", "ins"] as const;

/** Recomputes passengerCounts / passengerFares / totals for the requested passenger mix. */
function applyPassengers(raw: Json, req: FlightSearchRequest, scale = 1): void {
  const counts = { adt: req.adults, chd: 0, cnn: 0, inf: req.infants - req.infantsWithSeat, ins: req.infantsWithSeat };
  for (const age of req.childAges) {
    if (paxTypeForAge(age) === "CNN") counts.cnn++;
    else counts.chd++;
  }
  const src = raw.passengerFares ?? {};
  const adt = src.adt ?? src.chd ?? src.cnn;
  const fares: Json = {};
  let total = 0, base = 0, taxes = 0, ait = 0;
  for (const k of FARE_KEYS) {
    const n = counts[k];
    if (!n) { fares[k] = null; continue; }
    const f = src[k] ?? {
      ...adt,
      basePrice: Math.round(adt.basePrice * UNIT_FACTOR[k]),
      taxes: Math.round(adt.taxes * UNIT_FACTOR[k]),
      ait: Math.round((adt.ait ?? 0) * UNIT_FACTOR[k]),
      totalPrice: Math.round(adt.totalPrice * UNIT_FACTOR[k]),
    };
    const g = { ...f };
    for (const field of ["basePrice", "taxes", "ait", "totalPrice", "equivalentBasePrice"]) {
      if (typeof g[field] === "number") g[field] = Math.round(g[field] * scale);
    }
    fares[k] = g;
    total += n * g.totalPrice;
    base += n * g.basePrice;
    taxes += n * g.taxes;
    ait += n * (g.ait ?? 0);
  }
  raw.passengerFares = fares;
  raw.passengerCounts = counts;
  raw.totalPrice = total;
  raw.basePrice = base;
  raw.eqivqlBasePrice = base;
  raw.taxes = taxes;
  if (raw.bookingComponents?.[0]) {
    Object.assign(raw.bookingComponents[0], { totalPrice: total, basePrice: base, taxes, ait });
  }
}

/** Builds the raw (supplier-shaped) offers for a request, with deterministic fake refs. */
function buildRawOffers(req: FlightSearchRequest, scale = 1): Json[] {
  const hash = requestHash(req);
  const cabin = CABIN_CLASSES[req.cabinClass];
  const items: Json[] = fixture(fixtureName(req)).response.item1.airSearchResponses;
  return items.map((raw, i) => {
    const legs: Json[][] = [];
    req.routes.forEach((route, n) => {
      const srcLeg = raw.directions[Math.min(n, raw.directions.length - 1)];
      const dir = rewriteLeg(structuredClone(srcLeg[0]), route.origin, route.destination, route.departureDate, cabin);
      dir.segments.forEach((s: Json, k: number) => (s.segmentCodeRef = `FXS.${hash}.${i}.${n}.${k}`));
      legs.push([dir]);
    });
    raw.directions = legs;
    raw.uniqueTransID = `FXT${hash}`;
    raw.itemCodeRef = `FX1.${encodePayload({ r: req, i })}`;
    raw.brandedFares = null;
    raw.bookable = true;
    applyPassengers(raw, req, scale);
    return raw;
  });
}

// ─── In-memory ledger ────────────────────────────────────────────────────────

interface HoldState {
  uniqueTransID: string;
  deadline: Date;
  status: "Booked" | "Ticketed" | "Cancelled";
  passengers: { paxType: IssuedTicket["paxType"]; firstName: string; lastName: string }[];
  total: number;
  tickets?: IssuedTicket[];
  ticketCodeRef?: string;
}
const holds = new Map<string, HoldState>();
const reports = new Map<string, TicketingReport>();
let ticketSeq = 0;

function newPnr(): string {
  return `FX${randomBytes(4).toString("hex").slice(0, 4).toUpperCase()}`;
}

function issue(pnr: string, uniqueTransID: string, state: HoldState): IssuedTicket[] {
  const tickets: IssuedTicket[] = state.passengers.map((p) => ({
    ...p,
    ticketNumbers: [`77924${String(++ticketSeq).padStart(8, "0")}`],
  }));
  state.status = "Ticketed";
  state.tickets = tickets;
  state.ticketCodeRef = `FXK.${pnr}`;
  reports.set(uniqueTransID, {
    status: "Issued",
    isPaid: true,
    isCompleted: true,
    ticketingPrice: state.total,
    pnr,
    tickets,
  });
  return tickets;
}

function bookingFlags(ref: { itemCodeRef: string; priceCodeRef?: string }): Set<string> {
  return new Set([...splitFlags(ref.itemCodeRef).flags, ...splitFlags(ref.priceCodeRef ?? "").flags]);
}

// ─── The supplier ────────────────────────────────────────────────────────────

export class FixtureSupplier implements FlightSupplier {
  async search(req: FlightSearchRequest, _ctx?: CallContext) {
    void _ctx;
    const raws = buildRawOffers(req);
    const offers: SupplierSearchOffer[] = [];
    for (const raw of raws) {
      const mapped = mapOffer(RawOffer.parse(raw));
      if (mapped) offers.push(mapped);
    }
    const byCarrier = new Map<string, { code: string; name: string; minPrice: number }>();
    for (const { offer } of offers) {
      const cur = byCarrier.get(offer.platingCarrier);
      if (!cur || offer.fare.supplierTotal < cur.minPrice) {
        byCarrier.set(offer.platingCarrier, { code: offer.platingCarrier, name: offer.platingCarrierName, minPrice: offer.fare.supplierTotal });
      }
    }
    const stops = [...new Set(offers.map((o) => Math.max(...o.offer.legs.map((l) => l.stops))))].sort((a, b) => a - b);
    return { offers, filters: { airlines: [...byCarrier.values()], stops } };
  }

  async fareRules(ref: SupplierOfferRef, _ctx?: CallContext): Promise<FareRule[]> {
    void _ctx;
    decodeItemRef(ref.itemCodeRef);
    return [
      { type: "Penalties (Or) Change Fee", text: "CHANGES\n  BEFORE DEPARTURE - BDT 3000 PER PASSENGER\n  AFTER DEPARTURE  - BDT 4500 PER PASSENGER\nCANCELLATION\n  BEFORE DEPARTURE - BDT 4000 PER PASSENGER\n  NO-SHOW          - NON-REFUNDABLE" },
      { type: "ADV RES/TKTG", text: "RESERVATIONS AND TICKETING MUST BE COMPLETED WITHIN 48 HOURS OF BOOKING." },
      { type: "Min Stay", text: "NO MINIMUM STAY REQUIREMENT." },
      { type: "Travel Restrictions", text: "TRAVEL MUST COMMENCE ON OR BEFORE THE LAST DATE SHOWN ON THE TICKET." },
    ];
  }

  async reprice(ref: SupplierOfferRef, _ctx?: CallContext): Promise<RepriceResult> {
    void _ctx;
    const { payload, flags } = decodeItemRef(ref.itemCodeRef);
    const changed = flags.has("PRICECHANGE");
    const raw = buildRawOffers(payload.r, changed ? 1.05 : 1)[payload.i];
    if (!raw) throw new SupplierError("session_expired", "Offer no longer in fixture", { endpoint: "reprice" });
    flags.delete("PRICECHANGE");
    const suffix = flagString(flags);
    const base = encodePayload(payload);
    const item1 = {
      ...raw,
      isPriceChanged: changed,
      currency: "BDT",
      bookable: !flags.has("DIRECT"),
      priceCodeRef: `FXP.${base}${suffix}`,
      itemCodeRef: `FX1.${base}${suffix}`,
    };
    return mapReprice(RawReprice.parse(item1));
  }

  async book(
    input: { ref: { uniqueTransID: string; itemCodeRef: string; priceCodeRef: string }; passengers: BookPassenger[]; contact: ContactInput },
    _ctx?: CallContext,
  ): Promise<BookResult> {
    void _ctx;
    const { ref, passengers } = input;
    const flags = bookingFlags(ref);
    if (flags.has("SOLDOUT")) throw new SupplierError("sold_out", "Fixture: seats no longer available", { endpoint: "book", uniqueTransID: ref.uniqueTransID });
    if (flags.has("TIMEOUT")) throw new SupplierError("timeout", "Fixture: supplier did not answer", { endpoint: "book", uniqueTransID: ref.uniqueTransID });
    if (!passengers.length) throw new SupplierError("invalid_request", "No passengers", { endpoint: "book" });

    const { payload } = decodeItemRef(ref.itemCodeRef);
    const raw = buildRawOffers(payload.r)[payload.i];
    const pnr = newPnr();
    const state: HoldState = {
      uniqueTransID: ref.uniqueTransID,
      deadline: new Date(Date.now() + 48 * 3_600_000),
      status: "Booked",
      passengers: passengers.map((p) => ({ paxType: p.paxType, firstName: p.firstName, lastName: p.lastName })),
      total: raw?.totalPrice ?? 0,
    };
    holds.set(pnr, state);

    const direct = flags.has("DIRECT");
    const item1: Json = {
      pnr,
      airlinesPNR: [pnr],
      bookingRefNumber: pnr,
      bookingCodeRef: `FXB.${pnr}`,
      priceCodeRef: ref.priceCodeRef,
      itemCodeRef: ref.itemCodeRef,
      uniqueTransID: ref.uniqueTransID,
      warnings: [],
      message: "Booking Confirmed (fixture)",
    };
    if (direct) {
      const tickets = issue(pnr, ref.uniqueTransID, state);
      item1.ticketCodeRef = state.ticketCodeRef;
      item1.ticketInfoes = tickets.map((t) => ({
        passengerInfo: { nameElement: { firstName: t.firstName, lastName: t.lastName }, passengerType: t.paxType },
        ticketNumbers: t.ticketNumbers,
      }));
    } else {
      item1.bookingStatus = "Created";
      item1.ticketingTimeLimit = formatDmy(state.deadline);
    }
    return mapBook(RawBook.parse(item1), { priceCodeRef: ref.priceCodeRef, itemCodeRef: ref.itemCodeRef });
  }

  async pnr(ref: SupplierHoldRef, _ctx?: CallContext): Promise<PnrStatus> {
    void _ctx;
    const s = holds.get(ref.pnr);
    return {
      pnr: ref.pnr,
      status: s?.status === "Ticketed" ? "Ticketed" : s?.status === "Cancelled" ? "Cancelled" : "Booked",
      ticketingDeadline: s?.deadline ?? new Date(Date.now() + 48 * 3_600_000),
      warnings: [],
    };
  }

  async issueTicket(ref: SupplierHoldRef, _ctx?: CallContext): Promise<TicketResult> {
    void _ctx;
    const flags = bookingFlags(ref);
    const meta = { endpoint: "issueTicket", uniqueTransID: ref.uniqueTransID };
    if (flags.has("TICKETFAIL")) throw new SupplierError("upstream", "Fixture: insufficient agent balance", meta);

    let state = holds.get(ref.pnr);
    if (!state) {
      state = { uniqueTransID: ref.uniqueTransID, deadline: new Date(Date.now() + 3_600_000), status: "Booked", total: 0, passengers: [{ paxType: "ADT", firstName: "Test", lastName: "Passenger" }] };
      holds.set(ref.pnr, state);
    }
    if (state.status === "Cancelled") throw new SupplierError("deadline_passed", "Fixture: booking was released", meta);
    if (flags.has("TICKETLOST")) throw new SupplierError("timeout", "Fixture: supplier did not answer", meta);
    const tickets = state.tickets ?? issue(ref.pnr, ref.uniqueTransID, state);
    if (flags.has("TICKETTIMEOUT")) throw new SupplierError("timeout", "Fixture: supplier did not answer (tickets were issued)", meta);
    return { ticketCodeRef: state.ticketCodeRef ?? `FXK.${ref.pnr}`, tickets, warnings: [] };
  }

  async cancel(ref: SupplierHoldRef, _ctx?: CallContext): Promise<{ cancelled: boolean }> {
    void _ctx;
    const s = holds.get(ref.pnr);
    if (s?.status === "Ticketed") return { cancelled: false };
    if (s) s.status = "Cancelled";
    return { cancelled: true };
  }

  async ticketingReport(uniqueTransID: string, _ctx?: CallContext): Promise<TicketingReport | null> {
    void _ctx;
    return reports.get(uniqueTransID) ?? null;
  }
}

/** dd/MM/yyyy HH:mm:ss in Asia/Dhaka — the format the real Book endpoint uses. */
function formatDmy(d: Date): string {
  const t = new Date(d.getTime() + 6 * 3_600_000);
  const p = (n: number) => String(n).padStart(2, "0");
  return `${p(t.getUTCDate())}/${p(t.getUTCMonth() + 1)}/${t.getUTCFullYear()} ${p(t.getUTCHours())}:${p(t.getUTCMinutes())}:${p(t.getUTCSeconds())}`;
}
