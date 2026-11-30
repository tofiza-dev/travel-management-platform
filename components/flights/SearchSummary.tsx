import { ArrowRight, Calendar, Plane, Users } from "lucide-react";
import { CABIN_CLASSES, type FlightSearchRequest } from "@/lib/flights/types";
import FlightSearchForm from "@/components/home/FlightSearchForm";
import { fmtDay, paxLabel } from "./format";

/**
 * Brand-coloured summary bar at the top of the results page, with the search
 * form prefilled behind a "Modify search" disclosure (open when the search was
 * invalid, so the visitor can fix it right there).
 */
export default function SearchSummary({
  request, params, errors,
}: {
  request?: FlightSearchRequest;
  params: Record<string, string>;
  errors?: string[];
}) {
  return (
    <div className="bg-brand-700 text-white">
      <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-4">
        <details open={Boolean(errors?.length)} className="group">
          <summary className="list-none [&::-webkit-details-marker]:hidden flex flex-wrap items-center gap-3 text-sm font-medium cursor-pointer">
            {request ? (
              <>
                <div className="flex flex-wrap items-center gap-2">
                  {request.routes.map((r, i) => (
                    <span key={i} className="flex items-center gap-2 bg-brand-800 rounded-xl px-3 py-2">
                      <span className="font-bold">{r.origin}</span>
                      <ArrowRight size={13} className="text-brand-300" aria-hidden="true" />
                      <span className="font-bold">{r.destination}</span>
                      <span className="text-brand-200 text-xs font-normal flex items-center gap-1">
                        <Calendar size={12} aria-hidden="true" /> {fmtDay(`${r.departureDate}T00:00:00`)}
                      </span>
                    </span>
                  ))}
                </div>
                <span className="flex items-center gap-1.5 text-brand-200">
                  <Users size={14} aria-hidden="true" /> {paxLabel(request)}
                </span>
                <span className="flex items-center gap-1.5 text-brand-200">
                  <Plane size={14} aria-hidden="true" /> {CABIN_CLASSES[request.cabinClass]}
                </span>
              </>
            ) : (
              <span className="font-semibold">Search flights</span>
            )}
            <span className="ml-auto text-xs text-brand-200 hover:text-white underline group-open:hidden">Modify search</span>
            <span className="ml-auto text-xs text-brand-200 hover:text-white underline hidden group-open:inline">Close</span>
          </summary>

          <div className="mt-4 bg-white text-slate-900 rounded-2xl shadow-xl">
            {errors && errors.length > 0 && (
              <ul role="alert" className="mx-5 sm:mx-6 mt-5 rounded-xl bg-red-50 border border-red-200 px-4 py-3 text-sm text-red-700 space-y-1 list-disc list-inside">
                {errors.map((e) => <li key={e}>{e}</li>)}
              </ul>
            )}
            <FlightSearchForm initialParams={params} />
          </div>
        </details>
      </div>
    </div>
  );
}
