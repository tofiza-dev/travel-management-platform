import Link from "next/link";
import { Check, ChevronRight } from "lucide-react";
import type { SafeFlightBooking } from "@/lib/flights/booking-flow";
import { formatCurrency } from "@/lib/utils/formatters";
import LegSummary, { legLabel } from "./LegSummary";
import { PAX_TYPE_NAME, paxSlots } from "./pax";

const STEPS = ["Passengers", "Review & pay", "Ticket"] as const;

/** Shared chrome for the three /book/flight steps: progress bar, content and itinerary sidebar. */
export default function BookingShell({
  booking, step, aside, children,
}: {
  booking: SafeFlightBooking;
  step: 0 | 1 | 2;
  /** Extra sidebar content (countdown, etc.) shown above the itinerary. */
  aside?: React.ReactNode;
  children: React.ReactNode;
}) {
  const first = booking.offer.legs[0];
  const last = booking.offer.legs[booking.offer.legs.length - 1];
  return (
    <main className="min-h-screen bg-slate-50 pt-16">
      <div className="bg-white border-b border-slate-200 print:hidden">
        <div className="max-w-5xl mx-auto px-4 sm:px-6 lg:px-8 py-4">
          <nav aria-label="Breadcrumb" className="flex items-center gap-2 text-sm mb-3">
            <Link href="/" className="text-slate-500 hover:text-brand-600">Home</Link>
            <ChevronRight size={14} className="text-slate-400" aria-hidden="true" />
            <span className="text-slate-500 truncate max-w-48">
              {first.from} → {booking.searchRequest.tripType === "round-trip" ? first.to : last.to}
            </span>
            <ChevronRight size={14} className="text-slate-400" aria-hidden="true" />
            <span className="text-slate-800 font-medium">{STEPS[step]}</span>
          </nav>
          <ol className="flex items-center">
            {STEPS.map((label, i) => (
              <li key={label} className="flex items-center">
                <div className={`flex items-center gap-2 ${i === step ? "text-brand-700" : i < step ? "text-emerald-600" : "text-slate-400"}`}>
                  <span
                    className={`w-7 h-7 rounded-full flex items-center justify-center text-xs font-bold ${
                      i === step ? "bg-brand-600 text-white" : i < step ? "bg-emerald-500 text-white" : "bg-slate-200 text-slate-500"
                    }`}
                  >
                    {i < step ? <Check size={13} aria-hidden="true" /> : i + 1}
                  </span>
                  <span className="text-sm font-medium hidden sm:block">{label}</span>
                </div>
                {i < STEPS.length - 1 && (
                  <span className={`h-px w-8 sm:w-16 mx-2 ${i < step ? "bg-emerald-300" : "bg-slate-200"}`} aria-hidden="true" />
                )}
              </li>
            ))}
          </ol>
        </div>
      </div>

      <div className="max-w-5xl mx-auto px-4 sm:px-6 lg:px-8 py-6">
        <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
          <div className="lg:col-span-2 min-w-0 order-2 lg:order-1">{children}</div>
          <aside className="space-y-4 order-1 lg:order-2 print:hidden">
            {aside}
            <ItinerarySummary booking={booking} />
          </aside>
        </div>
      </div>
    </main>
  );
}

export function ItinerarySummary({ booking }: { booking: SafeFlightBooking }) {
  const { offer, searchRequest: req } = booking;
  const slots = paxSlots(req);
  const counts = slots.reduce<Record<string, number>>((acc, s) => {
    const k = PAX_TYPE_NAME[s.type];
    acc[k] = (acc[k] ?? 0) + 1;
    return acc;
  }, {});

  return (
    <div className="bg-white rounded-2xl border border-slate-200 overflow-hidden lg:sticky lg:top-24">
      <div className="p-5">
        <h2 className="font-bold text-slate-900">Your itinerary</h2>
        <p className="text-xs text-slate-500 mt-0.5">{offer.platingCarrierName} · Ref {booking.ref}</p>

        <div className="mt-4 space-y-4 divide-y divide-slate-100 [&>*:not(:first-child)]:pt-4">
          {offer.legs.map((leg, i) => (
            <SidebarLeg key={i} leg={leg} label={legLabel(req.tripType, i, offer.legs.length)} />
          ))}
        </div>

        <dl className="mt-4 space-y-2 text-sm border-t border-slate-100 pt-4">
          <div className="flex justify-between gap-3">
            <dt className="text-slate-500">Passengers</dt>
            <dd className="font-medium text-slate-800 text-right">
              {Object.entries(counts).map(([k, n]) => `${n} × ${k}`).join(", ")}
            </dd>
          </div>
          <div className="flex justify-between gap-3">
            <dt className="text-slate-500">Fare</dt>
            <dd className="font-medium text-slate-800">{offer.refundable ? "Refundable" : "Non-refundable"}</dd>
          </div>
        </dl>

        <div className="flex items-baseline justify-between mt-4 pt-4 border-t border-slate-200">
          <span className="font-bold text-slate-900">Total</span>
          <span className="text-xl font-bold text-slate-900 tabular-nums">{formatCurrency(booking.total, booking.currency)}</span>
        </div>
        <p className="text-[11px] text-slate-400 mt-1">Includes all taxes &amp; fees for every passenger.</p>
      </div>
    </div>
  );
}

function SidebarLeg({ leg, label }: { leg: SafeFlightBooking["offer"]["legs"][number]; label?: string }) {
  return (
    <div>
      <LegSummary leg={leg} label={label} compact stacked />
    </div>
  );
}
