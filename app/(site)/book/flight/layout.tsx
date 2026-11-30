import { Suspense } from "react";
import { canUseFlights } from "@/lib/flights/access";
import FlightsComingSoon from "@/components/flights/FlightsComingSoon";

/**
 * Same gate as /flights: when the visitor may not use flights, none of the
 * booking pages mount. `canUseFlights()` can read the session, so it runs
 * inside <Suspense> (cacheComponents). Every flight server action checks it
 * again — this layout is not the only line of defence.
 */
export default function FlightBookLayout({ children }: { children: React.ReactNode }) {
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
