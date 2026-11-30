import Link from "next/link";


/** Centered message used when a booking is in a state the current step cannot handle. */
export function Notice({
  title, children, actions,
}: {
  title: string;
  children: React.ReactNode;
  actions?: React.ReactNode;
}) {
  return (
    <main className="min-h-screen bg-slate-50 pt-16 flex items-center justify-center p-6">
      <div className="max-w-md text-center">
        <h1 className="text-xl font-bold text-slate-900 mb-2">{title}</h1>
        <div className="text-slate-500 text-sm mb-6 space-y-2">{children}</div>
        <div className="flex items-center justify-center gap-3 flex-wrap">
          {actions ?? (
            <Link
              href="/flights/search"
              className="bg-secondary-500 hover:bg-secondary-600 text-white text-sm font-semibold px-5 py-2.5 rounded-xl transition-colors"
            >
              Search flights
            </Link>
          )}
        </div>
      </div>
    </main>
  );
}
