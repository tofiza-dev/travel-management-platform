import { FileText } from "lucide-react";
import { getFareRulesForOwner } from "@/lib/flights/booking-flow";

/** Penalty rules first (that is what customers look for), then the rest, each collapsed. */
export function sortRules<T extends { type: string }>(rules: T[]): T[] {
  const rank = (r: T) => (/penalt|cancel|refund|change/i.test(r.type) ? 0 : 1);
  return [...rules].sort((a, b) => rank(a) - rank(b));
}

/** Streams in after the form: the supplier is asked for the rules again, they are never stored. */
export default async function FareRules({ bookingRef }: { bookingRef: string }) {
  let rules: { type: string; text: string }[] = [];
  try {
    rules = await getFareRulesForOwner(bookingRef);
  } catch {
    rules = [];
  }
  return (
    <section className="bg-white rounded-2xl border border-slate-200 p-6">
      <h2 className="font-bold text-slate-900 flex items-center gap-2">
        <FileText size={17} className="text-brand-500" aria-hidden="true" /> Fare rules
      </h2>
      {rules.length === 0 ? (
        <p className="text-sm text-slate-500 mt-2">
          The airline&apos;s fare rules could not be loaded right now. Changes and cancellations follow the
          airline&apos;s conditions for this fare — contact us before booking if you need them.
        </p>
      ) : (
        <div className="mt-3 divide-y divide-slate-100 border border-slate-200 rounded-xl">
          {sortRules(rules).map((r, i) => (
            <details key={`${r.type}-${i}`} className="group" open={false}>
              <summary className="cursor-pointer select-none px-4 py-3 text-sm font-semibold text-slate-800 flex items-center justify-between list-none [&::-webkit-details-marker]:hidden">
                {r.type}
                <span className="text-xs font-normal text-brand-600 group-open:hidden">Show</span>
                <span className="text-xs font-normal text-brand-600 hidden group-open:inline">Hide</span>
              </summary>
              <pre className="whitespace-pre-wrap font-mono text-xs text-slate-600 px-4 pb-4 -mt-1">{r.text}</pre>
            </details>
          ))}
        </div>
      )}
    </section>
  );
}
