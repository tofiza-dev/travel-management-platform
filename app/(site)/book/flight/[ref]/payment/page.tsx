import { Suspense } from "react";
import { notFound, redirect } from "next/navigation";
import type { Metadata } from "next";
import Link from "next/link";
import { Lock, Pencil } from "lucide-react";
import { getFlightBookingForOwner } from "@/lib/flights/booking-flow";
import { isPaymentConfigured } from "@/lib/env";
import BookingShell from "@/components/flights/BookingShell";
import { CheckoutSkeleton } from "@/components/flights/CheckoutSkeleton";
import FlightHoldTimer from "@/components/flights/FlightHoldTimer";
import FlightPayPanel from "@/components/flights/FlightPayPanel";
import { paxSlots } from "@/components/flights/pax";

export const metadata: Metadata = { title: "Review and pay · Tofiza", robots: { index: false } };

type SP = Promise<{ error?: string | string[] }>;

export default function PaymentPage({ params, searchParams }: { params: Promise<{ ref: string }>; searchParams: SP }) {
  return (
    <Suspense fallback={<CheckoutSkeleton />}>
      <Body params={params} searchParams={searchParams} />
    </Suspense>
  );
}

async function Body({ params, searchParams }: { params: Promise<{ ref: string }>; searchParams: SP }) {
  const { ref } = await params;
  const { error } = await searchParams;
  const booking = await getFlightBookingForOwner(ref);
  if (!booking) notFound();

  if (booking.status === "draft") redirect(`/book/flight/${booking.ref}/passengers`);
  if (!["details_complete", "held", "awaiting_payment"].includes(booking.status)) {
    redirect(`/book/flight/${booking.ref}/confirmation`);
  }
  // A changed fare the customer has not accepted yet is settled on the passenger page.
  if (booking.priceChange?.acceptanceRequired) redirect(`/book/flight/${booking.ref}/passengers`);

  const secondsLeft = booking.payBefore ? secondsUntil(booking.payBefore) : null;
  const slots = paxSlots(booking.searchRequest);
  const lead = booking.passengers[0];
  const errorText = (Array.isArray(error) ? error[0] : error)?.slice(0, 300);

  return (
    <BookingShell
      booking={booking}
      step={1}
      aside={secondsLeft !== null ? <FlightHoldTimer secondsLeft={secondsLeft} /> : null}
    >
      <div className="space-y-4">
        <section className="bg-white rounded-2xl border border-slate-200 p-6">
          <div className="flex items-start justify-between gap-3 mb-4">
            <h1 className="font-bold text-slate-900 text-lg">Check your details</h1>
            <Link
              href={`/book/flight/${booking.ref}/passengers`}
              className="inline-flex items-center gap-1.5 text-xs font-semibold text-brand-600 hover:text-brand-700"
            >
              <Pencil size={12} aria-hidden="true" /> Edit
            </Link>
          </div>
          <ul className="divide-y divide-slate-100 text-sm">
            {booking.passengers.map((p, i) => (
              <li key={i} className="py-2.5 flex flex-wrap justify-between gap-x-4">
                <span className="font-medium text-slate-800">{p.title} {p.firstName} {p.lastName}</span>
                <span className="text-slate-500">{slots[i]?.label ?? p.paxType}{p.document ? ` · Passport ${p.document.numberMasked}` : ""}</span>
              </li>
            ))}
          </ul>
          {booking.contact && (
            <dl className="mt-4 pt-4 border-t border-slate-100 grid grid-cols-1 sm:grid-cols-2 gap-x-6 gap-y-3 text-sm">
              <div>
                <dt className="text-xs text-slate-500">E-ticket sent to</dt>
                <dd className="font-medium text-slate-800 break-words">{booking.contact.email}</dd>
              </div>
              <div>
                <dt className="text-xs text-slate-500">Phone</dt>
                <dd className="font-medium text-slate-800">{booking.contact.phoneCountryCode} {booking.contact.phone}</dd>
              </div>
              <div>
                <dt className="text-xs text-slate-500">Reference</dt>
                <dd className="font-medium text-slate-800">{booking.ref}</dd>
              </div>
              {lead && (
                <div>
                  <dt className="text-xs text-slate-500">Lead passenger</dt>
                  <dd className="font-medium text-slate-800">{lead.firstName} {lead.lastName}</dd>
                </div>
              )}
            </dl>
          )}
        </section>

        <section className="bg-white rounded-2xl border border-slate-200 p-6">
          <h2 className="font-bold text-slate-900 mb-1">Payment</h2>
          <p className="text-sm text-slate-500 mb-4">
            {booking.directTicket
              ? "You will be taken to SSLCommerz to pay by card, bKash, Nagad, Rocket or net banking. Your ticket is issued once payment is verified."
              : "Paying holds your seats with the airline, then takes you to SSLCommerz to pay by card, bKash, Nagad, Rocket or net banking. Your ticket is issued once payment is verified."}
          </p>
          <FlightPayPanel
            bookingRef={booking.ref}
            amount={booking.total}
            canCancel={booking.canCancel}
            paymentReady={isPaymentConfigured()}
            initialError={errorText}
          />
          <p className="flex items-center justify-center gap-1.5 text-[11px] text-slate-400 mt-4">
            <Lock size={11} aria-hidden="true" />
            Card details are entered on SSLCommerz and never reach Tofiza&apos;s servers.
          </p>
        </section>
      </div>
    </BookingShell>
  );
}

function secondsUntil(iso: string): number {
  return Math.max(0, Math.floor((new Date(iso).getTime() - Date.now()) / 1000));
}
