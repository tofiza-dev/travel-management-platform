import { Suspense } from "react";
import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import type { Metadata } from "next";
import { getFlightBookingForOwner } from "@/lib/flights/booking-flow";
import { getSessionUser } from "@/lib/auth/guards";
import BookingShell from "@/components/flights/BookingShell";
import { CheckoutSkeleton } from "@/components/flights/CheckoutSkeleton";
import FareRules from "@/components/flights/FareRules";
import PassengersForm from "@/components/flights/PassengersForm";
import { paxSlots } from "@/components/flights/pax";

export const metadata: Metadata = { title: "Passenger details · Tofiza", robots: { index: false } };

export default function PassengersPage({ params }: { params: Promise<{ ref: string }> }) {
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

  // Only a draft (or details being edited) belongs here; anything further along goes to its own step.
  if (booking.status === "held" || booking.status === "awaiting_payment") redirect(`/book/flight/${booking.ref}/payment`);
  if (booking.status !== "draft" && booking.status !== "details_complete") redirect(`/book/flight/${booking.ref}/confirmation`);

  const user = await getSessionUser();
  const slots = paxSlots(booking.searchRequest);
  const needsAccept = booking.priceChange?.acceptanceRequired ? booking.priceChange : null;

  return (
    <BookingShell booking={booking} step={0}>
      <div className="space-y-4">
        <div>
          <h1 className="font-bold text-slate-900 text-xl">Who is travelling?</h1>
          <p className="text-sm text-slate-500 mt-1">
            Enter every passenger exactly as on their {booking.offer.domestic ? "ID" : "passport"}.
          </p>
        </div>

        {!user && (
          <div className="rounded-xl bg-brand-50 border border-brand-200 px-4 py-3 text-sm text-brand-900">
            <Link href={`/auth/login?callbackUrl=/book/flight/${booking.ref}/passengers`} className="font-semibold underline">
              Sign in
            </Link>{" "}
            to keep this booking in your account — or carry on as a guest.
          </div>
        )}

        <PassengersForm
          bookingRef={booking.ref}
          slots={slots}
          domestic={booking.offer.domestic}
          initialPax={booking.passengers.map((p) => ({
            title: p.title,
            firstName: p.firstName,
            lastName: p.lastName,
            gender: p.gender,
            dateOfBirth: p.dateOfBirth,
            nationality: p.nationality,
            documentExpiry: p.document?.expiry,
            documentCountry: p.document?.issuingCountry,
            frequentFlyerNumber: p.frequentFlyerNumber,
          }))}
          initialContact={{ ...(booking.contact ?? {}), email: booking.contact?.email ?? user?.email ?? "" }}
          priceChange={needsAccept ? { from: needsAccept.from, to: needsAccept.to } : null}
        />

        <Suspense fallback={<div className="h-28 bg-white border border-slate-200 rounded-2xl animate-pulse" aria-hidden="true" />}>
          <FareRules bookingRef={booking.ref} />
        </Suspense>
      </div>
    </BookingShell>
  );
}
