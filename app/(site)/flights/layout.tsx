import { Suspense } from "react";
import type { Metadata } from "next";
import { canUseFlights } from "@/lib/flights/access";
import FlightsComingSoon from "@/components/flights/FlightsComingSoon";

export const metadata: Metadata = {
  title: "Flights · Tofiza",
  description:
    "Search and book domestic and international flights online with Tofiza, or let our ticketing desk book them for you.",
};

/**
 * Gate for every /flights route, nested ones included.
 *
 * Not rendering `children` is what makes this a gate rather than a banner: the
 * flight pages underneath never mount, so they cannot be reached by URL, by a
 * bookmark, or from a search result while flights are off. The decision comes
 * from `canUseFlights()` (NEXT_PUBLIC_FLIGHTS_MODE: on = everyone, staff =
 * signed-in platform users, off = nobody), the same check every flight server
 * action makes. It may read the session, so under `cacheComponents` it has to
 * run inside <Suspense> — the layout itself stays a static shell.
 */
export default function FlightsLayout({ children }: { children: React.ReactNode }) {
  return (
    <Suspense fallback={<div className="min-h-screen bg-slate-50" aria-hidden="true" />}>
      <Gate>{children}</Gate>
    </Suspense>
  );
}

async function Gate({ children }: { children: React.ReactNode }) {
  if (!(await canUseFlights())) return <FlightsComingSoon />;
  return <>{children}</>;
}
