import { Suspense } from "react";
import Link from "next/link";
import { notFound } from "next/navigation";
import type { Metadata } from "next";
import { CheckCircle, Clock, Home, LayoutDashboard, LifeBuoy, RotateCcw } from "lucide-react";
import { getFlightBookingForOwner, type SafeFlightBooking } from "@/lib/flights/booking-flow";
import { formatCurrency, formatDateTime } from "@/lib/utils/formatters";
import { CheckoutSkeleton } from "@/components/flights/CheckoutSkeleton";
import ETicket from "@/components/flights/ETicket";
import PrintButton from "@/components/flights/PrintButton";
import TicketingProgress from "@/components/flights/TicketingProgress";
import { Notice } from "@/components/flights/BookingParts";

export const metadata: Metadata = { title: "Your flight · Tofiza", robots: { index: false } };

export default function ConfirmationPage({ params }: { params: Promise<{ ref: string }> }) {
  return (
    <Suspense fallback={<CheckoutSkeleton />}>
      <Body params={params} />
    </Suspense>
  );
}

async function Body({ params }: { params: Promise<{ ref: string }> }) {
  const { ref } = await params;
  const booking = await getFlightBookingForOwner(ref);
  if (!booking) notFound();

  switch (booking.status) {
    case "ticketed":
      return <Ticketed booking={booking} />;

    case "paid":
    case "ticketing":
      // "Confirmed" is reserved for status === "ticketed"; until then it is progress.
      return (
        <Page>
          <TicketingProgress bookingRef={booking.ref} />
          <RefLine booking={booking} />
        </Page>
      );

    case "refund_due":
    case "refunded":
      return <Refund booking={booking} />;

    case "cancelled":
    case "expired":
      return (
        <Notice title={booking.status === "expired" ? "This booking expired" : "This booking was cancelled"}>
          <p>
            {booking.status === "expired"
              ? `The payment window for ${booking.ref} ended before payment was received, so the seats were released and you were not charged.`
              : `Booking ${booking.ref} was cancelled and the held seats were released. Nothing was charged.`}
          </p>
          <p>Fares change quickly — search again to see current prices.</p>
        </Notice>
      );

    case "held":
    case "awaiting_payment":
      return (
        <Notice
          title="Payment not completed yet"
          actions={<Link href={`/book/flight/${booking.ref}/payment`} className="bg-secondary-500 hover:bg-secondary-600 text-white text-sm font-semibold px-5 py-2.5 rounded-xl">Continue to payment</Link>}
        >
          <p>Booking {booking.ref} is waiting for payment. This is not a confirmed booking and you have no ticket yet.</p>
        </Notice>
      );

    default:
      return (
        <Notice
          title="Finish your booking"
          actions={<Link href={`/book/flight/${booking.ref}/passengers`} className="bg-secondary-500 hover:bg-secondary-600 text-white text-sm font-semibold px-5 py-2.5 rounded-xl">Enter passenger details</Link>}
        >
          <p>Booking {booking.ref} is not complete. Add the passenger details and pay to get your ticket.</p>
        </Notice>
      );
  }
}

function Page({ children, wide = false }: { children: React.ReactNode; wide?: boolean }) {
  return (
    <main className="min-h-screen bg-slate-50 pt-16 print:pt-0 print:bg-white">
      {/* Print only the ticket: hide the site header and footer. */}
      <style>{`@media print { header, footer, nav { display: none !important; } }`}</style>
      <div className={`${wide ? "max-w-3xl" : "max-w-xl"} mx-auto px-4 sm:px-6 lg:px-8 py-14 print:py-4`}>{children}</div>
    </main>
  );
}

function RefLine({ booking }: { booking: SafeFlightBooking }) {
  return (
    <p className="text-center text-xs text-slate-500 mt-8">
      Reference <span className="font-semibold text-slate-700">{booking.ref}</span> · {formatCurrency(booking.total, booking.currency)}
    </p>
  );
}

function Ticketed({ booking }: { booking: SafeFlightBooking }) {
  return (
    <Page wide>
      <div className="text-center mb-10 print:hidden">
        <div className="inline-flex items-center justify-center w-20 h-20 rounded-full mb-5 bg-emerald-100">
          <CheckCircle size={40} className="text-emerald-500" aria-hidden="true" />
        </div>
        <h1 className="text-3xl font-bold text-slate-900 mb-2">Your flight is confirmed</h1>
        <p className="text-slate-500">Your e-ticket has been issued. A copy is on its way to your email.</p>
      </div>
      <h1 className="hidden print:block text-xl font-bold mb-3">Tofiza e-ticket</h1>

      <ETicket booking={booking} />

      <div className="flex flex-col sm:flex-row gap-3 mt-6 print:hidden">
        <PrintButton />
        <Link
          href="/account/bookings"
          className="flex-1 flex items-center justify-center gap-2 py-3 bg-secondary-500 hover:bg-secondary-600 text-white font-bold rounded-xl transition-colors"
        >
          <LayoutDashboard size={16} aria-hidden="true" /> My bookings
        </Link>
        <Link
          href="/"
          className="flex-1 flex items-center justify-center gap-2 py-3 border-2 border-slate-200 hover:border-brand-300 text-slate-700 font-bold rounded-xl transition-colors"
        >
          <Home size={16} aria-hidden="true" /> Back to Tofiza
        </Link>
      </div>
    </Page>
  );
}

function Refund({ booking }: { booking: SafeFlightBooking }) {
  const done = booking.status === "refunded";
  return (
    <Page>
      <div className="text-center">
        <div className={`inline-flex items-center justify-center w-20 h-20 rounded-full mb-5 ${done ? "bg-emerald-100" : "bg-amber-100"}`}>
          {done ? <RotateCcw size={36} className="text-emerald-500" aria-hidden="true" /> : <Clock size={36} className="text-amber-500" aria-hidden="true" />}
        </div>
        <h1 className="text-2xl sm:text-3xl font-bold text-slate-900 mb-2">
          {done ? "Your payment has been refunded" : "We could not issue your ticket"}
        </h1>
        <p className="text-slate-600">
          {done
            ? `${booking.refund ? formatCurrency(booking.refund.amount, booking.currency) : "Your payment"} was refunded${booking.refund ? ` on ${formatDateTime(booking.refund.at)}` : ""}. It can take a few days to show on your statement.`
            : "The airline could not confirm this fare after your payment, so no ticket was issued. We are refunding your payment in full — you do not need to do anything."}
        </p>
        <p className="mt-4 text-sm text-slate-500 flex items-center justify-center gap-1.5">
          <LifeBuoy size={14} aria-hidden="true" /> Questions? Contact support and quote <strong className="text-slate-700">{booking.ref}</strong>.
        </p>
        <div className="mt-6 flex items-center justify-center gap-3 flex-wrap">
          <Link href="/flights/search" className="bg-secondary-500 hover:bg-secondary-600 text-white text-sm font-semibold px-5 py-2.5 rounded-xl">
            Search flights
          </Link>
          <Link href="/account/bookings" className="border border-slate-200 text-slate-700 text-sm font-semibold px-5 py-2.5 rounded-xl">
            My bookings
          </Link>
        </div>
      </div>
    </Page>
  );
}
