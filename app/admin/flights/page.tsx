import { Suspense } from "react";
import Link from "next/link";
import { Plane, AlertTriangle, Search } from "lucide-react";
import { PageHeader, Card, EmptyState, StatusPill, TableWrap, Th, Td } from "@/components/admin/Shell";
import { requirePlatform } from "@/lib/auth/guards";
import { formatCurrency, formatDateTime } from "@/lib/utils/formatters";
import { FLIGHT_TABS, loadFlightList, parseTab, PAGE_SIZE } from "./_data";
import { ATTENTION_LABELS, ageOf, fmtLocal } from "./_format";

type Params = Promise<{ tab?: string; q?: string; page?: string }>;

export default function AdminFlightsPage({ searchParams }: { searchParams: Params }) {
  return (
    <>
      <PageHeader
        title="Flights"
        subtitle="Every flight booking, and anything stuck between payment and a ticket."
      />
      <Suspense fallback={<div className="h-64 bg-white rounded-2xl border border-slate-200 animate-pulse" />}>
        <Body searchParams={searchParams} />
      </Suspense>
    </>
  );
}

function href(tab: string, q: string, page = 1) {
  const sp = new URLSearchParams();
  if (tab !== "all") sp.set("tab", tab);
  if (q) sp.set("q", q);
  if (page > 1) sp.set("page", String(page));
  const s = sp.toString();
  return s ? `/admin/flights?${s}` : "/admin/flights";
}

async function Body({ searchParams }: { searchParams: Params }) {
  const admin = await requirePlatform();
  const sp = await searchParams;
  const tab = parseTab(sp.tab);
  const q = (sp.q ?? "").trim().slice(0, 60);
  const showMoney = admin.platformRole === "super_admin" || admin.platformRole === "finance";

  const { rows, total, page, pages } = await loadFlightList({
    tab,
    q,
    page: Math.max(1, Number.parseInt(sp.page ?? "1", 10) || 1),
  });
  const attentionCount = rows.filter((r) => r.attention || r.status === "refund_due").length;

  return (
    <div className="space-y-4">
      <div className="flex flex-col lg:flex-row lg:items-center lg:justify-between gap-3">
        <nav className="flex flex-wrap gap-1.5">
          {FLIGHT_TABS.map((t) => {
            const active = t.value === tab;
            return (
              <Link
                key={t.value}
                href={href(t.value, q)}
                aria-current={active ? "page" : undefined}
                className={`inline-flex items-center px-3 py-2 rounded-xl text-sm font-semibold transition-colors ${
                  active
                    ? "bg-secondary-500 text-white"
                    : "bg-white border border-slate-200 text-slate-600 hover:border-secondary-300"
                }`}
              >
                {t.label}
              </Link>
            );
          })}
        </nav>
        <form action="/admin/flights" className="flex gap-2">
          {tab !== "all" && <input type="hidden" name="tab" value={tab} />}
          <div className="relative">
            <Search size={14} className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" aria-hidden="true" />
            <input
              name="q"
              defaultValue={q}
              placeholder="Ref, PNR, surname, email"
              aria-label="Search flight bookings"
              className="w-64 max-w-full border border-slate-200 rounded-xl pl-9 pr-3 py-2 text-sm bg-white outline-none focus:border-brand-500 focus:ring-2 focus:ring-brand-100"
            />
          </div>
          <button type="submit" className="px-4 py-2 rounded-xl text-sm font-semibold bg-white border border-slate-200 text-slate-700 hover:border-slate-300">
            Search
          </button>
        </form>
      </div>

      {tab === "attention" && attentionCount > 0 && (
        <div className="rounded-2xl bg-amber-50 border border-amber-200 px-5 py-4 flex gap-3">
          <AlertTriangle size={18} className="text-amber-600 shrink-0 mt-0.5" aria-hidden="true" />
          <p className="text-sm text-amber-800">
            These bookings were flagged by ticketing or the sweeper, or money is owed back. Open one to see what
            happened and what you can do.
          </p>
        </div>
      )}

      <Card>
        {rows.length === 0 ? (
          <EmptyState
            icon={Plane}
            title={q ? "No matches" : "No flight bookings"}
            description={q ? `Nothing matches “${q}” in this view.` : "Nothing here yet."}
          />
        ) : (
          <TableWrap>
            <thead>
              <tr className="border-b border-slate-100">
                <Th>Booking</Th>
                <Th>Route</Th>
                <Th>Pax</Th>
                <Th>Status</Th>
                <Th align="right">{showMoney ? "Customer total" : "Total"}</Th>
                {showMoney && <Th align="right">Supplier / markup</Th>}
                <Th>PNR</Th>
                <Th>Attention</Th>
                <Th align="right">Created</Th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-50">
              {rows.map((r) => (
                <tr key={r.id} className="hover:bg-slate-50/60">
                  <Td>
                    <Link href={`/admin/flights/${r.id}`} className="font-mono text-xs font-semibold text-brand-700 hover:underline">
                      {r.ref}
                    </Link>
                    {r.lead && <span className="block text-[11px] text-slate-500">{r.lead}</span>}
                    {r.email && <span className="block text-[11px] text-slate-400 break-all">{r.email}</span>}
                  </Td>
                  <Td>
                    <span className="font-semibold text-slate-900 whitespace-nowrap">{r.route}</span>
                    <span className="block text-[11px] text-slate-500 whitespace-nowrap">{fmtLocal(r.departure)}</span>
                  </Td>
                  <Td className="tabular-nums">{r.passengers}</Td>
                  <Td><StatusPill status={r.status} /></Td>
                  <Td align="right" className="tabular-nums font-semibold text-slate-900 whitespace-nowrap">
                    {formatCurrency(r.total)}
                  </Td>
                  {showMoney && (
                    <Td align="right" className="tabular-nums text-xs text-slate-600 whitespace-nowrap">
                      {formatCurrency(r.supplierTotal)}
                      <span className={`block ${r.markup >= 0 ? "text-emerald-600" : "text-rose-600"}`}>
                        {r.markup >= 0 ? "+" : ""}{formatCurrency(r.markup)}
                      </span>
                    </Td>
                  )}
                  <Td className="font-mono text-xs text-slate-700">{r.pnr ?? "—"}</Td>
                  <Td>
                    {r.attention ? (
                      <>
                        <span className="text-xs font-semibold text-rose-600">
                          {ATTENTION_LABELS[r.attention.reason] ?? r.attention.reason}
                        </span>
                        <span className="block text-[11px] text-slate-400">{ageOf(r.attention.since)} ago</span>
                      </>
                    ) : r.status === "refund_due" ? (
                      <span className="text-xs font-semibold text-rose-600">Refund due</span>
                    ) : (
                      <span className="text-slate-300">—</span>
                    )}
                  </Td>
                  <Td align="right" className="text-[11px] text-slate-500 whitespace-nowrap">
                    {formatDateTime(r.createdAt)}
                  </Td>
                </tr>
              ))}
            </tbody>
          </TableWrap>
        )}
      </Card>

      {pages > 1 && (
        <div className="flex items-center justify-between text-sm text-slate-500">
          <span>
            {(page - 1) * PAGE_SIZE + 1}–{Math.min(page * PAGE_SIZE, total)} of {total}
          </span>
          <div className="flex gap-2">
            {page > 1 && (
              <Link href={href(tab, q, page - 1)} className="px-3 py-1.5 rounded-xl bg-white border border-slate-200 font-semibold hover:border-slate-300">
                Previous
              </Link>
            )}
            {page < pages && (
              <Link href={href(tab, q, page + 1)} className="px-3 py-1.5 rounded-xl bg-white border border-slate-200 font-semibold hover:border-slate-300">
                Next
              </Link>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
