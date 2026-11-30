"use client";

import { useMemo, useState } from "react";
import { Plane, SortAsc } from "lucide-react";
import type { FlightSearchRequest, SearchFilters } from "@/lib/flights/types";
import FlightCard from "./FlightCard";
import FlightFilters, {
  TIME_WINDOWS, activeFilterCount, initialFilters, type FilterState,
} from "./FlightFilters";
import { maxStops, paxLabel, totalDuration, type PublicOffer } from "./format";

type Sort = "price" | "duration" | "departure";
const SORTS: { value: Sort; label: string }[] = [
  { value: "price", label: "Cheapest" },
  { value: "duration", label: "Shortest" },
  { value: "departure", label: "Earliest departure" },
];

const depHour = (o: PublicOffer) => Number(o.legs[0].departure.slice(11, 13));

/**
 * Sorting and filtering happen here, over the offers already on the page —
 * no further requests (and no supplier calls) when a filter changes.
 */
export default function FlightResultsList({
  offers, filters, request, searchHref,
}: {
  offers: PublicOffer[];
  filters: SearchFilters;
  request: FlightSearchRequest;
  searchHref: string;
}) {
  const [sort, setSort] = useState<Sort>("price");
  const [value, setValue] = useState<FilterState>(() => initialFilters(filters));

  const visible = useMemo(() => {
    const list = offers.filter((o) => {
      if (value.airlines.length && !value.airlines.includes(o.platingCarrier)) return false;
      if (value.stops.length && !value.stops.includes(Math.min(maxStops(o), 2))) return false;
      if (o.fare.total > value.maxPrice) return false;
      if (value.refundableOnly && !o.refundable) return false;
      if (value.windows.length) {
        const h = depHour(o);
        if (!value.windows.some((w) => { const t = TIME_WINDOWS.find((x) => x.value === w)!; return h >= t.from && h < t.to; })) return false;
      }
      return true;
    });
    const key = {
      price: (o: PublicOffer) => o.fare.total,
      duration: (o: PublicOffer) => totalDuration(o),
      departure: (o: PublicOffer) => o.legs[0].departure,
    }[sort];
    return [...list].sort((a, b) => {
      const x = key(a), y = key(b);
      return x < y ? -1 : x > y ? 1 : a.fare.total - b.fare.total;
    });
  }, [offers, value, sort]);

  const travellers = paxLabel(request);
  const filtered = activeFilterCount(value, filters) > 0;

  return (
    <div className="lg:flex lg:gap-6">
      <FlightFilters filters={filters} value={value} onChange={setValue} shown={visible.length} />

      <div className="flex-1 min-w-0">
        <div className="flex flex-wrap items-end justify-between gap-3 mb-3">
          <div>
            <h1 className="font-bold text-slate-900 text-lg">
              {visible.length} flight{visible.length === 1 ? "" : "s"} found
              {filtered && <span className="font-normal text-slate-400"> of {offers.length}</span>}
            </h1>
            <p className="text-slate-500 text-xs">Prices are the total for {travellers} and include taxes &amp; fees.</p>
          </div>
          <div className="flex items-center gap-2">
            <SortAsc size={15} className="text-brand-500" aria-hidden="true" />
            <div role="radiogroup" aria-label="Sort flights" className="flex rounded-xl border border-slate-200 bg-white overflow-hidden">
              {SORTS.map((s) => (
                <button
                  key={s.value}
                  type="button"
                  role="radio"
                  aria-checked={sort === s.value}
                  onClick={() => setSort(s.value)}
                  className={`px-3 py-2 text-xs sm:text-sm font-medium transition-colors ${
                    sort === s.value ? "bg-brand-600 text-white" : "text-slate-700 hover:bg-slate-50"
                  }`}
                >
                  {s.label}
                </button>
              ))}
            </div>
          </div>
        </div>

        <div className="space-y-4">
          {visible.map((o) => (
            <FlightCard key={o.id} offer={o} tripType={request.tripType} travellers={travellers} searchHref={searchHref} />
          ))}
        </div>

        {visible.length === 0 && (
          <div className="text-center py-16 bg-white rounded-2xl border border-slate-200">
            <Plane size={40} className="text-slate-300 mx-auto mb-3" aria-hidden="true" />
            <h2 className="font-bold text-slate-700 text-lg mb-1">
              {offers.length === 0 ? "No flights found" : "No flights match your filters"}
            </h2>
            <p className="text-slate-500 text-sm mb-4">
              {offers.length === 0
                ? "Try different dates or airports — fares for this route may not be on sale yet."
                : "Loosen a filter to see more fares."}
            </p>
            {offers.length > 0 && (
              <button
                type="button"
                onClick={() => setValue(initialFilters(filters))}
                className="px-5 py-2 rounded-xl bg-brand-600 text-white text-sm font-semibold hover:bg-brand-700"
              >
                Clear filters
              </button>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
