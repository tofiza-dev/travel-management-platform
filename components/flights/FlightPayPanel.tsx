"use client";

import Link from "next/link";
import { useActionState, useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { AlertCircle, Loader2, Lock } from "lucide-react";
import { cancelFlightAction, holdAndPayAction } from "@/lib/actions/flight-booking";
import { idleState, type ActionState } from "@/lib/actions/_result";
import { formatCurrency } from "@/lib/utils/formatters";

const payIdle: ActionState<{ gatewayUrl: string }> = { ok: true };

/** Pay button (holds the seats, then opens the gateway) plus the cancel link. */
export default function FlightPayPanel({
  bookingRef, amount, canCancel, paymentReady, initialError,
}: {
  bookingRef: string;
  amount: number;
  canCancel: boolean;
  paymentReady: boolean;
  /** Message the gateway callback put in `?error=` */
  initialError?: string;
}) {
  const [state, action, pending] = useActionState(holdAndPayAction, payIdle);
  const gatewayUrl = state.ok ? state.data?.gatewayUrl : undefined;

  // The gateway URL is created server-side; the browser only follows it.
  useEffect(() => {
    if (gatewayUrl) window.location.assign(gatewayUrl);
  }, [gatewayUrl]);

  const code = !state.ok ? state.fieldErrors?.code?.[0] : undefined;
  const busy = pending || Boolean(gatewayUrl);

  return (
    <div>
      {initialError && state.ok && !gatewayUrl && (
        <div role="alert" className="mb-4 rounded-xl bg-rose-50 border border-rose-200 px-4 py-3 text-sm text-rose-800">
          <p className="font-semibold text-rose-900">Payment did not complete</p>
          <p className="mt-0.5">{initialError} Your seats stay held until the timer runs out — you can try again.</p>
        </div>
      )}

      {!state.ok && (
        <PayError code={code} message={state.message} bookingRef={bookingRef} />
      )}

      {paymentReady ? (
        <form action={action}>
          <input type="hidden" name="ref" value={bookingRef} />
          <button
            type="submit"
            disabled={busy || code === "outcome_unknown"}
            className="w-full flex items-center justify-center gap-2 bg-secondary-500 hover:bg-secondary-600 text-white font-bold py-4 rounded-xl transition-colors disabled:opacity-70"
          >
            {busy ? <Loader2 size={16} className="animate-spin" aria-hidden="true" /> : <Lock size={15} aria-hidden="true" />}
            {gatewayUrl ? "Taking you to the gateway…" : pending ? "Holding your seats…" : `Pay ${formatCurrency(amount)}`}
          </button>
        </form>
      ) : (
        <div className="rounded-xl bg-amber-50 border border-amber-200 px-4 py-3 text-sm text-amber-900">
          <p className="font-semibold">Online payment is not switched on yet</p>
          <p className="mt-0.5">
            Your booking reference is <strong>{bookingRef}</strong>. Contact our ticketing desk to complete this booking.
          </p>
        </div>
      )}

      {canCancel && !busy && <CancelFlight bookingRef={bookingRef} />}
    </div>
  );
}

function PayError({ code, message, bookingRef }: { code?: string; message: string; bookingRef: string }) {
  let body: React.ReactNode = message;
  let action: React.ReactNode = null;
  switch (code) {
    case "outcome_unknown":
      body = (
        <>
          We&apos;re checking this booking with the airline and can&apos;t say yet whether it went through.{" "}
          <strong>Please do not pay again</strong> — contact support with reference <strong>{bookingRef}</strong>.
        </>
      );
      break;
    case "price_changed":
      action = <Link href={`/book/flight/${bookingRef}/passengers`} className="font-semibold underline">Review the new price</Link>;
      break;
    case "window_expired":
    case "deadline_too_close":
    case "search_expired":
    case "unavailable":
      action = <Link href="/flights/search" className="font-semibold underline">Search again</Link>;
      break;
  }
  return (
    <div role="alert" className="mb-4 rounded-xl bg-rose-50 border border-rose-200 px-4 py-3 text-sm text-rose-800 flex gap-2.5">
      <AlertCircle size={16} className="shrink-0 mt-0.5" aria-hidden="true" />
      <p>{body} {action}</p>
    </div>
  );
}

function CancelFlight({ bookingRef }: { bookingRef: string }) {
  const router = useRouter();
  const [confirming, setConfirming] = useState(false);
  const [state, action, pending] = useActionState(cancelFlightAction, idleState);

  useEffect(() => {
    if (state.ok && state.message) router.replace(`/book/flight/${bookingRef}/confirmation`);
  }, [state, router, bookingRef]);

  return (
    <div className="mt-4 text-center">
      {!confirming ? (
        <button type="button" onClick={() => setConfirming(true)} className="text-sm text-slate-500 hover:text-rose-600 underline">
          Cancel this booking
        </button>
      ) : (
        <form action={action} className="rounded-xl border border-slate-200 bg-slate-50 px-4 py-3 text-sm">
          <input type="hidden" name="ref" value={bookingRef} />
          <p className="text-slate-700">Release the held seats and cancel this booking?</p>
          {!state.ok && <p role="alert" className="mt-1 text-xs text-rose-600">{state.message}</p>}
          <div className="mt-3 flex justify-center gap-3">
            <button type="button" onClick={() => setConfirming(false)} className="px-4 py-2 rounded-lg border border-slate-200 text-slate-700 font-medium">
              Keep booking
            </button>
            <button type="submit" disabled={pending} className="px-4 py-2 rounded-lg bg-rose-600 hover:bg-rose-700 text-white font-semibold disabled:opacity-70">
              {pending ? "Cancelling…" : "Yes, cancel"}
            </button>
          </div>
        </form>
      )}
    </div>
  );
}
