"use client";

import { useActionState } from "react";
import { AlertCircle, Loader2 } from "lucide-react";
import { startFlightBookingAction } from "@/lib/actions/flight-booking";
import { idleState } from "@/lib/actions/_result";

/** "Select" for one fare: reprices server-side, then redirects to the passenger form. */
export default function SelectOfferForm({ offerId, searchHref }: { offerId: string; searchHref: string }) {
  const [state, action, pending] = useActionState(startFlightBookingAction, idleState);
  const code = !state.ok ? state.fieldErrors?.code?.[0] : undefined;
  const stale = code === "search_expired";

  return (
    <form action={action} className="w-full">
      <input type="hidden" name="offerId" value={offerId} />
      <button
        type="submit"
        disabled={pending}
        className="w-full flex items-center justify-center gap-2 px-5 py-2.5 bg-secondary-500 hover:bg-secondary-600 disabled:opacity-70 text-white text-sm font-bold rounded-xl transition-colors"
      >
        {pending && <Loader2 size={14} className="animate-spin" aria-hidden="true" />}
        {pending ? "Checking fare…" : "Select"}
      </button>
      {!state.ok && state.message && (
        <p role="alert" className="mt-2 flex items-start gap-1.5 text-xs text-red-600 text-left">
          <AlertCircle size={13} className="shrink-0 mt-0.5" aria-hidden="true" />
          <span>
            {stale ? "Fares refreshed — " : `${state.message} `}
            {(stale || code === "unavailable") && (
              <a href={searchHref} className="font-semibold underline">search again</a>
            )}
          </span>
        </p>
      )}
    </form>
  );
}

