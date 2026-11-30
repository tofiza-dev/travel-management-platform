import { Luggage } from "lucide-react";
import type { SafeFlightBooking } from "@/lib/flights/booking-flow";
import { formatCurrency } from "@/lib/utils/formatters";
import LegSummary, { legLabel } from "./LegSummary";
import SegmentDetails from "./SegmentDetails";
import { baggageText } from "./format";
import { paxSlots } from "./pax";

/** The issued ticket. Only ever rendered for status "ticketed". Print-friendly. */
export default function ETicket({ booking }: { booking: SafeFlightBooking }) {
  const { offer, searchRequest: req } = booking;
  const slots = paxSlots(req);
  const airlinePnrs = booking.airlinePNRs.filter((p) => p && p !== booking.pnr);

  return (
    <div className="bg-white rounded-2xl border border-slate-200 overflow-hidden print:border-slate-400 print:rounded-none">
      <div className="bg-brand-700 text-white px-6 py-4 flex flex-wrap items-center justify-between gap-3 print:bg-white print:text-black print:border-b print:border-slate-400">
        <div>
          <p className="text-brand-200 print:text-slate-500 text-xs uppercase tracking-wider">Booking reference</p>
          <p className="text-2xl font-bold tracking-wide">{booking.ref}</p>
        </div>
        {booking.pnr && (
          <div>
            <p className="text-brand-200 print:text-slate-500 text-xs uppercase tracking-wider">Airline booking code (PNR)</p>
            <p className="text-2xl font-bold tracking-widest">{booking.pnr}</p>
            {airlinePnrs.length > 0 && (
              <p className="text-xs text-brand-200 print:text-slate-500">Airline PNR: {airlinePnrs.join(", ")}</p>
            )}
          </div>
        )}
        <p className="text-right">
          <span className="block text-brand-200 print:text-slate-500 text-xs">Total paid</span>
          <span className="text-xl font-bold tabular-nums">{formatCurrency(booking.total, booking.currency)}</span>
        </p>
      </div>

      <div className="p-6 space-y-6">
        <section aria-labelledby="et-itin">
          <h2 id="et-itin" className="font-bold text-slate-900 mb-4">Itinerary</h2>
          <div className="space-y-5 divide-y divide-slate-100 [&>*:not(:first-child)]:pt-5">
            {offer.legs.map((leg, i) => (
              <LegSummary key={i} leg={leg} label={legLabel(req.tripType, i, offer.legs.length) ?? "Flight"} />
            ))}
          </div>
        </section>

        <section aria-labelledby="et-pax">
          <h2 id="et-pax" className="font-bold text-slate-900 mb-3">Passengers &amp; tickets</h2>
          <div className="overflow-x-auto border border-slate-200 rounded-xl">
            <table className="w-full text-sm">
              <thead className="bg-slate-50 text-left text-xs text-slate-500 uppercase tracking-wider">
                <tr>
                  <th className="px-4 py-2.5 font-semibold">Passenger</th>
                  <th className="px-4 py-2.5 font-semibold">Type</th>
                  <th className="px-4 py-2.5 font-semibold">Ticket number(s)</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {booking.passengers.map((p, i) => {
                  const t = matchTicket(booking, i);
                  return (
                    <tr key={i}>
                      <td className="px-4 py-3 font-medium text-slate-800">{p.title} {p.firstName} {p.lastName}</td>
                      <td className="px-4 py-3 text-slate-600">{slots[i]?.label ?? p.paxType}</td>
                      <td className="px-4 py-3 font-mono text-slate-800 tabular-nums">
                        {t?.ticketNumbers.length ? t.ticketNumbers.join(", ") : <span className="font-sans text-slate-400">Pending</span>}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </section>

        <section aria-labelledby="et-bag">
          <h2 id="et-bag" className="font-bold text-slate-900 mb-2 flex items-center gap-2">
            <Luggage size={16} className="text-brand-500" aria-hidden="true" /> Baggage
          </h2>
          <ul className="text-sm text-slate-600 space-y-1">
            {offer.legs.map((leg, i) => (
              <li key={i}>
                {leg.from} → {leg.to}: {[...new Set(leg.segments.map((s) => baggageText(s)))].join(" / ")} checked
              </li>
            ))}
          </ul>
        </section>

        <details className="group border border-slate-200 rounded-xl" open>
          <summary className="cursor-pointer select-none px-4 py-3 text-sm font-semibold text-slate-800 print:hidden">
            Flight details
          </summary>
          <SegmentDetails offer={offer} tripType={req.tripType} />
        </details>

        {booking.contact && (
          <p className="text-xs text-slate-500">
            A copy of this e-ticket is sent to <span className="font-medium text-slate-700">{booking.contact.email}</span>. Carry a valid{" "}
            {offer.domestic ? "photo ID" : "passport"} to the airport. Check-in times vary by airline — confirm yours before you travel.
          </p>
        )}
      </div>
    </div>
  );
}

/** Tickets carry names, not indexes: match by name, falling back to order. */
function matchTicket(booking: SafeFlightBooking, i: number) {
  const p = booking.passengers[i];
  const norm = (s: string) => s.replace(/[^a-z]/gi, "").toLowerCase();
  return (
    booking.tickets.find((t) => norm(t.firstName) === norm(p.firstName) && norm(t.lastName) === norm(p.lastName) && t.paxType === p.paxType) ??
    booking.tickets.find((t) => norm(t.firstName) === norm(p.firstName) && norm(t.lastName) === norm(p.lastName)) ??
    booking.tickets[i]
  );
}
