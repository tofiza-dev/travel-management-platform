/**
 * Pure tests for the flight supplier adapter — no database, no network.
 * Run: npx tsx scripts/test-flights-mapping.ts
 */
import { readFileSync } from "node:fs";
import path from "node:path";
import {
  isDomestic, mapBook, mapOffer, mapPnr, mapReprice, mapSearchData, mapTicket, mapTicketingReport,
  paxTypeForAge, toSupplierPassengers, toSupplierSearchBody,
} from "@/lib/flights/mapping";
import { classifyMessage, flatRefusal } from "@/lib/flights/supplier/client";
import { RawBook, RawOffer, RawPnr, RawReprice, RawTicket, RawTicketingReport } from "@/lib/flights/supplier/raw";
import { redact } from "@/lib/flights/supplier/redact";
import { FixtureSupplier } from "@/lib/flights/supplier/fixtures";
import { addDaysISO, parseDeadline, parseDurationMinutes, todayInSupplierTz } from "@/lib/flights/time";
import { hashRequest, normaliseRequest, parseSearchParams, validateSearchRequest } from "@/lib/flights/search";
import { SupplierError, type BookPassenger, type FlightSearchRequest } from "@/lib/flights/types";

let failures = 0;
function check(label: string, pass: boolean, detail = "") {
  console.log(`  ${pass ? "PASS" : "FAIL"}  ${label.padEnd(64)} ${detail}`);
  if (!pass) failures++;
}
const section = (s: string) => console.log(`\n${s}`);

/* eslint-disable @typescript-eslint/no-explicit-any */
const dir = path.join(process.cwd(), "scripts", "fixtures", "flights");
const load = (n: string): any => JSON.parse(readFileSync(path.join(dir, `${n}.json`), "utf8"));
const offersOf = (n: string): any[] => load(n).response.item1.airSearchResponses;

async function main() {
  // ─── One-way ───────────────────────────────────────────────────────────────
  section("One-way search (CGP→DXB, 2 ADT + CHD 6 + CNN 3 + INF)");
  const ow = mapSearchData(load("oneway-search").response.item1);
  const o1 = ow.offers[0].offer;
  check("all 4 offers mapped, none skipped", ow.offers.length === 4 && ow.skipped === 0);
  check("one leg, 1 stop, 2 segments", o1.legs.length === 1 && o1.legs[0].stops === 1 && o1.legs[0].segments.length === 2);
  check("route CGP→DXB", o1.legs[0].from === "CGP" && o1.legs[0].to === "DXB");
  check("segment time is local ISO string", o1.legs[0].segments[0].departure === "2025-07-06T09:35:00");
  check("flight number display 'BS 322'", o1.legs[0].segments[0].flightNumber === "BS 322");
  check("layover computed at DAC", o1.legs[0].layovers.length === 1 && o1.legs[0].layovers[0].airport === "DAC" && o1.legs[0].layovers[0].minutes > 0,
    JSON.stringify(o1.legs[0].layovers));
  check("leg duration from travelTime (17h50m)", o1.legs[0].durationMinutes === 17 * 60 + 50);
  check("segment duration 55m", o1.legs[0].segments[0].durationMinutes === 55);
  check("baggage mapped per pax type", o1.legs[0].segments[0].baggage.some((b) => b.paxType === "ADT" && b.units === "kg"));
  check("international (CGP→DXB)", o1.domestic === false);
  check("plating carrier BS / US-Bangla", o1.platingCarrier === "BS" && o1.platingCarrierName === "US-Bangla");
  check("bookable + refundable", o1.bookable && o1.refundable);
  check("fare totals 127737 = 89655 + 38082", o1.fare.supplierTotal === 127737 && o1.fare.supplierBase === 89655 && o1.fare.supplierTaxes === 38082);
  const pp = o1.fare.perPax;
  check("pax buckets ADT2 CHD1 CNN1 INF1, no INS", pp.ADT?.count === 2 && pp.CHD?.count === 1 && pp.CNN?.count === 1 && pp.INF?.count === 1 && !pp.INS);
  check("per-pax ADT 23908 + 9876 = 33784", pp.ADT?.base === 23908 && pp.ADT?.total === 33784 && pp.ADT?.taxes === 9876);
  const sumPax = Object.values(pp).reduce((n, f) => n + f!.count * f!.total, 0);
  check("Σ(count × per-pax total) = supplierTotal", sumPax === o1.fare.supplierTotal, `${sumPax}`);
  check("ref carries uniqueTransID + itemCodeRef + 2 segment refs", !!ow.offers[0].ref.uniqueTransID && !!ow.offers[0].ref.itemCodeRef && ow.offers[0].ref.segmentCodeRefs.length === 2);
  check("filters: airline BS", ow.filters.airlines[0]?.code === "BS" && ow.filters.stops.includes(1));
  check("paxTypeForAge 6→CHD 3→CNN 1→INF 1(seat)→INS 30→ADT",
    paxTypeForAge(6) === "CHD" && paxTypeForAge(3) === "CNN" && paxTypeForAge(1) === "INF" && paxTypeForAge(1, true) === "INS" && paxTypeForAge(30) === "ADT");

  // ─── Round trip ────────────────────────────────────────────────────────────
  section("Round trip (one fare, two legs)");
  const rt = mapSearchData(load("roundtrip-search").response.item1);
  const r1 = rt.offers[0];
  check("2 legs, one combined fare", r1.offer.legs.length === 2 && r1.offer.fare.supplierTotal === 206393);
  check("return leg DXB→CGP", r1.offer.legs[1].from === "DXB" && r1.offer.legs[1].to === "CGP");
  check("segment refs from both legs (4)", r1.ref.segmentCodeRefs.length === 4);

  // ─── Multi-city ────────────────────────────────────────────────────────────
  section("Multi-city");
  const mc = mapSearchData(load("multicity-search").response.item1);
  check("6 offers, 2 legs each", mc.offers.length === 6 && mc.offers.every((o) => o.offer.legs.length === 2));
  check("multiple options per leg → first taken", mc.offers[1].offer.legs[0].segments[1].departure === "2026-10-21T14:40:00");
  check("float prices rounded to integers", Number.isInteger(mc.offers[0].offer.fare.supplierTotal) && mc.offers[0].offer.fare.supplierTotal === 301474);
  check("null terminal '0' dropped", mc.offers[0].offer.legs[0].segments[0].fromTerminal === "2" && mc.offers[0].offer.legs[0].segments[0].toTerminal === undefined);
  check("airport→country: BD domestic, BD↔AE international", isDomestic(mapSearchData({ airSearchResponses: [{ ...offersOf("oneway-search")[0] }] }).offers[0].offer.legs) === false);
  const bad = mapSearchData({ airSearchResponses: [{ nope: true }, offersOf("oneway-search")[0]] });
  check("malformed offer skipped, search survives", bad.offers.length === 1 && bad.skipped === 1);

  // domestic: rewrite a leg to DAC→CXB
  const domRaw = structuredClone(offersOf("roundtrip-search")[0]);
  const dd = domRaw.directions[0][0];
  dd.segments = [dd.segments[0]];
  dd.segments[0].from = "DAC"; dd.segments[0].to = "CXB";
  domRaw.directions = [[dd]];
  check("DAC→CXB is domestic", mapOffer(RawOffer.parse(domRaw))!.offer.domestic === true);
  dd.segments[0].to = "ZZZ";
  check("unknown airport ⇒ international", mapOffer(RawOffer.parse(domRaw))!.offer.domestic === false);

  // ─── Reprice ───────────────────────────────────────────────────────────────
  section("Reprice");
  const rp = mapReprice(RawReprice.parse(load("oneway-reprice").response.item1));
  check("not changed, bookable, refreshed refs present", !rp.priceChanged && rp.bookable && !!rp.priceCodeRef && !!rp.itemCodeRef);
  check("reprice total + legs", rp.supplierTotal === 127737 && rp.legs.length === 1);
  const rpc = mapReprice(RawReprice.parse(load("multicity-reprice").response.item1));
  check("isPriceChanged:true sample", rpc.priceChanged === true && rpc.supplierTotal === 303934 && rpc.perPax.ADT?.count === 1);

  // ─── Book ──────────────────────────────────────────────────────────────────
  section("Book");
  const fb = { priceCodeRef: "P", itemCodeRef: "I" };
  const now = new Date("2025-06-03T12:00:00Z");
  const held = mapBook(RawBook.parse(load("oneway-book").response.item1), fb, now);
  check("held kind with PNR 07YVS4", held.kind === "held" && held.pnr === "07YVS4");
  check("deadline '05/06/2025 17:55:00' → 2025-06-05T11:55:00Z", held.kind === "held" && held.ticketingDeadline?.toISOString() === "2025-06-05T11:55:00.000Z",
    held.kind === "held" ? String(held.ticketingDeadline?.toISOString()) : "");
  check("blank ' ' warnings dropped", held.warnings.length === 0);
  const heldNull = mapBook(RawBook.parse(load("multicity-book").response.item1), fb, now);
  check("null ticketingTimeLimit → deadline null, still held", heldNull.kind === "held" && heldNull.ticketingDeadline === null && heldNull.warnings.length === 0);
  const rtBook = mapBook(RawBook.parse(load("roundtrip-book").response.item1), fb, now);
  check("round-trip deadline 18:24:38 Dhaka → 12:24:38Z", rtBook.kind === "held" && rtBook.ticketingDeadline?.toISOString() === "2025-06-05T12:24:38.000Z");

  const directPayload = {
    ...load("oneway-ticket").response.item1,
    bookingCodeRef: "BCR",
  };
  const direct = mapBook(RawBook.parse(directPayload), fb, now);
  check("ticketInfoes present ⇒ kind ticketed", direct.kind === "ticketed" && direct.tickets.length === 5 && direct.tickets[0].ticketNumbers[0] === "7792410215297");
  const noStatus = mapBook(RawBook.parse({ pnr: "ABC123", bookingCodeRef: "B", ticketCodeRef: "T", ticketInfoes: [] }), fb, now);
  check("bookingStatus absent ⇒ ticketed (+ warning, no tickets)", noStatus.kind === "ticketed" && noStatus.warnings.length > 0);
  let threw = "";
  try { mapBook(RawBook.parse({ bookingStatus: "Created" }), fb, now); } catch (e) { threw = e instanceof SupplierError ? `${e.code}/${e.outcomeUnknown}` : "other"; }
  check("no PNR in success envelope ⇒ unknown (outcome unknown)", threw === "unknown/true", threw);
  const garbage = mapBook(RawBook.parse({ pnr: "X1", bookingCodeRef: "B", bookingStatus: "Created", ticketingTimeLimit: "soon" }), fb, now);
  check("garbage deadline ⇒ null + warning", garbage.kind === "held" && garbage.ticketingDeadline === null && garbage.warnings.length === 1);

  // ─── Ticket / PNR / report ─────────────────────────────────────────────────
  section("NewTicket / PNR / AirTicketingDetails");
  const tk = mapTicket(RawTicket.parse(load("oneway-ticket").response.item1));
  check("5 tickets, CHD/INF types, ticketCodeRef", tk.tickets.length === 5 && tk.tickets[2].paxType === "CHD" && tk.tickets[4].paxType === "INF" && !!tk.ticketCodeRef);
  let tkErr = "";
  try { mapTicket(RawTicket.parse({ pnr: "X", ticketInfoes: [] })); } catch (e) { tkErr = (e as SupplierError).code; }
  check("success with no ticket numbers ⇒ unknown", tkErr === "unknown", tkErr);
  const pnr = mapPnr(RawPnr.parse({ pnr: "09LPG1", lastTicketTime: "05/09/2026 16:06:00", status: "Booked" }), "09LPG1", new Date("2026-05-07T10:55:00Z"));
  check("PNR lastTicketTime MM/dd → 2026-05-09T10:06:00Z", pnr.ticketingDeadline?.toISOString() === "2026-05-09T10:06:00.000Z" && pnr.status === "Booked");
  const report = mapTicketingReport(RawTicketingReport.parse({
    ticketInfo: { status: "Issued", isPaid: true, isCompleted: true, ticketingPrice: 6166, pnr: "09LPFQ" },
    passengerInfo: [{ first: "Test", last: "Passenger", passengerType: "ADT", ticketNumbers: "7792411762343, 7792411762344" }],
  }));
  check("ticketing report (no envelope)", report?.status === "Issued" && report.tickets[0].ticketNumbers.length === 2 && report.ticketingPrice === 6166);
  check("empty report ⇒ null", mapTicketingReport(RawTicketingReport.parse({})) === null);

  // ─── Requests ──────────────────────────────────────────────────────────────
  section("Request mapping");
  const req: FlightSearchRequest = {
    tripType: "one-way", routes: [{ origin: "CGP", destination: "DXB", departureDate: "2025-07-06" }],
    adults: 2, childAges: [6, 3], infants: 1, infantsWithSeat: 1, cabinClass: 1, preferredCarriers: [], prohibitedCarriers: [],
  };
  const body = toSupplierSearchBody(req);
  check("search body: childs=2, infants=1 (INS not distinguished), childrenAges", body.childs === 2 && body.infants === 1 && body.childrenAges.join() === "6,3");
  const pax: BookPassenger[] = [
    { paxType: "ADT", title: "Mr", firstName: "A", lastName: "B", gender: "Male", dateOfBirth: "1990-01-01", nationality: "BD", isLead: true,
      document: { number: "P1234567", expiry: "2032-01-01", issuingCountry: "BD", nationality: "BD" } },
    { paxType: "INS", title: "Miss", firstName: "C", lastName: "D", gender: "Female", dateOfBirth: "2025-01-01", nationality: "BD", isLead: false, document: null },
  ];
  const sp = toSupplierPassengers(pax, { email: "t@example.com", phone: "1700000000", phoneCountryCode: "+880", countryCode: "BD" });
  check("passengerInfoes: contact on every pax, lead flag, INS type", sp.every((p) => p.contactInfo.email === "t@example.com") && sp[0].isLeadPassenger && !sp[1].isLeadPassenger && sp[1].passengerType === "INS");
  check("no document ⇒ empty strings, nationality kept; Miss→Ms", sp[1].documentInfo.documentNumber === "" && sp[1].documentInfo.expireDate === "" && sp[1].documentInfo.nationality === "BD" && sp[1].nameElement.title === "Ms");

  // ─── Time ──────────────────────────────────────────────────────────────────
  section("parseDeadline / durations");
  const n1 = new Date("2025-06-03T12:00:00Z");
  check("dmy preferred: 05/06/2025 17:55:00 → Jun 5 11:55Z", parseDeadline("05/06/2025 17:55:00", "dmy", n1)?.toISOString() === "2025-06-05T11:55:00.000Z");
  check("mdy preferred but implausible → falls back to dmy", parseDeadline("05/06/2025 17:55:00", "mdy", n1)?.toISOString() === "2025-06-05T11:55:00.000Z");
  check("mdy: 06/05/2025 17:55:00 → Jun 5", parseDeadline("06/05/2025 17:55:00", "mdy", n1)?.toISOString() === "2025-06-05T11:55:00.000Z");
  check("unambiguous 25/06/2025 under mdy → dmy fallback", parseDeadline("25/06/2025 10:00:00", "mdy", n1)?.toISOString() === "2025-06-25T04:00:00.000Z");
  check("past (> 1h ago) rejected", parseDeadline("01/06/2025 10:00:00", "dmy", n1) === null);
  check("> 30 days out rejected", parseDeadline("05/09/2025 10:00:00", "dmy", n1) === null);
  check("garbage / empty / null", parseDeadline("soon", "dmy", n1) === null && parseDeadline("", "dmy", n1) === null && parseDeadline(null, "mdy", n1) === null);
  check("impossible date 31/02 rejected", parseDeadline("31/02/2025 10:00:00", "dmy", n1) === null);
  check("durations '1h 05m'=65 '55m'=55 '04h 05m'=245", parseDurationMinutes("1h 05m") === 65 && parseDurationMinutes("55m") === 55 && parseDurationMinutes("04h 05m") === 245 && parseDurationMinutes("x") === null);

  // ─── Validation ────────────────────────────────────────────────────────────
  section("validateSearchRequest / parseSearchParams");
  const today = todayInSupplierTz();
  const d = (n: number) => addDaysISO(today, n);
  const good = { ...req, routes: [{ origin: "dac", destination: "cxb", departureDate: d(10) }], adults: 2, childAges: [6, 3], infants: 1, infantsWithSeat: 0 };
  const vg = validateSearchRequest(good);
  check("valid request passes, codes upper-cased", vg.ok && vg.value.routes[0].origin === "DAC");
  const errs = (x: unknown) => { const r = validateSearchRequest(x); return r.ok ? [] : r.errors; };
  check("same origin/destination rejected", errs({ ...good, routes: [{ origin: "DAC", destination: "DAC", departureDate: d(5) }] }).some((e) => /different/.test(e)));
  check("past date rejected", errs({ ...good, routes: [{ origin: "DAC", destination: "CXB", departureDate: d(-1) }] }).some((e) => /past/.test(e)));
  check("today accepted", validateSearchRequest({ ...good, routes: [{ origin: "DAC", destination: "CXB", departureDate: today }] }).ok);
  check("> 360 days rejected", errs({ ...good, routes: [{ origin: "DAC", destination: "CXB", departureDate: d(361) }] }).some((e) => /360/.test(e)));
  check("bad IATA rejected", errs({ ...good, routes: [{ origin: "DHAKA", destination: "CXB", departureDate: d(5) }] }).length > 0);
  check("round trip, return before outbound rejected", errs({ ...good, tripType: "round-trip", routes: [{ origin: "DAC", destination: "CXB", departureDate: d(9) }, { origin: "CXB", destination: "DAC", departureDate: d(8) }] }).some((e) => /Return/.test(e)));
  check("route count vs tripType", errs({ ...good, tripType: "round-trip" }).length > 0);
  check("infants > adults rejected", errs({ ...good, adults: 1, childAges: [], infants: 2 }).some((e) => /infants than adults/.test(e)));
  check("infantsWithSeat > infants rejected", errs({ ...good, infants: 1, infantsWithSeat: 2 }).some((e) => /own seat/.test(e)));
  check("child age 12 / 1 rejected", errs({ ...good, childAges: [12] }).length > 0 && errs({ ...good, childAges: [1] }).length > 0);
  check("> 9 passengers rejected", errs({ ...good, adults: 5, childAges: [5, 6, 7, 8, 9], infants: 0 }).some((e) => /9 passengers/.test(e)));
  check("cabin 6 rejected", errs({ ...good, cabinClass: 6 }).length > 0);
  check("multi-city 6 legs rejected", errs({ ...good, tripType: "multi-city", routes: Array.from({ length: 6 }, (_, i) => ({ origin: "DAC", destination: "CXB", departureDate: d(i + 1) })) }).length > 0);
  check("non-object input → errors, no throw", errs(null).length > 0 && errs("x").length > 0);

  const okOne = parseSearchParams({ from: "DAC", to: "CXB", departure: d(7), returnDate: "", adults: "2", children: "2", infants: "1", cabinClass: "Business", tripType: "one-way", childAges: "6,3", infantsWithSeat: "0" });
  check("one-way URL parsed (Business=3, childAges)", okOne.ok && okOne.value.cabinClass === 3 && okOne.value.childAges.join() === "6,3" && okOne.value.infants === 1);
  const okRt = parseSearchParams({ from: "DAC", to: "CXB", departure: d(7), returnDate: d(14), adults: "1", tripType: "round-trip", cabinClass: "Economy" });
  check("round-trip URL → 2 routes, return reversed", okRt.ok && okRt.value.routes.length === 2 && okRt.value.routes[1].origin === "CXB" && okRt.value.routes[1].destination === "DAC");
  const noRet = parseSearchParams({ from: "DAC", to: "CXB", departure: d(7), adults: "1", tripType: "round-trip" });
  check("round-trip without return date → error", !noRet.ok && noRet.errors.some((e) => /return date/i.test(e)));
  const okMc = parseSearchParams({ tripType: "multi-city", from1: "DAC", to1: "DXB", departure1: d(5), from2: "DXB", to2: "SIN", departure2: d(9), from3: "SIN", to3: "DAC", departure3: d(12), adults: "1", children: "0", infants: "0", cabinClass: "Economy" });
  check("multi-city URL → 3 legs", okMc.ok && okMc.value.routes.length === 3 && okMc.value.routes[2].destination === "DAC");
  const noAges = parseSearchParams({ from: "DAC", to: "CXB", departure: d(7), adults: "1", children: "2", tripType: "one-way" });
  check("children without ages → readable error", !noAges.ok && noAges.errors.some((e) => /age/i.test(e)), noAges.ok ? "" : noAges.errors.join(" | "));
  const city = parseSearchParams({ from: "Dhaka", to: "Cox's Bazar", departure: d(7), adults: "1" });
  check("city names instead of codes → readable error", !city.ok && city.errors.some((e) => /airport/i.test(e)), city.ok ? "" : city.errors.join(" | "));
  const junk = parseSearchParams({ adults: "abc", cabinClass: "Steerage", tripType: "sideways" });
  check("junk params → several errors, no throw", !junk.ok && junk.errors.length >= 3, junk.ok ? "" : String(junk.errors.length));
  const h1 = hashRequest({ ...good, routes: [{ origin: "dac", destination: "cxb", departureDate: d(10) }], childAges: [6, 3] } as FlightSearchRequest);
  const h2 = hashRequest({ ...good, routes: [{ origin: "DAC", destination: "CXB", departureDate: d(10) }], childAges: [3, 6] } as FlightSearchRequest);
  check("hash stable across case and child-age order", h1 === h2 && normaliseRequest(good as FlightSearchRequest).childAges.join() === "3,6");

  // ─── Redaction ─────────────────────────────────────────────────────────────
  section("redact");
  const red = redact({
    email: "a@b.c", password: "pw", data: { token: "T", refreshToken: "R", tokenExpieryTime: "x" },
    passengerInfoes: [{ nameElement: { firstName: "A" }, documentInfo: { documentNumber: "P1234567", passportCopy: "BASE64", postCode: "1212", frequentFlyerNumber: "FF1", nationality: "BD" },
      dateOfBirth: "1990-01-01", contactInfo: { Phone: "1700", EMAIL: "x@y.z", phoneCountryCode: "+880" } }],
    priceCodeRef: "keep", empty: "", note: null,
  }) as any;
  const pi = red.passengerInfoes[0];
  check("password/email/token/refreshToken redacted", red.password === "[redacted]" && red.email === "[redacted]" && red.data.token === "[redacted]" && red.data.refreshToken === "[redacted]");
  check("documentNumber keeps last 2 chars", pi.documentInfo.documentNumber === "[redacted]67");
  check("passportCopy/postCode/FF/DOB redacted", pi.documentInfo.passportCopy === "[redacted]" && pi.documentInfo.postCode === "[redacted]" && pi.documentInfo.frequentFlyerNumber === "[redacted]" && pi.dateOfBirth === "[redacted]");
  check("keys matched case-insensitively", pi.contactInfo.Phone === "[redacted]" && pi.contactInfo.EMAIL === "[redacted]");
  check("non-sensitive kept (country, phoneCountryCode, refs, tokenExpieryTime)", pi.documentInfo.nationality === "BD" && pi.contactInfo.phoneCountryCode === "+880" && red.priceCodeRef === "keep" && red.data.tokenExpieryTime === "x");
  check("empty/null values left as-is; input not mutated", red.empty === "" && red.note === null);

  // ─── Error classification ──────────────────────────────────────────────────
  section("classifyMessage");
  check("session expired", classifyMessage("Search session expired") === "session_expired");
  check("sold out / unavailable", classifyMessage("Seats are no longer available") === "sold_out" && classifyMessage("Fare sold out") === "sold_out");
  check("time limit", classifyMessage("Ticketing time limit elapsed") === "deadline_passed");
  check("price changed", classifyMessage("Price has changed") === "price_changed");
  check("unrecognised → null", classifyMessage("Something odd") === null);

  // ─── Fixture supplier ──────────────────────────────────────────────────────
  section("FixtureSupplier");
  const fx = new FixtureSupplier();
  const sreq: FlightSearchRequest = { tripType: "round-trip", routes: [{ origin: "DAC", destination: "CXB", departureDate: d(20) }, { origin: "CXB", destination: "DAC", departureDate: d(25) }],
    adults: 2, childAges: [6, 3], infants: 1, infantsWithSeat: 0, cabinClass: 3, preferredCarriers: [], prohibitedCarriers: [] };
  const s1 = await fx.search(sreq);
  const s2 = await fx.search(sreq);
  const f0 = s1.offers[0];
  check("search rewrites route, dates, cabin", f0.offer.legs[0].from === "DAC" && f0.offer.legs[0].to === "CXB" && f0.offer.legs[0].departure.startsWith(d(20)) && f0.offer.legs[1].departure.startsWith(d(25)) && f0.offer.legs[0].segments[0].cabin === "Business");
  check("DAC↔CXB fixture offer is domestic, no DAC→DAC hops", f0.offer.domestic && f0.offer.legs.every((l) => l.segments.every((s) => s.from !== s.to)));
  check("deterministic refs", f0.ref.uniqueTransID === s2.offers[0].ref.uniqueTransID && f0.ref.itemCodeRef === s2.offers[0].ref.itemCodeRef);
  check("pax mix reflected in counts and total", f0.offer.fare.perPax.ADT?.count === 2 && f0.offer.fare.perPax.CNN?.count === 1 && f0.offer.fare.perPax.CHD?.count === 1 &&
    Object.values(f0.offer.fare.perPax).reduce((n, f) => n + f!.count * f!.total, 0) === f0.offer.fare.supplierTotal);
  const one = await fx.search({ ...sreq, tripType: "one-way", routes: [sreq.routes[0]] });
  const multi = await fx.search({ ...sreq, tripType: "multi-city", routes: [...sreq.routes, { origin: "DAC", destination: "CGP", departureDate: d(30) }] });
  check("one-way → 1 leg; multi-city with 3 routes → 3 legs", one.offers[0].offer.legs.length === 1 && multi.offers[0].offer.legs.length === 3);
  const rr = await fx.reprice(f0.ref);
  check("reprice unchanged, bookable", !rr.priceChanged && rr.bookable && rr.supplierTotal === f0.offer.fare.supplierTotal);
  const rc = await fx.reprice({ ...f0.ref, itemCodeRef: f0.ref.itemCodeRef + "#PRICECHANGE" });
  check("#PRICECHANGE → priceChanged, total +5%", rc.priceChanged && rc.supplierTotal > rr.supplierTotal && !rc.itemCodeRef.includes("#PRICECHANGE"));
  const rdir = await fx.reprice({ ...f0.ref, itemCodeRef: f0.ref.itemCodeRef + "#DIRECT" });
  check("#DIRECT → reprice bookable:false", rdir.bookable === false && rdir.itemCodeRef.endsWith("#DIRECT"));
  const passengers: BookPassenger[] = [pax[0], { ...pax[0], isLead: false, firstName: "E" }];
  const contact = { email: "t@example.com", phone: "1700000000", phoneCountryCode: "+880", countryCode: "BD" };
  const bk = await fx.book({ ref: { uniqueTransID: f0.ref.uniqueTransID, itemCodeRef: rr.itemCodeRef, priceCodeRef: rr.priceCodeRef }, passengers, contact });
  check("book → held, deadline ≈ now+48h", bk.kind === "held" && Math.abs((bk.ticketingDeadline?.getTime() ?? 0) - (Date.now() + 48 * 3_600_000)) < 5000);
  const hold = bk.kind === "held" ? { uniqueTransID: f0.ref.uniqueTransID, itemCodeRef: bk.itemCodeRef, priceCodeRef: bk.priceCodeRef, bookingCodeRef: bk.bookingCodeRef, pnr: bk.pnr } : null!;
  check("ticketingReport null before ticketing", (await fx.ticketingReport(hold.uniqueTransID)) === null);
  check("pnr → Booked", (await fx.pnr(hold)).status === "Booked");
  const tkt = await fx.issueTicket(hold);
  check("issueTicket → 2 tickets", tkt.tickets.length === 2 && tkt.tickets[0].ticketNumbers[0].length > 8);
  const rep = await fx.ticketingReport(hold.uniqueTransID);
  check("ticketingReport → Issued after ticketing", rep?.status === "Issued" && rep.tickets.length === 2 && (await fx.pnr(hold)).status === "Ticketed");
  check("cancel after ticketing → cancelled:false", (await fx.cancel(hold)).cancelled === false);
  const code = async (suffix: string, fn: () => Promise<unknown>) => { try { await fn(); return "ok"; } catch (e) { return e instanceof SupplierError ? e.code : "other"; } };
  const bref = (suffix: string) => ({ ref: { uniqueTransID: f0.ref.uniqueTransID, itemCodeRef: rr.itemCodeRef + suffix, priceCodeRef: rr.priceCodeRef }, passengers, contact });
  check("#SOLDOUT → sold_out", (await code("", () => fx.book(bref("#SOLDOUT")))) === "sold_out");
  check("#TIMEOUT → timeout", (await code("", () => fx.book(bref("#TIMEOUT")))) === "timeout");
  const direct2 = await fx.book(bref("#DIRECT"));
  check("#DIRECT → kind ticketed with tickets", direct2.kind === "ticketed" && direct2.tickets.length === 2);
  const bk2 = await fx.book(bref("")) as Extract<typeof bk, { kind: "held" }>;
  const h2r = (suffix: string) => ({ uniqueTransID: f0.ref.uniqueTransID, itemCodeRef: bk2.itemCodeRef + suffix, priceCodeRef: bk2.priceCodeRef, bookingCodeRef: bk2.bookingCodeRef, pnr: bk2.pnr });
  check("#TICKETFAIL → upstream", (await code("", () => fx.issueTicket(h2r("#TICKETFAIL")))) === "upstream");
  check("cancel a held PNR → cancelled:true", (await fx.cancel(h2r(""))).cancelled === true);

  // Live UAT sends `warnings: [null]` on a clean Book — it must still parse.
  check("Book response with warnings:[null] parses", RawBook.safeParse({ pnr: "ABC123", bookingStatus: "Created", warnings: [null] }).success);

  // The supplier's "one Book per search" refusal arrives flat (no item1/item2).
  const flat = flatRefusal({ apiRef: 0, isSuccess: false, message: "M: You already have tried to Book with this TLL123 ID, Please Search again" });
  check("flat isSuccess:false body is a refusal, not an unknown outcome", !!flat && flat.startsWith("You already"), flat ?? "null");
  check("…classified as session_expired (search again)", classifyMessage(flat ?? "") === "session_expired");
  check("a body without isSuccess:false is not a refusal", flatRefusal({ message: "hi" }) === null && flatRefusal(null) === null);

  console.log(failures ? `\n${failures} FAILED` : "\nAll flight mapping checks passed");
  process.exit(failures ? 1 : 0);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
