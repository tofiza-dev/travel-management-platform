"use client";

import Link from "next/link";
import { useActionState, useId, useState } from "react";
import { AlertCircle, AlertTriangle, Info, Loader2, Lock } from "lucide-react";
import { savePassengersAction } from "@/lib/actions/flight-booking";
import { idleState } from "@/lib/actions/_result";
import { formatCurrency } from "@/lib/utils/formatters";
import { COUNTRIES } from "./countries";
import type { PaxSlot } from "./pax";

export interface InitialPassenger {
  title?: string;
  firstName?: string;
  lastName?: string;
  gender?: string;
  dateOfBirth?: string;
  nationality?: string;
  documentExpiry?: string;
  documentCountry?: string;
  frequentFlyerNumber?: string;
}

export interface InitialContact {
  email?: string;
  phone?: string;
  phoneCountryCode?: string;
  countryCode?: string;
  city?: string;
}

const ADULT_TITLES = ["Mr", "Mrs", "Ms"];
const YOUNG_TITLES = ["Mstr", "Miss"];
const MALE = ["Mr", "Mstr"];

const inputCls = (bad: boolean) =>
  `w-full h-11 border rounded-xl px-3 text-[15px] text-slate-900 placeholder:text-slate-400 outline-none transition-[border-color,box-shadow] ${
    bad
      ? "bg-red-50/40 border-red-300 focus:border-red-500 focus:ring-4 focus:ring-red-500/10"
      : "bg-slate-50/70 border-slate-200 hover:border-slate-300 focus:bg-white focus:border-brand-400 focus:ring-4 focus:ring-brand-400/15"
  }`;

export default function PassengersForm({
  bookingRef, slots, domestic, initialPax, initialContact, priceChange,
}: {
  bookingRef: string;
  slots: PaxSlot[];
  domestic: boolean;
  initialPax: InitialPassenger[];
  initialContact: InitialContact;
  /** Present while the customer still has to confirm a changed fare. */
  priceChange: { from: number; to: number } | null;
}) {
  const [state, action, pending] = useActionState(savePassengersAction, idleState);
  const errors = state.ok ? undefined : state.fieldErrors;
  const code = errors?.code?.[0];

  // Controlled values: React resets uncontrolled forms after an action settles,
  // which would wipe the passenger details whenever the server rejects one field.
  const [values, setValues] = useState<Record<string, string>>(() => {
    const v: Record<string, string> = {};
    slots.forEach((_, i) => {
      const p = initialPax[i] ?? {};
      v[`pax[${i}].title`] = p.title ?? "";
      v[`pax[${i}].firstName`] = p.firstName ?? "";
      v[`pax[${i}].lastName`] = p.lastName ?? "";
      v[`pax[${i}].gender`] = p.gender ?? "";
      v[`pax[${i}].dateOfBirth`] = p.dateOfBirth ?? "";
      v[`pax[${i}].nationality`] = p.nationality ?? "BD";
      v[`pax[${i}].documentNumber`] = "";
      v[`pax[${i}].documentExpiry`] = p.documentExpiry ?? "";
      v[`pax[${i}].documentCountry`] = p.documentCountry ?? p.nationality ?? "BD";
      v[`pax[${i}].frequentFlyerNumber`] = p.frequentFlyerNumber ?? "";
    });
    v["contact.email"] = initialContact.email ?? "";
    v["contact.phoneCountryCode"] = initialContact.phoneCountryCode ?? "+880";
    v["contact.phone"] = initialContact.phone ?? "";
    v["contact.countryCode"] = initialContact.countryCode ?? "BD";
    v["contact.city"] = initialContact.city ?? "";
    v.acceptPrice = "";
    return v;
  });
  const set = (name: string, value: string) => setValues((prev) => ({ ...prev, [name]: value }));

  // Title and gender must agree; choosing one fills in the other.
  const setTitle = (i: number, title: string) => {
    setValues((prev) => ({
      ...prev,
      [`pax[${i}].title`]: title,
      [`pax[${i}].gender`]: title ? (MALE.includes(title) ? "Male" : "Female") : prev[`pax[${i}].gender`],
    }));
  };
  const setGender = (i: number, gender: string, young: boolean) => {
    setValues((prev) => {
      const title = prev[`pax[${i}].title`];
      const wantMale = gender === "Male";
      const ok = title && MALE.includes(title) === wantMale;
      const next = young ? (wantMale ? "Mstr" : "Miss") : wantMale ? "Mr" : "Ms";
      return { ...prev, [`pax[${i}].gender`]: gender, [`pax[${i}].title`]: ok ? title : next };
    });
  };

  const err = (name: string) => errors?.[name]?.[0];

  return (
    <form action={action} className="space-y-4" noValidate={false}>
      <input type="hidden" name="ref" value={bookingRef} />

      {priceChange && (
        <div role="alert" className="rounded-2xl bg-amber-50 border border-amber-200 px-5 py-4">
          <div className="flex gap-3">
            <AlertTriangle size={18} className="text-amber-600 shrink-0 mt-0.5" aria-hidden="true" />
            <div className="min-w-0">
              <p className="font-semibold text-amber-900">The fare has changed</p>
              <p className="text-sm text-amber-800 mt-0.5">
                The airline updated this fare while we were checking it:{" "}
                <span className="line-through tabular-nums">{formatCurrency(priceChange.from)}</span>{" "}
                → <strong className="tabular-nums">{formatCurrency(priceChange.to)}</strong> in total.
              </p>
              <label className="mt-3 flex items-start gap-2.5 text-sm text-amber-900 cursor-pointer">
                <input
                  type="checkbox"
                  name="acceptPrice"
                  value="1"
                  required
                  checked={values.acceptPrice === "1"}
                  onChange={(e) => set("acceptPrice", e.target.checked ? "1" : "")}
                  className="mt-0.5 w-4 h-4 accent-brand-600"
                />
                <span>I accept the new total of <strong className="tabular-nums">{formatCurrency(priceChange.to)}</strong></span>
              </label>
              {(code === "price_not_accepted" || err("acceptPrice")) && (
                <p className="mt-1.5 text-xs font-medium text-red-600">Please tick the box to continue at the new price.</p>
              )}
            </div>
          </div>
        </div>
      )}

      {!state.ok && state.message && (
        <div role="alert" className="flex items-start gap-2.5 rounded-xl px-4 py-3 text-sm bg-red-50 text-red-700 border border-red-200">
          <AlertCircle size={17} className="shrink-0 mt-px" aria-hidden="true" />
          <span>
            {state.message}{" "}
            {(code === "search_expired" || code === "unavailable" || code === "window_expired") && (
              <Link href="/flights/search" className="font-semibold underline">Search again</Link>
            )}
            {code === "invalid_state" && (
              <Link href={`/book/flight/${bookingRef}/confirmation`} className="font-semibold underline">View booking</Link>
            )}
          </span>
        </div>
      )}

      {slots.map((slot, i) => {
        const young = slot.type !== "ADT";
        const titles = young ? YOUNG_TITLES : ADULT_TITLES;
        const n = (f: string) => `pax[${i}].${f}`;
        return (
          <fieldset key={i} className="bg-white rounded-2xl border border-slate-200 p-5 sm:p-6">
            <legend className="sr-only">{slot.label}</legend>
            <div className="flex items-center justify-between mb-4">
              <h2 className="font-bold text-slate-900">{slot.label}</h2>
              <span className="text-[11px] font-semibold text-slate-500 bg-slate-100 rounded-full px-2.5 py-1">
                {slot.type === "ADT" ? "12+ years" : slot.type === "CHD" || slot.type === "CNN" ? `Age ${slot.age} at search` : "Under 2 years"}
              </span>
            </div>
            {err(`pax[${i}]`) && <p className="mb-3 text-sm text-red-600">{err(`pax[${i}]`)}</p>}

            <input type="hidden" name={n("paxType")} value={slot.type} />
            <div className="grid grid-cols-1 sm:grid-cols-6 gap-4">
              <Select className="sm:col-span-2" label="Title" name={n("title")} value={values[n("title")]} onChange={(v) => setTitle(i, v)} error={err(n("title"))}>
                <option value="">Select</option>
                {titles.map((t) => <option key={t} value={t}>{t}</option>)}
              </Select>
              <Text className="sm:col-span-2" label="First name" name={n("firstName")} value={values[n("firstName")]} onChange={(v) => set(n("firstName"), v)} error={err(n("firstName"))} autoComplete={i === 0 ? "given-name" : "off"} hint="As on passport / ID" />
              <Text className="sm:col-span-2" label="Last name" name={n("lastName")} value={values[n("lastName")]} onChange={(v) => set(n("lastName"), v)} error={err(n("lastName"))} autoComplete={i === 0 ? "family-name" : "off"} />

              <Select className="sm:col-span-2" label="Gender" name={n("gender")} value={values[n("gender")]} onChange={(v) => setGender(i, v, young)} error={err(n("gender"))}>
                <option value="">Select</option>
                <option value="Male">Male</option>
                <option value="Female">Female</option>
              </Select>
              <Text className="sm:col-span-2" label="Date of birth" type="date" name={n("dateOfBirth")} value={values[n("dateOfBirth")]} onChange={(v) => set(n("dateOfBirth"), v)} error={err(n("dateOfBirth"))} />
              <Select className="sm:col-span-2" label="Nationality" name={n("nationality")} value={values[n("nationality")]} onChange={(v) => set(n("nationality"), v)} error={err(n("nationality"))}>
                {COUNTRIES.map((c) => <option key={c.code} value={c.code}>{c.name}</option>)}
              </Select>
            </div>

            {domestic ? (
              <p className="mt-4 flex items-center gap-2 text-xs text-slate-500 bg-slate-50 rounded-lg px-3 py-2">
                <Info size={14} className="text-brand-500 shrink-0" aria-hidden="true" />
                Passport not required for domestic flights.
              </p>
            ) : (
              <div className="mt-5 pt-5 border-t border-slate-100">
                <p className="text-xs font-bold text-slate-400 uppercase tracking-wider mb-3">Passport</p>
                <div className="grid grid-cols-1 sm:grid-cols-6 gap-4">
                  <Text className="sm:col-span-2" label="Passport number" name={n("documentNumber")} value={values[n("documentNumber")]} onChange={(v) => set(n("documentNumber"), v.toUpperCase())} error={err(n("documentNumber"))} autoComplete="off" />
                  <Text className="sm:col-span-2" label="Expiry date" type="date" name={n("documentExpiry")} value={values[n("documentExpiry")]} onChange={(v) => set(n("documentExpiry"), v)} error={err(n("documentExpiry"))} hint="Valid 6+ months after your last flight" />
                  <Select className="sm:col-span-2" label="Issuing country" name={n("documentCountry")} value={values[n("documentCountry")]} onChange={(v) => set(n("documentCountry"), v)} error={err(n("documentCountry"))}>
                    {COUNTRIES.map((c) => <option key={c.code} value={c.code}>{c.name}</option>)}
                  </Select>
                </div>
              </div>
            )}

            <div className="mt-4">
              <Text label="Frequent-flyer number (optional)" name={n("frequentFlyerNumber")} value={values[n("frequentFlyerNumber")]} onChange={(v) => set(n("frequentFlyerNumber"), v)} error={err(n("frequentFlyerNumber"))} required={false} autoComplete="off" />
            </div>
          </fieldset>
        );
      })}

      <fieldset className="bg-white rounded-2xl border border-slate-200 p-5 sm:p-6">
        <legend className="sr-only">Contact details</legend>
        <h2 className="font-bold text-slate-900">Contact details</h2>
        <p className="text-sm text-slate-500 mt-1 mb-4">We send the e-ticket and any airline changes here.</p>
        <div className="grid grid-cols-1 sm:grid-cols-6 gap-4">
          <Text className="sm:col-span-6" label="Email address" type="email" name="contact.email" value={values["contact.email"]} onChange={(v) => set("contact.email", v)} error={err("contact.email")} autoComplete="email" />
          <Text className="sm:col-span-2" label="Country code" name="contact.phoneCountryCode" value={values["contact.phoneCountryCode"]} onChange={(v) => set("contact.phoneCountryCode", v)} error={err("contact.phoneCountryCode")} autoComplete="off" placeholder="+880" />
          <Text className="sm:col-span-4" label="Mobile number" type="tel" name="contact.phone" value={values["contact.phone"]} onChange={(v) => set("contact.phone", v)} error={err("contact.phone")} autoComplete="tel-national" placeholder="1XXXXXXXXX" />
          <Select className="sm:col-span-3" label="Country" name="contact.countryCode" value={values["contact.countryCode"]} onChange={(v) => set("contact.countryCode", v)} error={err("contact.countryCode")}>
            {COUNTRIES.map((c) => <option key={c.code} value={c.code}>{c.name}</option>)}
          </Select>
          <Text className="sm:col-span-3" label="City (optional)" name="contact.city" value={values["contact.city"]} onChange={(v) => set("contact.city", v)} error={err("contact.city")} required={false} autoComplete="address-level2" />
        </div>
      </fieldset>

      <button
        type="submit"
        disabled={pending}
        className="w-full flex items-center justify-center gap-2 bg-secondary-500 hover:bg-secondary-600 disabled:opacity-70 text-white font-bold py-4 rounded-xl transition-colors"
      >
        {pending ? <Loader2 size={16} className="animate-spin" aria-hidden="true" /> : <Lock size={15} aria-hidden="true" />}
        {pending ? "Saving…" : "Continue to payment"}
      </button>
      <p className="text-[11px] text-slate-400 text-center">
        Names must match the travel document exactly — airlines charge to correct them.
      </p>
    </form>
  );
}

function Text({
  label, name, value, onChange, error, type = "text", required = true, hint, className = "", autoComplete, placeholder,
}: {
  label: string; name: string; value: string; onChange: (v: string) => void; error?: string;
  type?: string; required?: boolean; hint?: string; className?: string; autoComplete?: string; placeholder?: string;
}) {
  const id = useId();
  return (
    <div className={className}>
      <label htmlFor={id} className="block text-[13px] font-medium text-slate-700 mb-1.5">{label}</label>
      <input
        id={id} name={name} type={type} value={value} required={required} placeholder={placeholder}
        autoComplete={autoComplete} onChange={(e) => onChange(e.target.value)}
        aria-invalid={Boolean(error)} aria-describedby={error ? `${id}-e` : hint ? `${id}-h` : undefined}
        className={inputCls(Boolean(error))}
      />
      {error ? (
        <p id={`${id}-e`} className="mt-1.5 flex items-start gap-1.5 text-xs font-medium text-red-600">
          <AlertCircle size={13} className="shrink-0 mt-px" aria-hidden="true" />{error}
        </p>
      ) : hint ? (
        <p id={`${id}-h`} className="mt-1 text-[11px] text-slate-400">{hint}</p>
      ) : null}
    </div>
  );
}

function Select({
  label, name, value, onChange, error, className = "", children,
}: {
  label: string; name: string; value: string; onChange: (v: string) => void; error?: string;
  className?: string; children: React.ReactNode;
}) {
  const id = useId();
  return (
    <div className={className}>
      <label htmlFor={id} className="block text-[13px] font-medium text-slate-700 mb-1.5">{label}</label>
      <select
        id={id} name={name} value={value} required onChange={(e) => onChange(e.target.value)}
        aria-invalid={Boolean(error)} aria-describedby={error ? `${id}-e` : undefined}
        className={inputCls(Boolean(error))}
      >
        {children}
      </select>
      {error && (
        <p id={`${id}-e`} className="mt-1.5 flex items-start gap-1.5 text-xs font-medium text-red-600">
          <AlertCircle size={13} className="shrink-0 mt-px" aria-hidden="true" />{error}
        </p>
      )}
    </div>
  );
}
