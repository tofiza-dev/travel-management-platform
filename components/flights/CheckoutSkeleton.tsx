export function CheckoutSkeleton() {
  return (
    <main className="min-h-screen bg-slate-50 pt-16" aria-hidden="true">
      <div className="max-w-5xl mx-auto px-4 sm:px-6 lg:px-8 py-8 grid grid-cols-1 lg:grid-cols-3 gap-6">
        <div className="lg:col-span-2 h-96 bg-white border border-slate-200 rounded-2xl animate-pulse" />
        <div className="h-96 bg-white border border-slate-200 rounded-2xl animate-pulse" />
      </div>
    </main>
  );
}
