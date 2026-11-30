import { Clock } from "lucide-react";
import type { TripType } from "@/lib/flights/types";
import { legLabel } from "./LegSummary";
import { baggageText, fmtDay, fmtDuration, hhmm, type PublicOffer } from "./format";
import { minutesBetweenLocal } from "@/lib/flights/time";

/** Segment-by-segment itinerary with layovers, aircraft and baggage. No hooks. */
export default function SegmentDetails({ offer, tripType }: { offer: PublicOffer; tripType: TripType }) {
  return (
    <div className="border-t border-slate-100 p-4 sm:p-5 bg-slate-50 space-y-5 text-sm">
      {offer.legs.map((leg, li) => (
        <div key={li}>
          {offer.legs.length > 1 && (
            <p className="text-[11px] font-bold uppercase tracking-wider text-slate-400 mb-2">
              {legLabel(tripType, li, offer.legs.length)} · {leg.from} → {leg.to}
            </p>
          )}
          <ol className="space-y-3">
            {leg.segments.map((s, si) => {
              const next = leg.segments[si + 1];
              const layover = next ? minutesBetweenLocal(s.arrival, next.departure) : 0;
              return (
                <li key={si}>
                  <div className="bg-white rounded-xl border border-slate-200 p-3 sm:p-4">
                    <div className="flex flex-wrap items-baseline justify-between gap-2">
                      <p className="font-semibold text-slate-800">
                        {s.airline} <span className="font-normal text-slate-500">{s.flightNumber}</span>
                      </p>
                      <p className="text-xs text-slate-500">
                        {s.cabin} ({s.bookingClass}){s.aircraft ? ` · ${s.aircraft}` : ""}
                      </p>
                    </div>
                    <div className="mt-2 grid grid-cols-2 gap-3">
                      <div>
                        <p className="text-lg font-bold tabular-nums text-slate-900">{hhmm(s.departure)}</p>
                        <p className="text-xs text-slate-500">{fmtDay(s.departure)}</p>
                        <p className="text-sm font-medium text-slate-700">{s.from} · {s.fromAirport}</p>
                        {s.fromTerminal && <p className="text-xs text-slate-400">Terminal {s.fromTerminal}</p>}
                      </div>
                      <div>
                        <p className="text-lg font-bold tabular-nums text-slate-900">{hhmm(s.arrival)}</p>
                        <p className="text-xs text-slate-500">{fmtDay(s.arrival)}</p>
                        <p className="text-sm font-medium text-slate-700">{s.to} · {s.toAirport}</p>
                        {s.toTerminal && <p className="text-xs text-slate-400">Terminal {s.toTerminal}</p>}
                      </div>
                    </div>
                    <p className="mt-2 text-xs text-slate-500">
                      {fmtDuration(s.durationMinutes)} · Checked: {baggageText(s)}
                      {s.handBaggage ? ` · Cabin: ${s.handBaggage}` : ""}
                    </p>
                  </div>
                  {next && layover > 0 && (
                    <p className="flex items-center gap-1.5 text-xs text-amber-700 mt-2 pl-1">
                      <Clock size={12} aria-hidden="true" />
                      {fmtDuration(layover)} layover in {s.toAirport} ({s.to})
                    </p>
                  )}
                </li>
              );
            })}
          </ol>
        </div>
      ))}
    </div>
  );
}
