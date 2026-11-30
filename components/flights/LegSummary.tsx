import { Plane, Luggage } from "lucide-react";
import type { FlightLeg } from "@/lib/flights/types";
import AirlineBadge from "./AirlineBadge";
import {
  dayOffset, fmtDay, fmtDuration, hhmm, layoverText, legAirlineName, legBaggage,
  legCarrierCodes, legFlightNumbers, stopsLabel,
} from "./format";

/** One row per leg: carrier, local times, duration, stops and baggage. No hooks — usable anywhere. */
export default function LegSummary({
  leg, label, compact = false, stacked = false,
}: {
  leg: FlightLeg;
  /** "Outbound", "Return", "Flight 2" … */
  label?: string;
  compact?: boolean;
  /** Narrow containers (sidebars): never switch to the side-by-side layout. */
  stacked?: boolean;
}) {
  const plus = dayOffset(leg.departure, leg.arrival);
  const codes = legCarrierCodes(leg);
  return (
    <div className="min-w-0">
      {label && (
        <p className="text-[11px] font-bold uppercase tracking-wider text-slate-400 mb-2">
          {label} · {fmtDay(leg.departure)}
        </p>
      )}
      <div className={`flex flex-col gap-3 ${stacked ? "" : "sm:flex-row sm:items-center sm:gap-4"}`}>
        <div className={`flex items-center gap-3 shrink-0 ${stacked ? "" : "sm:w-44"}`}>
          <AirlineBadge code={codes[0]} />
          <div className="min-w-0">
            <p className="font-semibold text-slate-800 text-sm leading-tight truncate">{legAirlineName(leg)}</p>
            <p className="text-slate-400 text-xs mt-0.5 truncate">{legFlightNumbers(leg)}</p>
          </div>
        </div>

        <div className="flex-1 flex items-center gap-3 min-w-0">
          <div className="text-center shrink-0">
            <p className="text-xl font-bold text-slate-900 tabular-nums">{hhmm(leg.departure)}</p>
            <p className="text-sm font-semibold text-slate-700">{leg.from}</p>
          </div>

          <div className="flex-1 flex flex-col items-center gap-1 min-w-0">
            <p className="text-xs text-slate-400 font-medium">{fmtDuration(leg.durationMinutes)}</p>
            <div className="w-full flex items-center gap-1.5" aria-hidden="true">
              <div className="w-2 h-2 rounded-full border-2 border-brand-400 shrink-0" />
              <div className="flex-1 h-px bg-slate-300 relative">
                {leg.stops > 0 && (
                  <div className="absolute left-1/2 -translate-x-1/2 -translate-y-1/2 w-2 h-2 rounded-full bg-amber-400 border border-white" />
                )}
              </div>
              <Plane size={14} className="text-brand-500 shrink-0" />
              <div className="flex-1 h-px bg-slate-300" />
              <div className="w-2 h-2 rounded-full border-2 border-slate-400 shrink-0" />
            </div>
            <p className={`text-xs font-medium text-center ${leg.stops === 0 ? "text-emerald-600" : "text-amber-600"}`}>
              {stopsLabel(leg)}
              {leg.stops > 0 && leg.layovers.length > 0 && (
                <span className="block text-[11px] font-normal text-slate-400">via {layoverText(leg)}</span>
              )}
            </p>
          </div>

          <div className="text-center shrink-0">
            <p className="text-xl font-bold text-slate-900 tabular-nums">
              {hhmm(leg.arrival)}
              {plus > 0 && (
                <sup className="ml-0.5 text-[10px] font-bold text-rose-500" title={`Arrives ${plus} day${plus > 1 ? "s" : ""} later`}>
                  +{plus}
                </sup>
              )}
            </p>
            <p className="text-sm font-semibold text-slate-700">{leg.to}</p>
          </div>
        </div>
      </div>
      {!compact && (
        <p className={`mt-2 flex items-center gap-1.5 text-xs text-slate-500 ${stacked ? "" : "sm:pl-48"}`}>
          <Luggage size={13} className="text-slate-400 shrink-0" aria-hidden="true" />
          Checked baggage: {legBaggage(leg)}
        </p>
      )}
    </div>
  );
}

export function legLabel(tripType: string, index: number, count: number): string | undefined {
  if (count === 1) return undefined;
  if (tripType === "round-trip") return index === 0 ? "Outbound" : "Return";
  return `Flight ${index + 1}`;
}
