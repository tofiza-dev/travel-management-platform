"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { Loader2, Mail } from "lucide-react";

const POLL_MS = 4000;
const GIVE_UP_MS = 60_000;

/**
 * Shown while the ticket is being issued. Re-reads OUR booking every few
 * seconds (never the supplier) for about a minute; after that it stops and
 * promises an email instead of spinning forever.
 */
export default function TicketingProgress({ bookingRef }: { bookingRef: string }) {
  const router = useRouter();
  const [waited, setWaited] = useState(0);
  const gaveUp = waited >= GIVE_UP_MS;

  useEffect(() => {
    if (gaveUp) return;
    const id = setInterval(() => {
      setWaited((w) => w + POLL_MS);
      router.refresh();
    }, POLL_MS);
    return () => clearInterval(id);
  }, [gaveUp, router]);

  if (gaveUp) {
    return (
      <div className="text-center">
        <div className="inline-flex items-center justify-center w-20 h-20 rounded-full mb-5 bg-amber-100">
          <Mail size={36} className="text-amber-500" aria-hidden="true" />
        </div>
        <h1 className="text-2xl sm:text-3xl font-bold text-slate-900 mb-2">Your ticket is taking a little longer</h1>
        <p className="text-slate-600 max-w-md mx-auto">
          Your payment is safe and we are still issuing the ticket. We&apos;ll email it to you as soon as it is ready.
          Keep reference <strong>{bookingRef}</strong> handy if you need to contact us.
        </p>
        <button
          type="button"
          onClick={() => router.refresh()}
          className="mt-5 text-sm font-semibold text-brand-600 hover:text-brand-700 underline"
        >
          Check again
        </button>
      </div>
    );
  }

  return (
    <div className="text-center" role="status" aria-live="polite">
      <div className="inline-flex items-center justify-center w-20 h-20 rounded-full mb-5 bg-brand-50">
        <Loader2 size={36} className="text-brand-500 animate-spin" aria-hidden="true" />
      </div>
      <h1 className="text-2xl sm:text-3xl font-bold text-slate-900 mb-2">Issuing your ticket…</h1>
      <p className="text-slate-600 max-w-md mx-auto">
        Payment received. We are getting your e-ticket from the airline — this usually takes under a minute.
        Please keep this page open.
      </p>
    </div>
  );
}
