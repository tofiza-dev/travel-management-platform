/**
 * Flight search: validation, cache, supplier call, markup, persistence.
 * Server-only (touches Mongo and the supplier) — but exports plain functions so
 * tsx scripts can use it. `validateSearchRequest` / `parseSearchParams` are pure.
 */
import { createHash } from "node:crypto";
import mongoose from "mongoose";
import { z } from "zod";
import { connectDB } from "@/lib/db/connect";
import { env } from "@/lib/env";
import { FlightSearch, SEARCH_REUSE_MINUTES, SEARCH_TTL_MINUTES, type IFlightSearch } from "@/lib/models/FlightSearch";
import { loadActiveMarkupRules, priceOffer } from "@/lib/flights/pricing";
import { getSupplier } from "@/lib/flights/supplier";
import { addDaysISO, todayInSupplierTz } from "@/lib/flights/time";
import {
  CABIN_CLASSES,
  MAX_LEGS,
  MAX_PASSENGERS,
  type CabinClass,
  type FlightOffer,
  type FlightSearchRequest,
  type FlightSearchResult,
  type SearchFilters,
  type SupplierOfferRef,
  type TripType,
} from "@/lib/flights/types";

// ─── Validation ──────────────────────────────────────────────────────────────

export type ValidationResult =
  | { ok: true; value: FlightSearchRequest }
  | { ok: false; errors: string[] };

const IATA = /^[A-Z]{3}$/;
const CARRIER = /^[A-Z0-9]{2}$/;
const DATE = /^\d{4}-\d{2}-\d{2}$/;
const MAX_DAYS_AHEAD = 360;

function isRealDate(s: string): boolean {
  if (!DATE.test(s)) return false;
  const [y, m, d] = s.split("-").map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d));
  return dt.getUTCFullYear() === y && dt.getUTCMonth() === m - 1 && dt.getUTCDate() === d;
}

const upper = (v: unknown) => (typeof v === "string" ? v.trim().toUpperCase() : v);

const routeSchema = z.object({
  origin: z.preprocess(upper, z.string()),
  destination: z.preprocess(upper, z.string()),
  departureDate: z.preprocess((v) => (typeof v === "string" ? v.trim() : v), z.string()),
});

const requestSchema = z.object({
  tripType: z.enum(["one-way", "round-trip", "multi-city"], { error: "Choose one-way, round-trip or multi-city" }),
  routes: z.array(routeSchema, { error: "Add at least one flight" }),
  adults: z.number({ error: "Number of adults is required" }).int("Number of adults must be a whole number"),
  childAges: z.array(z.number({ error: "Each child's age must be a number" }).int("Each child's age must be a whole number")).default([]),
  infants: z.number().int("Number of infants must be a whole number").default(0),
  infantsWithSeat: z.number().int().default(0),
  cabinClass: z.number().int().default(1),
  preferredCarriers: z.array(z.preprocess(upper, z.string())).default([]),
  prohibitedCarriers: z.array(z.preprocess(upper, z.string())).default([]),
});

export function validateSearchRequest(input: unknown, now: Date = new Date()): ValidationResult {
  const parsed = requestSchema.safeParse(input);
  if (!parsed.success) {
    return { ok: false, errors: [...new Set(parsed.error.issues.map((i) => i.message))] };
  }
  const v = parsed.data;
  const errors: string[] = [];
  const today = todayInSupplierTz(now);
  const latest = addDaysISO(today, MAX_DAYS_AHEAD);

  // Route count vs trip type
  const n = v.routes.length;
  if (v.tripType === "one-way" && n !== 1) errors.push("A one-way search needs exactly one flight");
  if (v.tripType === "round-trip" && n !== 2) errors.push("A round trip needs an outbound and a return flight");
  if (v.tripType === "multi-city" && (n < 2 || n > MAX_LEGS)) errors.push(`A multi-city search needs between 2 and ${MAX_LEGS} flights`);

  v.routes.forEach((r, i) => {
    const label = n > 1 ? (v.tripType === "round-trip" ? (i === 0 ? "outbound" : "return") : `flight ${i + 1}`) : "";
    const where = label ? ` (${label})` : "";
    if (!IATA.test(r.origin)) errors.push(`Choose a departure airport${where}`);
    if (!IATA.test(r.destination)) errors.push(`Choose a destination airport${where}`);
    if (IATA.test(r.origin) && r.origin === r.destination) errors.push(`Departure and destination must be different${where}`);
    if (!isRealDate(r.departureDate)) {
      errors.push(`Choose a valid travel date${where}`);
    } else {
      if (r.departureDate < today) errors.push(`Travel date${where} cannot be in the past`);
      else if (r.departureDate > latest) errors.push(`Travel date${where} must be within ${MAX_DAYS_AHEAD} days from today`);
    }
  });
  for (let i = 1; i < n; i++) {
    const a = v.routes[i - 1].departureDate;
    const b = v.routes[i].departureDate;
    if (isRealDate(a) && isRealDate(b) && b < a) {
      errors.push(v.tripType === "round-trip" ? "Return date cannot be before the departure date" : `Flight ${i + 1} cannot depart before flight ${i}`);
    }
  }

  // Passengers
  const children = v.childAges.length;
  if (v.adults < 1 || v.adults > MAX_PASSENGERS) errors.push(`Adults must be between 1 and ${MAX_PASSENGERS}`);
  if (v.childAges.some((a) => a < 2 || a > 11)) errors.push("Each child must be aged 2 to 11 on the travel date");
  if (v.infants < 0) errors.push("Infants cannot be negative");
  if (v.infants > v.adults) errors.push("There can be no more infants than adults");
  if (v.infantsWithSeat < 0 || v.infantsWithSeat > v.infants) errors.push("Infants with their own seat cannot exceed the number of infants");
  if (v.adults + children + Math.max(0, v.infants) > MAX_PASSENGERS) errors.push(`You can book up to ${MAX_PASSENGERS} passengers at a time`);

  if (!(v.cabinClass in CABIN_CLASSES)) errors.push("Choose a valid cabin class");
  for (const c of [...v.preferredCarriers, ...v.prohibitedCarriers]) {
    if (!CARRIER.test(c)) errors.push(`"${c}" is not a valid airline code`);
  }

  if (errors.length) return { ok: false, errors: [...new Set(errors)] };
  return {
    ok: true,
    value: {
      tripType: v.tripType,
      routes: v.routes.map((r) => ({ origin: r.origin, destination: r.destination, departureDate: r.departureDate })),
      adults: v.adults,
      childAges: v.childAges,
      infants: v.infants,
      infantsWithSeat: v.infantsWithSeat,
      cabinClass: v.cabinClass as CabinClass,
      preferredCarriers: v.preferredCarriers,
      prohibitedCarriers: v.prohibitedCarriers,
    },
  };
}

// ─── URL params ──────────────────────────────────────────────────────────────

type SP = Record<string, string | string[] | undefined>;

const CABIN_BY_LABEL: Record<string, CabinClass> = {
  economy: 1,
  "premium economy": 2,
  business: 3,
  first: 4,
  "premium first": 5,
};

function one(sp: SP, key: string): string | undefined {
  const v = sp[key];
  const s = Array.isArray(v) ? v[0] : v;
  return s === undefined ? undefined : s.trim();
}

function intParam(sp: SP, key: string, fallback: number, errors: string[], label: string): number {
  const raw = one(sp, key);
  if (raw === undefined || raw === "") return fallback;
  if (!/^\d+$/.test(raw)) {
    errors.push(`${label} must be a whole number`);
    return fallback;
  }
  return parseInt(raw, 10);
}

/**
 * Reads the query string produced by components/home/FlightSearchForm.tsx
 * (`from` `to` `departure` `returnDate`, or `from1..n` `to1..n` `departure1..n`
 * for multi-city; `adults` `children` `infants`; `cabinClass` as a label such as
 * "Economy"; `tripType`) plus the newer `childAges=6,3` and `infantsWithSeat=0`.
 */
export function parseSearchParams(sp: SP, now: Date = new Date()): ValidationResult {
  const errors: string[] = [];
  const tripTypeRaw = one(sp, "tripType") ?? "one-way";
  const tripType: TripType = (["one-way", "round-trip", "multi-city"] as const).includes(tripTypeRaw as TripType)
    ? (tripTypeRaw as TripType)
    : "one-way";
  if (tripTypeRaw !== tripType) errors.push("Choose one-way, round-trip or multi-city");

  const routes: { origin: string; destination: string; departureDate: string }[] = [];
  if (tripType === "multi-city") {
    for (let i = 1; i <= MAX_LEGS + 1; i++) {
      const o = one(sp, `from${i}`);
      const d = one(sp, `to${i}`);
      const dt = one(sp, `departure${i}`);
      if (!o && !d && !dt) {
        if (i > 2) break;
        continue; // tolerate holes in the first two
      }
      routes.push({ origin: o ?? "", destination: d ?? "", departureDate: dt ?? "" });
    }
  } else {
    routes.push({ origin: one(sp, "from") ?? "", destination: one(sp, "to") ?? "", departureDate: one(sp, "departure") ?? "" });
    if (tripType === "round-trip") {
      const ret = one(sp, "returnDate");
      routes.push({ origin: one(sp, "to") ?? "", destination: one(sp, "from") ?? "", departureDate: ret ?? "" });
      if (!ret) errors.push("Choose a return date");
    }
  }

  const adults = intParam(sp, "adults", 1, errors, "Adults");
  const childrenCount = intParam(sp, "children", 0, errors, "Children");
  const infants = intParam(sp, "infants", 0, errors, "Infants");
  const infantsWithSeat = intParam(sp, "infantsWithSeat", 0, errors, "Infants with seat");

  const agesRaw = one(sp, "childAges");
  let childAges: number[] = [];
  if (agesRaw) {
    const parts = agesRaw.split(",").map((s) => s.trim()).filter(Boolean);
    if (parts.some((p) => !/^\d+$/.test(p))) errors.push("Each child's age must be a whole number");
    childAges = parts.filter((p) => /^\d+$/.test(p)).map(Number);
  }
  const declared = sp.children === undefined ? childAges.length : childrenCount;
  if (childAges.length !== declared) {
    errors.push(childAges.length === 0 ? "Enter the age of each child" : "Enter an age for every child");
  }

  const cabinRaw = one(sp, "cabinClass");
  let cabinClass: CabinClass = 1;
  if (cabinRaw) {
    const byLabel = CABIN_BY_LABEL[cabinRaw.toLowerCase()];
    const byNumber = /^[1-5]$/.test(cabinRaw) ? (Number(cabinRaw) as CabinClass) : undefined;
    if (byLabel || byNumber) cabinClass = (byLabel ?? byNumber) as CabinClass;
    else errors.push("Choose a valid cabin class");
  }

  const result = validateSearchRequest(
    { tripType, routes, adults, childAges, infants, infantsWithSeat, cabinClass, preferredCarriers: [], prohibitedCarriers: [] },
    now,
  );
  const all = [...errors, ...(result.ok ? [] : result.errors)];
  if (all.length) return { ok: false, errors: [...new Set(all)] };
  return result;
}

// ─── Normalise + hash ────────────────────────────────────────────────────────

export function normaliseRequest(req: FlightSearchRequest): FlightSearchRequest {
  return {
    tripType: req.tripType,
    routes: req.routes.map((r) => ({
      origin: r.origin.trim().toUpperCase(),
      destination: r.destination.trim().toUpperCase(),
      departureDate: r.departureDate,
    })),
    adults: req.adults,
    // Order of children's ages does not change the fare, so sort for better cache hits.
    childAges: [...req.childAges].sort((a, b) => a - b),
    infants: req.infants,
    infantsWithSeat: req.infantsWithSeat,
    cabinClass: req.cabinClass,
    preferredCarriers: [...new Set(req.preferredCarriers.map((c) => c.toUpperCase()))].sort(),
    prohibitedCarriers: [...new Set(req.prohibitedCarriers.map((c) => c.toUpperCase()))].sort(),
  };
}

export function hashRequest(req: FlightSearchRequest): string {
  // The supplier (and its host) is part of the key: results and their opaque
  // refs from fixtures or another environment must never be reused live.
  // process.env, not `env`: hashing must not require the whole server config.
  const source =
    process.env.FLIGHT_SUPPLIER === "fixtures" ? "fixtures" : `live:${process.env.FLIGHT_API_SEARCH_URL ?? ""}`;
  return createHash("sha256").update(source).update(JSON.stringify(normaliseRequest(req))).digest("hex");
}

// ─── Search ──────────────────────────────────────────────────────────────────

function buildFilters(offers: FlightOffer[]): SearchFilters {
  const airlines = new Map<string, { code: string; name: string; minPrice: number }>();
  const stops = new Set<number>();
  let min = Infinity;
  let max = 0;
  for (const o of offers) {
    const cur = airlines.get(o.platingCarrier);
    if (!cur || o.fare.total < cur.minPrice) {
      airlines.set(o.platingCarrier, { code: o.platingCarrier, name: o.platingCarrierName, minPrice: o.fare.total });
    }
    stops.add(Math.max(...o.legs.map((l) => l.stops)));
    min = Math.min(min, o.fare.total);
    max = Math.max(max, o.fare.total);
  }
  return {
    airlines: [...airlines.values()].sort((a, b) => a.minPrice - b.minPrice),
    stops: [...stops].sort((a, b) => a - b),
    minPrice: offers.length ? min : 0,
    maxPrice: max,
  };
}

function toResult(doc: Pick<IFlightSearch, "_id" | "request" | "offers" | "filters" | "createdAt" | "expiresAt">): FlightSearchResult {
  return {
    searchId: String(doc._id),
    request: doc.request,
    offers: doc.offers,
    filters: doc.filters,
    createdAt: new Date(doc.createdAt).toISOString(),
    expiresAt: new Date(doc.expiresAt).toISOString(),
  };
}

/**
 * One supplier call per uncached search and one Mongo read for markup rules
 * (the two run concurrently). Direct-ticket fares are hidden unless
 * FLIGHTS_DIRECT_TICKET is on.
 */
export async function runSearch(input: FlightSearchRequest): Promise<FlightSearchResult> {
  const req = normaliseRequest(input);
  const requestHash = hashRequest(req);
  await connectDB();

  const now = Date.now();
  const cached = await FlightSearch.findOne({
    requestHash,
    createdAt: { $gte: new Date(now - SEARCH_REUSE_MINUTES * 60_000) },
    expiresAt: { $gt: new Date(now) },
    // A search the supplier has already been asked to Book against cannot be booked again.
    bookedBy: null,
  })
    .sort({ createdAt: -1 })
    .lean();
  if (cached) return toResult(cached);

  const [supplied, rules] = await Promise.all([getSupplier().search(req), loadActiveMarkupRules()]);

  const searchId = new mongoose.Types.ObjectId();
  const sid = String(searchId);
  const showDirect = env.FLIGHTS_DIRECT_TICKET;

  const priced = supplied.offers
    .filter(({ offer }) => offer.bookable || showDirect)
    .map(({ offer, ref }) => {
      const p = priceOffer(
        {
          platingCarrier: offer.platingCarrier,
          origin: offer.legs[0].from,
          destination: offer.legs[0].to,
          perPax: offer.fare.perPax,
          supplierBase: offer.fare.supplierBase,
          supplierTaxes: offer.fare.supplierTaxes,
          supplierTotal: offer.fare.supplierTotal,
        },
        rules,
      );
      return { offer, ref, markup: p.markup, total: p.total };
    })
    .sort((a, b) => a.total - b.total);

  const offers: FlightOffer[] = priced.map(({ offer, markup, total }, i) => ({
    ...offer,
    id: `${sid}.${i}`,
    searchId: sid,
    fare: { ...offer.fare, markup, total },
  }));
  const refs: SupplierOfferRef[] = priced.map((p) => p.ref);

  const createdAt = new Date();
  const expiresAt = new Date(createdAt.getTime() + SEARCH_TTL_MINUTES * 60_000);
  const filters = buildFilters(offers);

  await FlightSearch.create({ _id: searchId, requestHash, request: req, offers, refs, filters, expiresAt });
  return toResult({ _id: searchId, request: req, offers, filters, createdAt, expiresAt });
}

function liveId(id: string): mongoose.Types.ObjectId | null {
  return mongoose.isValidObjectId(id) && /^[a-f0-9]{24}$/i.test(id) ? new mongoose.Types.ObjectId(id) : null;
}

/** Offers only — supplier refs are never selected. null when missing or expired. */
export async function getSearch(searchId: string): Promise<FlightSearchResult | null> {
  const oid = liveId(searchId);
  if (!oid) return null;
  await connectDB();
  const doc = await FlightSearch.findById(oid).lean();
  if (!doc || doc.expiresAt.getTime() <= Date.now()) return null;
  return toResult(doc);
}

/** Server-side only: the offer plus its opaque supplier ref and the original request. */
export async function getOfferWithRef(
  offerId: string,
): Promise<{ offer: FlightOffer; ref: SupplierOfferRef; request: FlightSearchRequest; searchBooked: boolean } | null> {
  const m = /^([a-f0-9]{24})\.(\d{1,4})$/i.exec(offerId);
  if (!m) return null;
  await connectDB();
  const doc = await FlightSearch.findById(m[1]).select("+refs").lean();
  if (!doc || doc.expiresAt.getTime() <= Date.now()) return null;
  const i = parseInt(m[2], 10);
  const offer = doc.offers[i];
  const ref = doc.refs?.[i];
  if (!offer || !ref) return null;
  return { offer, ref, request: doc.request, searchBooked: doc.bookedBy != null };
}
