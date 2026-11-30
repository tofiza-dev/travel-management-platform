import Link from "next/link";
import { AlertTriangle, Plane } from "lucide-react";
import { runSearch } from "@/lib/flights/search";
import { SupplierError, type FlightSearchRequest } from "@/lib/flights/types";
import FlightResultsList from "./FlightResultsList";
import { toPublicOffer } from "./format";

/**
 * Runs the search (one supplier call at most; cached for a few minutes) and
 * hands the offers to the client list for sorting / filtering. Streams behind a
 * Suspense boundary in the page. Offers are stripped of supplier figures here —
 * the browser only ever sees our own totals.
 */
export default async function FlightSearchResults({
  request, searchHref,
}: {
  request: FlightSearchRequest;
  searchHref: string;
}) {
  let result;
  try {
    result = await runSearch(request);
  } catch (error) {
    return <SearchUnavailable error={error} href={searchHref} />;
  }

  return (
    <FlightResultsList
      offers={result.offers.map(toPublicOffer)}
      filters={result.filters}
      request={result.request}
      searchHref={searchHref}
    />
  );
}

function describe(error: unknown): { title: string; body: string; retry: boolean } {
  if (error instanceof SupplierError) {
    switch (error.code) {
      case "not_configured":
        return { title: "Flight search is not available right now", body: "Online flight search is being set up. Please try again later or call our ticketing desk.", retry: false };
      case "rate_limited":
        return { title: "Lots of people are searching", body: "The airline system asked us to slow down. Wait a few seconds and try again.", retry: true };
      case "timeout":
        return { title: "The airline system took too long to answer", body: "Nothing has been booked. Please try the search again.", retry: true };
      case "upstream":
        return { title: "The airline system is not responding", body: "This is on the supplier's side and usually clears up within a few minutes.", retry: true };
      case "invalid_request":
        return { title: "We could not search that route", body: "Check the airports and dates, then try again.", retry: false };
    }
  }
  console.error("[flights] search failed:", error instanceof Error ? error.message : error);
  return { title: "Something went wrong with the search", body: "Please try again in a moment.", retry: true };
}

function SearchUnavailable({ error, href }: { error: unknown; href: string }) {
  const d = describe(error);
  return (
    <div role="alert" className="max-w-xl mx-auto text-center py-16 px-4">
      <div className="w-14 h-14 rounded-full bg-amber-100 flex items-center justify-center mx-auto mb-4">
        <AlertTriangle size={26} className="text-amber-600" aria-hidden="true" />
      </div>
      <h1 className="font-bold text-slate-900 text-xl">{d.title}</h1>
      <p className="text-slate-500 text-sm mt-2">{d.body}</p>
      <div className="mt-6 flex items-center justify-center gap-3">
        {d.retry && (
          <a href={href} className="inline-flex items-center gap-2 px-5 py-2.5 bg-brand-600 hover:bg-brand-700 text-white text-sm font-semibold rounded-xl">
            <Plane size={15} aria-hidden="true" /> Try again
          </a>
        )}
        <Link href="/" className="px-5 py-2.5 border border-slate-200 hover:border-slate-300 text-slate-700 text-sm font-semibold rounded-xl">
          Back to home
        </Link>
      </div>
    </div>
  );
}
