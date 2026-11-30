"use client";

import { useState } from "react";
import { ChevronDown, ChevronUp, CheckCircle, XCircle, Zap } from "lucide-react";
import { formatCurrency } from "@/lib/utils/formatters";
import LegSummary, { legLabel } from "./LegSummary";
import SegmentDetails from "./SegmentDetails";
import SelectOfferForm from "./SelectOfferForm";
import type { PublicOffer } from "./format";
import type { TripType } from "@/lib/flights/types";

export default function FlightCard({
  offer, tripType, travellers, searchHref,
}: {
  offer: PublicOffer;
  tripType: TripType;
  /** "2 adults, 1 child" */
  travellers: string;
  searchHref: string;
}) {
  const [expanded, setExpanded] = useState(false);
  const seats = Math.min(
    ...offer.legs.flatMap((l) => l.segments.map((s) => s.seatsLeft ?? Infinity)),
  );

  return (
    <article className="bg-white rounded-2xl border border-slate-200 hover:border-brand-300 hover:shadow-lg transition-all duration-300 overflow-hidden">
      <div className="p-4 sm:p-5">
        <div className="flex flex-col lg:flex-row lg:items-center gap-4 lg:gap-6">
          <div className="flex-1 min-w-0 space-y-4 divide-y divide-slate-100 [&>*:not(:first-child)]:pt-4">
            {offer.legs.map((leg, i) => (
              <LegSummary key={i} leg={leg} label={legLabel(tripType, i, offer.legs.length)} />
            ))}
          </div>

          <div className="flex flex-row lg:flex-col items-end lg:items-stretch justify-between gap-3 lg:w-44 shrink-0 lg:pl-5 lg:border-l border-slate-100 pt-3 lg:pt-0 border-t lg:border-t-0">
            <div className="flex flex-col gap-1.5 text-xs">
              <span className={`inline-flex items-center gap-1.5 font-medium ${offer.refundable ? "text-emerald-600" : "text-slate-500"}`}>
                {offer.refundable ? <CheckCircle size={13} aria-hidden="true" /> : <XCircle size={13} aria-hidden="true" />}
                {offer.refundable ? "Refundable" : "Non-refundable"}
              </span>
              {Number.isFinite(seats) && seats <= 5 && (
                <span className="inline-flex items-center gap-1 text-red-500 font-medium">
                  <Zap size={11} aria-hidden="true" /> {seats} seat{seats > 1 ? "s" : ""} left
                </span>
              )}
            </div>

            <div className="text-right lg:text-left lg:w-full">
              <p className="text-2xl font-bold text-slate-900 tabular-nums">{formatCurrency(offer.fare.total)}</p>
              <p className="text-xs text-slate-500">total · {travellers}</p>
              <p className="text-[11px] text-slate-400">incl. taxes &amp; fees</p>
              <div className="mt-2">
                <SelectOfferForm offerId={offer.id} searchHref={searchHref} />
              </div>
            </div>
          </div>
        </div>
      </div>

      <button
        type="button"
        onClick={() => setExpanded(!expanded)}
        aria-expanded={expanded}
        className="w-full flex items-center justify-center gap-1.5 py-2.5 text-xs text-brand-600 hover:bg-brand-50 border-t border-slate-100 transition-colors font-medium"
      >
        {expanded ? <ChevronUp size={14} /> : <ChevronDown size={14} />}
        {expanded ? "Hide flight details" : "View flight details"}
      </button>

      {expanded && <SegmentDetails offer={offer} tripType={tripType} />}
    </article>
  );
}
