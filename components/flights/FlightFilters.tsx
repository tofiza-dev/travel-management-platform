"use client";

import { useState } from "react";
import { SlidersHorizontal, X } from "lucide-react";
import type { SearchFilters } from "@/lib/flights/types";
import { formatCurrency } from "@/lib/utils/formatters";

export type TimeWindow = "early" | "morning" | "afternoon" | "evening";

export interface FilterState {
  airlines: string[];   // carrier codes; empty = any
  stops: number[];      // 0, 1, 2 (= 2 or more); empty = any
  maxPrice: number;
  windows: TimeWindow[]; // first departure; empty = any
  refundableOnly: boolean;
}

export const TIME_WINDOWS: { value: TimeWindow; label: string; range: string; from: number; to: number }[] = [
  { value: "early", label: "Early", range: "00:00 – 06:00", from: 0, to: 6 },
  { value: "morning", label: "Morning", range: "06:00 – 12:00", from: 6, to: 12 },
  { value: "afternoon", label: "Afternoon", range: "12:00 – 18:00", from: 12, to: 18 },
  { value: "evening", label: "Evening", range: "18:00 – 24:00", from: 18, to: 24 },
];

export function initialFilters(f: SearchFilters): FilterState {
  return { airlines: [], stops: [], maxPrice: f.maxPrice, windows: [], refundableOnly: false };
}

export function activeFilterCount(v: FilterState, f: SearchFilters): number {
  return (
    (v.airlines.length ? 1 : 0) + (v.stops.length ? 1 : 0) + (v.windows.length ? 1 : 0) +
    (v.refundableOnly ? 1 : 0) + (v.maxPrice < f.maxPrice ? 1 : 0)
  );
}

const toggle = <T,>(list: T[], v: T) => (list.includes(v) ? list.filter((x) => x !== v) : [...list, v]);

export default function FlightFilters({
  filters, value, onChange, shown,
}: {
  filters: SearchFilters;
  value: FilterState;
  onChange: (next: FilterState) => void;
  shown: number;
}) {
  const [mobileOpen, setMobileOpen] = useState(false);
  const active = activeFilterCount(value, filters);
  const stopOptions = [...new Set(filters.stops.map((s) => Math.min(s, 2)))].sort();
  const slider = filters.maxPrice > filters.minPrice;

  const panel = (
    <div className="space-y-6">
      <div className="flex items-center justify-between">
        <h2 className="font-bold text-slate-900 flex items-center gap-2">
          <SlidersHorizontal size={16} className="text-brand-500" aria-hidden="true" /> Filters
        </h2>
        {active > 0 && (
          <button
            type="button"
            onClick={() => onChange(initialFilters(filters))}
            className="text-xs font-semibold text-brand-600 hover:text-brand-700"
          >
            Clear all
          </button>
        )}
      </div>

      <fieldset>
        <legend className="text-xs font-bold text-slate-400 uppercase tracking-wider mb-2">Stops</legend>
        <div className="space-y-2">
          {stopOptions.map((s) => (
            <Check
              key={s}
              label={s === 0 ? "Direct" : s === 1 ? "1 stop" : "2+ stops"}
              checked={value.stops.includes(s)}
              onChange={() => onChange({ ...value, stops: toggle(value.stops, s) })}
            />
          ))}
        </div>
      </fieldset>

      {slider && (
        <div>
          <label htmlFor="flt-price" className="flex justify-between text-xs font-bold text-slate-400 uppercase tracking-wider mb-2">
            <span>Price up to</span>
            <span className="text-slate-700 normal-case tracking-normal tabular-nums">{formatCurrency(value.maxPrice)}</span>
          </label>
          <input
            id="flt-price"
            type="range"
            min={filters.minPrice}
            max={filters.maxPrice}
            step={Math.max(1, Math.round((filters.maxPrice - filters.minPrice) / 100))}
            value={value.maxPrice}
            onChange={(e) => onChange({ ...value, maxPrice: Number(e.target.value) })}
            className="w-full accent-brand-600"
          />
          <div className="flex justify-between text-[11px] text-slate-400 tabular-nums">
            <span>{formatCurrency(filters.minPrice)}</span>
            <span>{formatCurrency(filters.maxPrice)}</span>
          </div>
        </div>
      )}

      <fieldset>
        <legend className="text-xs font-bold text-slate-400 uppercase tracking-wider mb-2">Departure time</legend>
        <div className="grid grid-cols-2 gap-2">
          {TIME_WINDOWS.map((w) => {
            const on = value.windows.includes(w.value);
            return (
              <button
                key={w.value}
                type="button"
                aria-pressed={on}
                onClick={() => onChange({ ...value, windows: toggle(value.windows, w.value) })}
                className={`rounded-lg border px-2 py-1.5 text-left transition-colors ${
                  on ? "border-brand-500 bg-brand-50 text-brand-700" : "border-slate-200 hover:border-brand-300 text-slate-700"
                }`}
              >
                <span className="block text-xs font-semibold">{w.label}</span>
                <span className="block text-[10px] text-slate-400">{w.range}</span>
              </button>
            );
          })}
        </div>
      </fieldset>

      <fieldset>
        <legend className="text-xs font-bold text-slate-400 uppercase tracking-wider mb-2">Fare type</legend>
        <Check
          label="Refundable only"
          checked={value.refundableOnly}
          onChange={() => onChange({ ...value, refundableOnly: !value.refundableOnly })}
        />
      </fieldset>

      {filters.airlines.length > 0 && (
        <fieldset>
          <legend className="text-xs font-bold text-slate-400 uppercase tracking-wider mb-2">Airlines</legend>
          <div className="space-y-2">
            {filters.airlines.map((a) => (
              <Check
                key={a.code}
                label={a.name}
                note={`from ${formatCurrency(a.minPrice)}`}
                checked={value.airlines.includes(a.code)}
                onChange={() => onChange({ ...value, airlines: toggle(value.airlines, a.code) })}
              />
            ))}
          </div>
        </fieldset>
      )}
    </div>
  );

  return (
    <>
      {/* Desktop sidebar */}
      <aside className="hidden lg:block w-64 shrink-0">
        <div className="bg-white rounded-2xl border border-slate-200 p-5 sticky top-24">{panel}</div>
      </aside>

      {/* Mobile: button + sheet */}
      <div className="lg:hidden mb-4">
        <button
          type="button"
          onClick={() => setMobileOpen(true)}
          className="inline-flex items-center gap-2 px-4 py-2.5 bg-white border border-slate-200 rounded-xl text-sm font-medium text-slate-700"
        >
          <SlidersHorizontal size={15} className="text-brand-500" aria-hidden="true" />
          Filters{active > 0 && <span className="bg-brand-600 text-white text-[11px] font-bold rounded-full px-1.5">{active}</span>}
        </button>
        {mobileOpen && (
          <div className="fixed inset-0 z-50 flex flex-col justify-end bg-slate-900/50" role="dialog" aria-modal="true" aria-label="Filters">
            <div className="bg-white rounded-t-2xl max-h-[85vh] overflow-y-auto p-5">
              <div className="flex justify-end -mb-6 relative z-10">
                <button type="button" onClick={() => setMobileOpen(false)} aria-label="Close filters" className="p-1 text-slate-500">
                  <X size={20} />
                </button>
              </div>
              {panel}
              <button
                type="button"
                onClick={() => setMobileOpen(false)}
                className="mt-6 w-full py-3 bg-brand-600 text-white rounded-xl text-sm font-bold"
              >
                Show {shown} flight{shown === 1 ? "" : "s"}
              </button>
            </div>
          </div>
        )}
      </div>
    </>
  );
}

function Check({ label, note, checked, onChange }: { label: string; note?: string; checked: boolean; onChange: () => void }) {
  return (
    <label className="flex items-center gap-2.5 cursor-pointer text-sm text-slate-700">
      <input type="checkbox" checked={checked} onChange={onChange} className="w-4 h-4 rounded border-slate-300 accent-brand-600" />
      <span className="flex-1 min-w-0 truncate">{label}</span>
      {note && <span className="text-[11px] text-slate-400 tabular-nums shrink-0">{note}</span>}
    </label>
  );
}
