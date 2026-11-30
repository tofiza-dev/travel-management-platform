import Link from "next/link";
import { Plane, ArrowRight } from "lucide-react";
import type { FlightBookingSummary } from "@/lib/flights/booking-flow";
import type { FlightBookingStatus } from "@/lib/flights/types";
import { formatCurrency } from "@/lib/utils/formatters";

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

/** Airport-local "YYYY-MM-DDTHH:mm" → "05 Mar 2026, 14:30" without any timezone shifting. */
function local(s: string): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})(?:T(\d{2}):(\d{2}))?/.exec(s);
  if (!m) return s;
  return `${m[3]} ${MONTHS[Number(m[2]) - 1]} ${m[1]}${m[4] ? `, ${m[4]}:${m[5]}` : ""}`;
}

const LABELS: Record<FlightBookingStatus, { label: string; tone: string }> = {
  draft: { label: "Draft", tone: "bg-slate-100 text-slate-600 border-slate-200" },
  details_complete: { label: "Details saved", tone: "bg-slate-100 text-slate-600 border-slate-200" },
  held: { label: "Awaiting payment", tone: "bg-amber-50 text-amber-700 border-amber-200" },
  awaiting_payment: { label: "Awaiting payment", tone: "bg-amber-50 text-amber-700 border-amber-200" },
  paid: { label: "Paid — issuing ticket", tone: "bg-brand-50 text-brand-700 border-brand-200" },
  ticketing: { label: "Issuing ticket", tone: "bg-brand-50 text-brand-700 border-brand-200" },
  ticketed: { label: "Ticketed", tone: "bg-emerald-50 text-emerald-700 border-emerald-200" },
  cancelled: { label: "Cancelled", tone: "bg-rose-50 text-rose-700 border-rose-200" },
  expired: { label: "Expired", tone: "bg-slate-100 text-slate-600 border-slate-200" },
  refund_due: { label: "Refund in progress", tone: "bg-purple-50 text-purple-700 border-purple-200" },
  refunded: { label: "Refunded", tone: "bg-purple-50 text-purple-700 border-purple-200" },
};

function hrefFor(b: FlightBookingSummary): string {
  switch (b.status) {
    case "draft":
    case "details_complete":
      return `/book/flight/${b.ref}/passengers`;
    case "held":
    case "awaiting_payment":
      return `/book/flight/${b.ref}/payment`;
    default:
      return `/book/flight/${b.ref}/confirmation`;
  }
}

function ctaFor(status: FlightBookingStatus): string {
  if (status === "held" || status === "awaiting_payment") return "Pay now";
  if (status === "draft" || status === "details_complete") return "Continue booking";
  return "View booking";
}

export default function FlightBookingList({
  bookings,
  limit,
}: {
  bookings: FlightBookingSummary[];
  limit?: number;
}) {
  const shown = limit ? bookings.slice(0, limit) : bookings;
  return (
    <ul className="space-y-3">
      {shown.map((b) => {
        const s = LABELS[b.status];
        return (
          <li key={b.ref} className="bg-white rounded-2xl border border-slate-200 p-5">
            <div className="flex flex-col sm:flex-row sm:items-center gap-4">
              <div className="w-11 h-11 rounded-xl bg-brand-50 text-brand-600 flex items-center justify-center shrink-0">
                <Plane size={18} aria-hidden="true" />
              </div>
              <div className="flex-1 min-w-0">
                <div className="flex flex-wrap items-center gap-2">
                  <h3 className="font-bold text-slate-900">{b.route}</h3>
                  <span className={`inline-block px-2 py-0.5 rounded-md border text-[11px] font-semibold ${s.tone}`}>
                    {s.label}
                  </span>
                </div>
                <p className="text-xs text-slate-500 mt-1">
                  {local(b.departure)} · {b.passengers} {b.passengers === 1 ? "traveller" : "travellers"}
                </p>
                <p className="text-[11px] text-slate-400 mt-1">
                  <span className="font-mono">{b.ref}</span>
                  {b.pnr && (
                    <>
                      {" "}· PNR <span className="font-mono text-slate-600">{b.pnr}</span>
                    </>
                  )}
                </p>
              </div>
              <div className="flex sm:flex-col items-center sm:items-end justify-between gap-2 shrink-0">
                <p className="text-lg font-bold text-slate-900 tabular-nums">{formatCurrency(b.total)}</p>
                <Link
                  href={hrefFor(b)}
                  className="inline-flex items-center gap-1 text-xs font-semibold text-brand-600 hover:text-brand-700"
                >
                  {ctaFor(b.status)} <ArrowRight size={12} aria-hidden="true" />
                </Link>
              </div>
            </div>
          </li>
        );
      })}
    </ul>
  );
}
