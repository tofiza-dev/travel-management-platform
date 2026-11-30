import { Suspense } from "react";
import type { Metadata } from "next";
import FlightSearchResults from "@/components/flights/FlightSearchResults";
import SearchSummary from "@/components/flights/SearchSummary";
import { FlightCardSkeleton } from "@/components/ui/Skeleton";
import { parseSearchParams } from "@/lib/flights/search";

export const metadata: Metadata = {
  title: "Flight search · Tofiza",
  robots: { index: false },
};

type SP = Record<string, string | string[] | undefined>;

export default function FlightSearchPage({ searchParams }: { searchParams: Promise<SP> }) {
  return (
    <main className="min-h-screen bg-slate-50 pt-16">
      {/* searchParams is request-time data, so everything that reads it streams. */}
      <Suspense fallback={<><div className="bg-brand-700 h-17" /><ResultsSkeleton /></>}>
        <Body searchParams={searchParams} />
      </Suspense>
    </main>
  );
}

async function Body({ searchParams }: { searchParams: Promise<SP> }) {
  const sp = await searchParams;
  const flat: Record<string, string> = {};
  for (const [k, v] of Object.entries(sp)) {
    const s = Array.isArray(v) ? v[0] : v;
    if (typeof s === "string") flat[k] = s;
  }

  const parsed = parseSearchParams(sp);
  if (!parsed.ok) {
    return (
      <SearchSummary params={flat} errors={parsed.errors} />
    );
  }

  const href = `/flights/search?${new URLSearchParams(flat)}`;
  return (
    <>
      <SearchSummary request={parsed.value} params={flat} />
      <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-6 sm:py-8">
        <Suspense fallback={<ResultsSkeleton inner />}>
          <FlightSearchResults request={parsed.value} searchHref={href} />
        </Suspense>
      </div>
    </>
  );
}

function ResultsSkeleton({ inner = false }: { inner?: boolean }) {
  const body = (
    <div className="lg:flex lg:gap-6" role="status" aria-label="Searching for flights">
      <div className="hidden lg:block w-64 shrink-0">
        <div className="h-96 bg-white rounded-2xl border border-slate-200 animate-pulse" />
      </div>
      <div className="flex-1 space-y-4">
        <p className="text-sm text-slate-500">Searching airlines for the best fares…</p>
        {Array.from({ length: 4 }).map((_, i) => (
          <FlightCardSkeleton key={i} />
        ))}
      </div>
    </div>
  );
  return inner ? body : <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-8">{body}</div>;
}
