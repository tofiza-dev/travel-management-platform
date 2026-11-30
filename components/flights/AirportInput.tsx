"use client";

import { useId, useState } from "react";
import { MapPin, Plane } from "lucide-react";
import {
  airportByCode, airportLabel, resolveAirportCode, searchAirports,
} from "./airports";

export interface AirportValue {
  text: string;
  /** IATA code the text resolves to, or "" while it does not identify an airport. */
  code: string;
}

export const airportValue = (code: string): AirportValue => {
  const a = code ? airportByCode(code) : undefined;
  return { text: a ? airportLabel(a) : code, code };
};

/**
 * Airport field with suggestions. What the search sends is always the IATA
 * `code`, never the typed text.
 */
export default function AirportInput({
  label,
  value,
  onChange,
  icon = "pin",
  placeholder = "City or airport",
  invalid,
}: {
  label: string;
  value: AirportValue;
  onChange: (v: AirportValue) => void;
  icon?: "plane" | "pin";
  placeholder?: string;
  invalid?: boolean;
}) {
  const id = useId();
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(0);
  const Icon = icon === "plane" ? Plane : MapPin;

  const suggestions = searchAirports(value.text);
  const showing = open && suggestions.length > 0;
  const known = value.code ? airportByCode(value.code) : undefined;

  const pick = (code: string) => {
    onChange(airportValue(code));
    setOpen(false);
  };

  return (
    <div className="relative flex-1 min-w-0">
      <div
        className={`border hover:border-brand-400 focus-within:border-brand-500 focus-within:ring-2 focus-within:ring-brand-100 rounded-xl px-3 py-2.5 transition-all bg-white ${
          invalid ? "border-red-300" : "border-slate-200"
        }`}
      >
        <label htmlFor={id} className="block text-[10px] font-bold text-slate-400 uppercase tracking-widest mb-1">
          {label}
        </label>
        <div className="flex items-center gap-2">
          <Icon size={14} className="text-brand-500 shrink-0" aria-hidden="true" />
          <input
            id={id}
            type="text"
            value={value.text}
            autoComplete="off"
            onChange={(e) => {
              onChange({ text: e.target.value, code: resolveAirportCode(e.target.value) });
              setOpen(true);
              setActive(0);
            }}
            onFocus={(e) => { setOpen(true); e.currentTarget.select(); }}
            onBlur={() => setOpen(false)}
            onKeyDown={(e) => {
              if (e.key === "Escape") setOpen(false);
              else if (e.key === "ArrowDown") { e.preventDefault(); setOpen(true); setActive((i) => Math.min(i + 1, suggestions.length - 1)); }
              else if (e.key === "ArrowUp") { e.preventDefault(); setActive((i) => Math.max(i - 1, 0)); }
              else if (e.key === "Enter" && showing) { e.preventDefault(); pick(suggestions[active].code); }
            }}
            role="combobox"
            aria-expanded={showing}
            aria-controls={`${id}-list`}
            aria-autocomplete="list"
            aria-invalid={invalid || undefined}
            placeholder={placeholder}
            className="w-full min-w-0 text-sm font-bold text-slate-800 bg-transparent focus:outline-none placeholder-slate-300 truncate"
          />
        </div>
        <p className="text-[11px] text-slate-400 mt-0.5 truncate pl-5">
          {value.code ? `${value.code}${known ? ` — ${known.name}` : ""}` : "Search airport"}
        </p>
      </div>

      {showing && (
        <ul
          id={`${id}-list`}
          role="listbox"
          className="absolute top-full mt-1 left-0 right-0 min-w-64 bg-white rounded-xl shadow-2xl border border-slate-100 py-1.5 z-50 max-h-64 overflow-y-auto"
        >
          {suggestions.map((a, i) => (
            <li key={a.code} role="option" aria-selected={i === active}>
              <button
                type="button"
                tabIndex={-1}
                onMouseDown={(e) => { e.preventDefault(); pick(a.code); }}
                className={`w-full text-left px-3 py-2 flex items-center gap-2.5 text-sm ${i === active ? "bg-brand-50" : "hover:bg-slate-50"}`}
              >
                <span className="font-bold text-brand-700 w-9 shrink-0">{a.code}</span>
                <span className="min-w-0">
                  <span className="block font-medium text-slate-800 truncate">{a.city}</span>
                  <span className="block text-[11px] text-slate-400 truncate">{a.name} · {a.country}</span>
                </span>
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
