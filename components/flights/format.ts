/**
 * Pure display helpers for flights. Safe in server and client components.
 *
 * Segment times are AIRPORT-LOCAL wall-clock strings ("YYYY-MM-DDTHH:mm:ss",
 * no zone), so they are sliced, never turned into Dates in the viewer's zone.
 */
import type { BaggageAllowance, FlightLeg, FlightOffer, FlightSegment, PaxType } from "@/lib/flights/types";

/** An offer as the browser may see it: our total only, never the supplier's net. */
export type PublicOffer = Omit<FlightOffer, "fare"> & { fare: { currency: "BDT"; total: number } };

export function toPublicOffer(o: FlightOffer): PublicOffer {
  return { ...o, fare: { currency: "BDT", total: o.fare.total } };
}

export const hhmm = (local: string) => local.slice(11, 16);

const dayMs = (local: string) => {
  const [y, m, d] = local.slice(0, 10).split("-").map(Number);
  return Date.UTC(y, m - 1, d);
};

/** Calendar days between two local stamps (arrival day − departure day). */
export function dayOffset(depLocal: string, arrLocal: string): number {
  return Math.round((dayMs(arrLocal) - dayMs(depLocal)) / 86_400_000);
}

export function fmtDuration(minutes: number): string {
  const h = Math.floor(minutes / 60);
  const m = minutes % 60;
  if (h === 0) return `${m}m`;
  return `${h}h ${String(m).padStart(2, "0")}m`;
}

export function fmtDay(local: string): string {
  return new Date(dayMs(local)).toLocaleDateString("en-GB", {
    weekday: "short", day: "2-digit", month: "short", timeZone: "UTC",
  });
}

export function fmtDayLong(local: string): string {
  return new Date(dayMs(local)).toLocaleDateString("en-GB", {
    weekday: "short", day: "2-digit", month: "short", year: "numeric", timeZone: "UTC",
  });
}

export function stopsLabel(leg: FlightLeg): string {
  if (leg.stops === 0) return "Direct";
  return `${leg.stops} stop${leg.stops > 1 ? "s" : ""}`;
}

export function layoverText(leg: FlightLeg): string {
  return leg.layovers.map((l) => `${l.airport} ${fmtDuration(l.minutes)}`).join(" · ");
}

function baggageFor(list: BaggageAllowance[], pax: PaxType): BaggageAllowance | undefined {
  return list.find((b) => b.paxType === pax) ?? list.find((b) => b.paxType === "ADT") ?? list[0];
}

export function baggageText(seg: FlightSegment | undefined, pax: PaxType = "ADT"): string {
  const b = seg ? baggageFor(seg.baggage, pax) : undefined;
  if (!b) return "Baggage not specified";
  if (b.amount <= 0) return "No checked baggage";
  return `${b.amount} ${b.units === "pc" ? (b.amount > 1 ? "pieces" : "piece") : b.units}`;
}

/** Baggage line for a whole leg: shows the smallest allowance when segments differ. */
export function legBaggage(leg: FlightLeg, pax: PaxType = "ADT"): string {
  const texts = [...new Set(leg.segments.map((s) => baggageText(s, pax)))];
  return texts.length === 1 ? texts[0] : texts.join(" / ");
}

export function legFlightNumbers(leg: FlightLeg): string {
  return [...new Set(leg.segments.map((s) => s.flightNumber))].join(" · ");
}

export function legCarrierCodes(leg: FlightLeg): string[] {
  return [...new Set(leg.segments.map((s) => s.airlineCode))];
}

export function legAirlineName(leg: FlightLeg): string {
  const names = [...new Set(leg.segments.map((s) => s.airline))];
  return names.length > 1 ? `${names[0]} + ${names.length - 1} more` : names[0] ?? "";
}

export function totalDuration(o: Pick<FlightOffer, "legs">): number {
  return o.legs.reduce((a, l) => a + l.durationMinutes, 0);
}

export function maxStops(o: Pick<FlightOffer, "legs">): number {
  return Math.max(...o.legs.map((l) => l.stops));
}

export function paxLabel(r: { adults: number; childAges: number[]; infants: number }): string {
  const parts = [`${r.adults} adult${r.adults > 1 ? "s" : ""}`];
  if (r.childAges.length) parts.push(`${r.childAges.length} child${r.childAges.length > 1 ? "ren" : ""}`);
  if (r.infants) parts.push(`${r.infants} infant${r.infants > 1 ? "s" : ""}`);
  return parts.join(", ");
}
