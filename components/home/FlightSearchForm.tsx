"use client";

import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { useRouter } from "next/navigation";
import {
  ArrowLeftRight, Users, ChevronDown, Search, Plus, X, AlertCircle,
} from "lucide-react";
import DatePicker from "@/components/ui/DatePicker";
import AirportInput, { airportValue, type AirportValue } from "@/components/flights/AirportInput";
import { todayISO } from "@/lib/utils/formatters";

type TripType = "one-way" | "round-trip" | "multi-city";
const cabinClasses = ["Economy", "Premium Economy", "Business", "First"];
const MAX_TRAVELLERS = 9;
const MAX_LEGS = 5;

const tripTypeLabels: Record<TripType, string> = {
  "one-way": "One Way",
  "round-trip": "Round Trip",
  "multi-city": "Multi-City",
};

interface Leg {
  key: number;
  from: AirportValue;
  to: AirportValue;
  departure: string;
}

let legIdCounter = 0;
function newLeg(from = "", to = "", departure = ""): Leg {
  legIdCounter += 1;
  return { key: legIdCounter, from: airportValue(from), to: airportValue(to), departure };
}

const childAgeOptions = Array.from({ length: 10 }, (_, i) => i + 2); // 2..11

const stepBtn =
  "w-7 h-7 rounded-full border border-slate-300 hover:border-brand-500 flex items-center justify-center text-slate-600 hover:text-brand-600 text-lg leading-none transition-colors disabled:opacity-40 disabled:hover:border-slate-300 disabled:hover:text-slate-600";

function intOr(v: string | undefined, fallback: number, min: number, max: number) {
  const n = v !== undefined && /^\d+$/.test(v) ? parseInt(v, 10) : fallback;
  return Math.max(min, Math.min(max, n));
}

/**
 * Flight search form. `initialParams` is the current query string (raw), used
 * to prefill when this is rendered on the results page.
 */
export default function FlightSearchForm({ initialParams }: { initialParams?: Record<string, string> }) {
  const ip = initialParams ?? {};
  const today = todayISO();
  const router = useRouter();

  const [tripType, setTripType] = useState<TripType>(
    ip.tripType === "round-trip" || ip.tripType === "multi-city" ? ip.tripType : "one-way",
  );

  // one-way / round-trip
  const [from, setFrom] = useState<AirportValue>(() => airportValue(ip.from ?? (ip.tripType === "multi-city" ? "" : "DAC")));
  const [to, setTo] = useState<AirportValue>(() => airportValue(ip.to ?? ""));
  const [departure, setDeparture] = useState(ip.departure ?? "");
  const [returnDate, setReturnDate] = useState(ip.returnDate ?? "");

  // multi-city
  const [legs, setLegs] = useState<Leg[]>(() => {
    const out: Leg[] = [];
    for (let i = 1; i <= MAX_LEGS; i++) {
      if (ip[`from${i}`] || ip[`to${i}`] || ip[`departure${i}`]) {
        out.push(newLeg(ip[`from${i}`] ?? "", ip[`to${i}`] ?? "", ip[`departure${i}`] ?? ""));
      }
    }
    while (out.length < 2) out.push(newLeg());
    return out;
  });

  // passengers
  const initialChildren = (ip.childAges ?? "")
    .split(",").map((s) => s.trim()).filter((s) => /^\d+$/.test(s)).map(Number).slice(0, 8);
  const [adults, setAdults] = useState(() => intOr(ip.adults, 1, 1, MAX_TRAVELLERS));
  const [childAges, setChildAges] = useState<string[]>(() => initialChildren.map(String));
  const [infants, setInfants] = useState(() => intOr(ip.infants, 0, 0, MAX_TRAVELLERS));
  const [infantsWithSeat, setInfantsWithSeat] = useState(() => intOr(ip.infantsWithSeat, 0, 0, MAX_TRAVELLERS));
  const [cabinClass, setCabinClass] = useState(
    cabinClasses.find((c) => c.toLowerCase() === (ip.cabinClass ?? "").toLowerCase()) ?? "Economy",
  );
  const [showPaxDrop, setShowPaxDrop] = useState(false);
  const [paxPos, setPaxPos] = useState<{ top: number; left: number; maxHeight: number } | null>(null);
  const paxTrigger = useRef<HTMLButtonElement>(null);
  const paxPanel = useRef<HTMLDivElement>(null);
  const [errors, setErrors] = useState<string[]>([]);

  // The panel is portalled and fixed-positioned: the hero section clips overflow.
  useEffect(() => {
    if (!showPaxDrop) return;
    const place = () => {
      const r = paxTrigger.current?.getBoundingClientRect();
      if (!r) return;
      const width = Math.min(320, window.innerWidth - 16);
      const left = Math.max(8, Math.min(r.right - width, window.innerWidth - width - 8));
      setPaxPos({ top: r.bottom + 8, left, maxHeight: Math.max(240, window.innerHeight - r.bottom - 24) });
    };
    place();
    const onScroll = (e: Event) => {
      if (!paxPanel.current?.contains(e.target as Node)) setShowPaxDrop(false);
    };
    const onDown = (e: MouseEvent) => {
      const t = e.target as Node;
      if (!paxTrigger.current?.contains(t) && !paxPanel.current?.contains(t)) setShowPaxDrop(false);
    };
    window.addEventListener("resize", place);
    window.addEventListener("scroll", onScroll, true);
    document.addEventListener("mousedown", onDown);
    return () => {
      window.removeEventListener("resize", place);
      window.removeEventListener("scroll", onScroll, true);
      document.removeEventListener("mousedown", onDown);
    };
  }, [showPaxDrop]);

  const children = childAges.length;
  const total = adults + children + infants;
  const canAdd = total < MAX_TRAVELLERS;

  const updateAdults = (next: number) => {
    const v = Math.max(1, next);
    if (v > adults && !canAdd) return;
    setAdults(v);
    setInfants((inf) => {
      const capped = Math.min(inf, v);
      setInfantsWithSeat((s) => Math.min(s, capped));
      return capped;
    });
  };
  const addChild = () => canAdd && children < 8 && setChildAges((a) => [...a, ""]);
  const removeChild = () => setChildAges((a) => a.slice(0, -1));
  const setChildAge = (i: number, v: string) => setChildAges((a) => a.map((x, j) => (j === i ? v : x)));
  const addInfant = () => canAdd && infants < adults && setInfants((n) => n + 1);
  const removeInfant = () => {
    setInfants((n) => Math.max(0, n - 1));
    setInfantsWithSeat((s) => Math.min(s, Math.max(0, infants - 1)));
  };

  const swap = () => {
    setFrom(to);
    setTo(from);
  };

  const updateLeg = (key: number, patch: Partial<Leg>) =>
    setLegs((prev) => prev.map((leg) => (leg.key === key ? { ...leg, ...patch } : leg)));
  const addLeg = () => {
    if (legs.length >= MAX_LEGS) return;
    const last = legs[legs.length - 1];
    setLegs((prev) => [...prev, newLeg(last?.to.code ?? "", "", "")]);
  };
  const removeLeg = (key: number) => {
    if (legs.length > 2) setLegs((prev) => prev.filter((leg) => leg.key !== key));
  };

  const handleSearch = (e?: React.FormEvent) => {
    e?.preventDefault();
    const problems: string[] = [];
    const routes =
      tripType === "multi-city"
        ? legs.map((l) => ({ from: l.from, to: l.to, departure: l.departure }))
        : [{ from, to, departure }];
    routes.forEach((r, i) => {
      const where = routes.length > 1 ? ` (flight ${i + 1})` : "";
      if (!r.from.code) problems.push(`Choose a departure airport${where}`);
      if (!r.to.code) problems.push(`Choose a destination airport${where}`);
      if (r.from.code && r.from.code === r.to.code) problems.push(`Departure and destination must be different${where}`);
      if (!r.departure) problems.push(`Choose a travel date${where}`);
    });
    if (tripType === "round-trip") {
      if (!returnDate) problems.push("Choose a return date");
      else if (departure && returnDate < departure) problems.push("Return date cannot be before the departure date");
    }
    if (childAges.some((a) => !a)) problems.push("Select the age of each child (2–11)");
    setErrors([...new Set(problems)]);
    if (problems.length) return;

    const p = new URLSearchParams({
      tripType,
      adults: String(adults),
      children: String(children),
      infants: String(infants),
      infantsWithSeat: String(Math.min(infantsWithSeat, infants)),
      cabinClass,
    });
    if (children > 0) p.set("childAges", childAges.join(","));
    if (tripType === "multi-city") {
      legs.forEach((leg, i) => {
        p.set(`from${i + 1}`, leg.from.code);
        p.set(`to${i + 1}`, leg.to.code);
        p.set(`departure${i + 1}`, leg.departure);
      });
    } else {
      p.set("from", from.code);
      p.set("to", to.code);
      p.set("departure", departure);
      if (tripType === "round-trip") p.set("returnDate", returnDate);
    }
    router.push(`/flights/search?${p}`);
  };

  const renderPassengerPicker = (containerClassName: string) => (
    <div className={containerClassName}>
      <button
        ref={paxTrigger}
        type="button"
        onClick={() => setShowPaxDrop(!showPaxDrop)}
        aria-expanded={showPaxDrop}
        className="w-full text-left border border-slate-200 hover:border-brand-400 rounded-xl px-3 py-2.5 transition-all bg-white"
      >
        <p className="text-[10px] font-bold text-slate-400 uppercase tracking-widest mb-1">Traveler, Class</p>
        <div className="flex items-center gap-1.5">
          <Users size={14} className="text-brand-500 shrink-0" aria-hidden="true" />
          <span className="text-sm font-bold text-slate-800 truncate">
            {total} Traveler{total > 1 ? "s" : ""}
          </span>
          <ChevronDown size={12} className="text-slate-400 ml-auto shrink-0" aria-hidden="true" />
        </div>
        <p className="text-[11px] text-slate-400 mt-0.5 pl-5">{cabinClass}</p>
      </button>

      {showPaxDrop && paxPos && createPortal(
        <div
          ref={paxPanel}
          style={{ position: "fixed", top: paxPos.top, left: paxPos.left, maxHeight: paxPos.maxHeight }}
          className="bg-white rounded-2xl shadow-2xl border border-slate-100 p-5 w-80 max-w-[calc(100vw-1rem)] z-[100] overflow-y-auto"
        >
          <div className="space-y-4 mb-4">
            <Stepper
              title="Adults" hint="12 years and above" value={adults}
              onMinus={() => updateAdults(adults - 1)} onPlus={() => updateAdults(adults + 1)}
              minusDisabled={adults <= 1} plusDisabled={!canAdd}
            />

            <div>
              <Stepper
                title="Children" hint="2–11 years" value={children}
                onMinus={removeChild} onPlus={addChild}
                minusDisabled={children === 0} plusDisabled={!canAdd || children >= 8}
              />
              {children > 0 && (
                <div className="mt-2 grid grid-cols-2 gap-2">
                  {childAges.map((age, i) => (
                    <label key={i} className="block">
                      <span className="block text-[11px] text-slate-500 mb-0.5">Child {i + 1} age</span>
                      <select
                        value={age}
                        onChange={(e) => setChildAge(i, e.target.value)}
                        className={`w-full border rounded-lg px-2 py-1.5 text-sm bg-white outline-none focus:border-brand-500 ${age ? "border-slate-200" : "border-amber-300"}`}
                      >
                        <option value="">Age</option>
                        {childAgeOptions.map((n) => (
                          <option key={n} value={n}>{n} yrs</option>
                        ))}
                      </select>
                    </label>
                  ))}
                </div>
              )}
            </div>

            <div>
              <Stepper
                title="Infants" hint="Below 2 years · max one per adult" value={infants}
                onMinus={removeInfant} onPlus={addInfant}
                minusDisabled={infants === 0} plusDisabled={!canAdd || infants >= adults}
              />
              {infants > 0 && (
                <div className="mt-2 pl-3 border-l-2 border-slate-100">
                  <Stepper
                    title="With own seat" hint="Paid seat, not on a lap" value={infantsWithSeat} small
                    onMinus={() => setInfantsWithSeat((s) => Math.max(0, s - 1))}
                    onPlus={() => setInfantsWithSeat((s) => Math.min(infants, s + 1))}
                    minusDisabled={infantsWithSeat === 0} plusDisabled={infantsWithSeat >= infants}
                  />
                </div>
              )}
            </div>
            <p className="text-[11px] text-slate-400">Up to {MAX_TRAVELLERS} travellers per booking.</p>
          </div>

          <div className="border-t border-slate-100 pt-3">
            <p className="text-[10px] font-bold text-slate-400 uppercase tracking-wider mb-2">Cabin Class</p>
            <div className="grid grid-cols-2 gap-2">
              {cabinClasses.map((cls) => (
                <button
                  type="button"
                  key={cls}
                  onClick={() => setCabinClass(cls)}
                  className={`flex items-center gap-2 text-left px-3 py-2 rounded-lg text-sm transition-colors ${
                    cabinClass === cls ? "bg-brand-50 text-brand-700 font-semibold" : "text-slate-700 hover:bg-slate-50"
                  }`}
                >
                  <span
                    className={`w-4 h-4 rounded-full border-2 flex items-center justify-center shrink-0 transition-colors ${
                      cabinClass === cls ? "border-brand-600" : "border-slate-300"
                    }`}
                  >
                    {cabinClass === cls && <span className="w-2 h-2 rounded-full bg-brand-600" />}
                  </span>
                  {cls}
                </button>
              ))}
            </div>
          </div>
          <button
            type="button"
            onClick={() => setShowPaxDrop(false)}
            className="mt-4 w-full py-2 bg-brand-600 text-white rounded-xl text-sm font-semibold hover:bg-brand-700 transition-colors"
          >
            Done
          </button>
        </div>,
        document.body,
      )}
    </div>
  );

  return (
    <form onSubmit={handleSearch} className="p-5 sm:p-6" noValidate>
      {/* Trip type radios */}
      <div role="radiogroup" aria-label="Trip type" className="flex items-center gap-5 mb-4 flex-wrap">
        {(["one-way", "round-trip", "multi-city"] as TripType[]).map((type) => (
          <label key={type} className="flex items-center gap-2 cursor-pointer select-none">
            <input
              type="radio"
              name="tripType"
              value={type}
              checked={tripType === type}
              onChange={() => setTripType(type)}
              className="sr-only peer"
            />
            <span
              className={`w-4 h-4 rounded-full border-2 flex items-center justify-center shrink-0 transition-colors peer-focus-visible:ring-2 peer-focus-visible:ring-brand-300 ${
                tripType === type ? "border-brand-600" : "border-slate-300"
              }`}
            >
              {tripType === type && <span className="w-2 h-2 rounded-full bg-brand-600" />}
            </span>
            <span className="text-sm font-medium text-slate-700">{tripTypeLabels[type]}</span>
          </label>
        ))}
      </div>

      {tripType !== "multi-city" ? (
        <>
          <div className="flex items-stretch gap-2 mb-2">
            <AirportInput label="From" icon="plane" value={from} onChange={setFrom} placeholder="Departure city" />
            <div className="flex items-center shrink-0 self-center">
              <button
                type="button"
                onClick={swap}
                aria-label="Swap airports"
                className="w-8 h-8 rounded-full border-2 border-slate-200 bg-white hover:border-brand-400 hover:bg-brand-50 flex items-center justify-center transition-all shadow-sm"
              >
                <ArrowLeftRight size={13} className="text-brand-500" />
              </button>
            </div>
            <AirportInput label="To" value={to} onChange={setTo} placeholder="Destination city" />
          </div>

          <div className="flex flex-wrap sm:flex-nowrap items-stretch gap-2">
            <DatePicker
              label="Departure"
              value={departure}
              onChange={setDeparture}
              min={today}
              containerClassName="flex-1 min-w-[8rem] relative"
            />

            {tripType === "round-trip" ? (
              <DatePicker
                label="Return"
                value={returnDate}
                onChange={setReturnDate}
                min={departure || today}
                containerClassName="flex-1 min-w-[8rem] relative"
              />
            ) : (
              <button
                type="button"
                onClick={() => setTripType("round-trip")}
                className="flex-1 min-w-[8rem] border border-dashed border-brand-300 rounded-xl px-3 py-2.5 bg-brand-50/50 hover:bg-brand-50 transition-all text-left"
              >
                <p className="text-[10px] font-bold text-slate-400 uppercase tracking-widest mb-1">Return</p>
                <p className="text-sm text-brand-500 font-semibold">+ Add return</p>
                <p className="text-[11px] text-slate-400">Save on round trips</p>
              </button>
            )}

            {renderPassengerPicker("flex-1 min-w-[10rem] relative")}
          </div>
        </>
      ) : (
        <>
          <div className="space-y-2 mb-2">
            {legs.map((leg, i) => (
              <div key={leg.key} className="flex flex-wrap sm:flex-nowrap items-stretch gap-2">
                <AirportInput
                  label={`Flight ${i + 1} — From`} icon="plane" value={leg.from}
                  onChange={(v) => updateLeg(leg.key, { from: v })} placeholder="Departure city"
                />
                <AirportInput
                  label="To" value={leg.to}
                  onChange={(v) => updateLeg(leg.key, { to: v })} placeholder="Destination city"
                />
                <DatePicker
                  label="Departure"
                  value={leg.departure}
                  onChange={(v) => updateLeg(leg.key, { departure: v })}
                  min={(i > 0 && legs[i - 1].departure) || today}
                  containerClassName="flex-1 min-w-[8rem] relative"
                />
                {legs.length > 2 && (
                  <button
                    type="button"
                    onClick={() => removeLeg(leg.key)}
                    aria-label={`Remove flight ${i + 1}`}
                    className="shrink-0 self-center w-8 h-8 rounded-full border-2 border-slate-200 bg-white hover:border-red-400 hover:bg-red-50 flex items-center justify-center transition-all shadow-sm"
                  >
                    <X size={14} className="text-slate-500" />
                  </button>
                )}
              </div>
            ))}
          </div>

          <div className="flex items-center gap-2 mb-2">
            {legs.length < MAX_LEGS && (
              <button
                type="button"
                onClick={addLeg}
                className="flex items-center gap-1.5 text-sm font-semibold text-brand-600 hover:text-brand-700 px-1 py-1.5"
              >
                <Plus size={15} /> Add another flight
              </button>
            )}
          </div>

          {renderPassengerPicker("relative max-w-xs")}
        </>
      )}

      {errors.length > 0 && (
        <ul role="alert" className="mt-4 rounded-xl bg-red-50 border border-red-200 px-4 py-3 text-sm text-red-700 space-y-1">
          {errors.map((m) => (
            <li key={m} className="flex items-start gap-2">
              <AlertCircle size={15} className="shrink-0 mt-0.5" aria-hidden="true" />
              {m}
            </li>
          ))}
        </ul>
      )}

      <div className="mt-4 flex justify-center">
        <button
          type="submit"
          className="flex items-center gap-2.5 px-10 py-3 bg-brand-600 hover:bg-brand-700 active:bg-brand-800 text-white font-bold text-sm rounded-full shadow-lg hover:shadow-xl transition-all duration-200"
        >
          <Search size={16} aria-hidden="true" />
          Search Flights
        </button>
      </div>
    </form>
  );
}

function Stepper({
  title, hint, value, onMinus, onPlus, minusDisabled, plusDisabled, small,
}: {
  title: string; hint: string; value: number;
  onMinus: () => void; onPlus: () => void;
  minusDisabled?: boolean; plusDisabled?: boolean; small?: boolean;
}) {
  return (
    <div className="flex items-center justify-between">
      <div>
        <p className={`font-semibold text-slate-800 ${small ? "text-[13px]" : "text-sm"}`}>{title}</p>
        <p className="text-xs text-slate-400">{hint}</p>
      </div>
      <div className="flex items-center gap-3">
        <button type="button" onClick={onMinus} disabled={minusDisabled} aria-label={`Fewer ${title.toLowerCase()}`} className={stepBtn}>−</button>
        <span className="w-5 text-center font-bold text-brand-600 text-sm" aria-live="polite">{value}</span>
        <button type="button" onClick={onPlus} disabled={plusDisabled} aria-label={`More ${title.toLowerCase()}`} className={stepBtn}>+</button>
      </div>
    </div>
  );
}
