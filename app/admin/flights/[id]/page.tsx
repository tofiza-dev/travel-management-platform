import { Suspense } from "react";
import { notFound } from "next/navigation";
import { AlertTriangle } from "lucide-react";
import { PageHeader, Card, StatusPill, TableWrap, Th, Td } from "@/components/admin/Shell";
import { requirePlatform } from "@/lib/auth/guards";
import { getFlightBookingForAdmin } from "@/lib/flights/booking-flow";
import { CABIN_CLASSES } from "@/lib/flights/types";
import { formatCurrency, formatDateTime } from "@/lib/utils/formatters";
import { ATTENTION_LABELS, ageOf, fmtDuration, fmtLocal } from "../_format";
import ActionPanel, { type ActionFlags } from "./ActionPanel";
import CopyRef from "./CopyRef";

export default function AdminFlightDetailPage({ params }: { params: Promise<{ id: string }> }) {
  return (
    <Suspense fallback={<div className="h-96 bg-white rounded-2xl border border-slate-200 animate-pulse" />}>
      <Body params={params} />
    </Suspense>
  );
}

const dt = (v: unknown) => (v ? formatDateTime(String(v)) : "—");

function KV({ k, children }: { k: string; children: React.ReactNode }) {
  return (
    <div className="flex items-start justify-between gap-4 py-1.5 text-sm">
      <dt className="text-slate-500 shrink-0">{k}</dt>
      <dd className="text-slate-900 text-right min-w-0 break-words">{children}</dd>
    </div>
  );
}

async function Body({ params }: { params: Promise<{ id: string }> }) {
  const admin = await requirePlatform();
  const { id } = await params;
  const data = await getFlightBookingForAdmin(id);
  if (!data) notFound();
  const { booking: b, payments, callLogs } = data;

  const isFinance = admin.platformRole === "super_admin" || admin.platformRole === "finance";
  const isStaffRole = admin.platformRole === "super_admin" || admin.platformRole === "ops" || admin.platformRole === "support";

  const successPay = payments.find((p) => p.status === "success");
  const refundedSoFar = successPay ? successPay.refunds.reduce((s, r) => s + r.amount, 0) : 0;
  const refundable = successPay ? successPay.amount - refundedSoFar : 0;
  const hasPnr = Boolean(b.supplier.pnr);

  const flags: ActionFlags = {
    refreshPnr: isStaffRole && hasPnr && ["held", "paid", "ticketing", "ticketed"].includes(b.status),
    reconcile: isStaffRole && b.status === "ticketing",
    retry: isStaffRole && Boolean(b.needsAttention) && ["paid", "ticketing"].includes(b.status),
    cancelHold: isStaffRole && ["details_complete", "held", "awaiting_payment"].includes(b.status),
    resolve: isStaffRole && Boolean(b.needsAttention),
    refund:
      isFinance && refundable > 0 && ["paid", "ticketing", "ticketed", "cancelled", "expired", "refund_due"].includes(b.status)
        ? { remaining: refundable }
        : null,
  };

  const lead = b.passengers[0];
  const legs = b.offer.legs;
  const cabin = CABIN_CLASSES[b.searchRequest.cabinClass] ?? "";

  return (
    <>
      <PageHeader
        title={b.ref}
        subtitle={`${legs.map((l) => `${l.from} → ${l.to}`).join(" · ")}${lead ? ` · ${lead.firstName} ${lead.lastName}` : ""}`}
        breadcrumb={[{ label: "Flights", href: "/admin/flights" }, { label: b.ref }]}
        action={<StatusPill status={b.status} />}
      />

      <div className="space-y-6">
        {(b.needsAttention || b.status === "refund_due") && (
          <div className="rounded-2xl bg-rose-50 border border-rose-200 px-5 py-4 flex gap-3">
            <AlertTriangle size={18} className="text-rose-600 shrink-0 mt-0.5" aria-hidden="true" />
            <div className="min-w-0">
              {b.needsAttention ? (
                <>
                  <p className="font-semibold text-rose-900">
                    {ATTENTION_LABELS[b.needsAttention.reason] ?? b.needsAttention.reason}
                    <span className="font-normal text-rose-700">
                      {" "}· since {dt(b.needsAttention.since)} ({ageOf(String(b.needsAttention.since))} ago)
                    </span>
                  </p>
                  {b.needsAttention.note && <p className="text-sm text-rose-800 mt-0.5">{b.needsAttention.note}</p>}
                </>
              ) : (
                <p className="font-semibold text-rose-900">Refund due — the customer paid and no ticket can be issued.</p>
              )}
            </div>
          </div>
        )}

        <div className="grid grid-cols-1 xl:grid-cols-3 gap-6">
          <div className="xl:col-span-2 space-y-6">
            <Card title="Itinerary" description={`${cabin}${b.offer.refundable ? " · refundable fare" : " · non-refundable fare"}${b.supplier.bookable ? "" : " · direct-ticket fare"}`}>
              <div className="space-y-5">
                {legs.map((leg, i) => (
                  <div key={i}>
                    <p className="text-xs font-semibold text-slate-500 mb-2">
                      {legs.length > 1 ? `Leg ${i + 1} · ` : ""}{leg.from} → {leg.to} · {fmtDuration(leg.durationMinutes)} ·{" "}
                      {leg.stops === 0 ? "non-stop" : `${leg.stops} stop${leg.stops > 1 ? "s" : ""}`}
                    </p>
                    <ul className="space-y-2">
                      {leg.segments.map((s, j) => (
                        <li key={j} className="rounded-xl border border-slate-100 px-4 py-3 text-sm">
                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <span className="font-semibold text-slate-900">
                              {s.from} {fmtLocal(s.departure)} → {s.to} {fmtLocal(s.arrival)}
                            </span>
                            <span className="text-xs text-slate-500">
                              {s.airline} · {s.flightNumber} · class {s.bookingClass}
                            </span>
                          </div>
                          <p className="text-[11px] text-slate-400 mt-1">
                            {s.fromAirport}{s.fromTerminal ? ` T${s.fromTerminal}` : ""} → {s.toAirport}
                            {s.toTerminal ? ` T${s.toTerminal}` : ""} · {fmtDuration(s.durationMinutes)}
                            {s.aircraft ? ` · ${s.aircraft}` : ""}
                          </p>
                        </li>
                      ))}
                    </ul>
                  </div>
                ))}
              </div>
            </Card>

            <Card title="Passengers" description="Full document numbers — staff only.">
              {b.passengers.length === 0 ? (
                <p className="text-sm text-slate-500">Passenger details not entered yet.</p>
              ) : (
                <TableWrap>
                  <thead>
                    <tr className="border-b border-slate-100">
                      <Th>Name</Th><Th>Type</Th><Th>DOB</Th><Th>Document</Th><Th>Nat.</Th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-50">
                    {b.passengers.map((p, i) => (
                      <tr key={i}>
                        <Td>
                          <span className="font-semibold text-slate-900">{p.title} {p.firstName} {p.lastName}</span>
                          <span className="block text-[11px] text-slate-400">{p.gender}{p.frequentFlyerNumber ? ` · FF ${p.frequentFlyerNumber}` : ""}</span>
                        </Td>
                        <Td className="text-xs">{p.paxType}</Td>
                        <Td className="text-xs whitespace-nowrap">{fmtLocal(p.dateOfBirth, false)}</Td>
                        <Td className="text-xs">
                          {p.document ? (
                            <>
                              <span className="font-mono">{p.document.number}</span>
                              <span className="block text-[11px] text-slate-400">
                                exp {fmtLocal(p.document.expiry, false)} · {p.document.issuingCountry}
                              </span>
                            </>
                          ) : "—"}
                        </Td>
                        <Td className="text-xs">{p.nationality}</Td>
                      </tr>
                    ))}
                  </tbody>
                </TableWrap>
              )}
              {b.contact && (
                <div className="mt-4 pt-4 border-t border-slate-100 text-sm text-slate-700">
                  <p className="text-[11px] uppercase tracking-wider font-semibold text-slate-400 mb-1">Contact</p>
                  <p>{b.contact.email}</p>
                  <p>{b.contact.phoneCountryCode} {b.contact.phone}{b.contact.city ? ` · ${b.contact.city}` : ""}</p>
                </div>
              )}
            </Card>

            {b.tickets.length > 0 && (
              <Card title="Tickets">
                <ul className="space-y-1.5 text-sm">
                  {b.tickets.map((t, i) => (
                    <li key={i} className="flex flex-wrap justify-between gap-2">
                      <span className="text-slate-900">{t.firstName} {t.lastName} <span className="text-slate-400 text-xs">({t.paxType})</span></span>
                      <span className="font-mono text-xs text-slate-700">{t.ticketNumbers.join(", ") || "—"}</span>
                    </li>
                  ))}
                </ul>
              </Card>
            )}

            <Card title="Payments">
              {payments.length === 0 ? (
                <p className="text-sm text-slate-500">No payment attempts.</p>
              ) : (
                <TableWrap>
                  <thead>
                    <tr className="border-b border-slate-100">
                      <Th>Transaction</Th><Th>Status</Th><Th align="right">Amount</Th><Th>Refunds</Th><Th align="right">When</Th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-50">
                    {payments.map((p) => (
                      <tr key={String(p._id)}>
                        <Td>
                          <span className="font-mono text-[11px]">{p.tranId}</span>
                          {p.bankTranId && <span className="block font-mono text-[10px] text-slate-400">bank {p.bankTranId}</span>}
                        </Td>
                        <Td>
                          <StatusPill status={p.status} />
                          {p.failureReason && <p className="text-[11px] text-slate-400 mt-1 max-w-48">{p.failureReason}</p>}
                        </Td>
                        <Td align="right" className="tabular-nums font-semibold">{formatCurrency(p.amount, p.currency)}</Td>
                        <Td className="text-xs text-slate-600">
                          {p.refunds.length === 0 ? "—" : p.refunds.map((r, i) => (
                            <span key={i} className="block">{formatCurrency(r.amount)} · {r.reason}</span>
                          ))}
                        </Td>
                        <Td align="right" className="text-[11px] text-slate-500 whitespace-nowrap">{dt(p.createdAt)}</Td>
                      </tr>
                    ))}
                  </tbody>
                </TableWrap>
              )}
            </Card>

            <Card title="Supplier calls" description="Latest 100. Bodies are redacted at write time.">
              {callLogs.length === 0 ? (
                <p className="text-sm text-slate-500">No supplier calls logged for this booking.</p>
              ) : (
                <ul className="divide-y divide-slate-100 -my-2">
                  {callLogs.map((c) => (
                    <li key={String(c._id)}>
                      <details className="group py-2">
                        <summary className="flex flex-wrap items-center gap-x-4 gap-y-1 cursor-pointer list-none text-xs">
                          <span className="font-mono font-semibold text-slate-900 w-28 shrink-0">{c.endpoint}</span>
                          <span className={`font-semibold ${c.ok ? "text-emerald-600" : "text-rose-600"}`}>{c.ok ? "OK" : "Failed"}</span>
                          <span className="text-slate-500">code {c.errorCode ?? "—"}</span>
                          <span className="text-slate-500">HTTP {c.httpStatus ?? "—"}</span>
                          <span className="text-slate-500 tabular-nums">{c.durationMs} ms</span>
                          <span className="text-slate-500">apiRef {c.apiRef ?? "—"}</span>
                          <span className="text-slate-400 ml-auto">{dt(c.createdAt)}</span>
                        </summary>
                        {c.message && <p className="text-xs text-rose-700 mt-2">{c.message}</p>}
                        <div className="mt-2 grid grid-cols-1 lg:grid-cols-2 gap-3">
                          <JsonBlock label="Request" value={c.request} />
                          <JsonBlock label="Response" value={c.response} />
                        </div>
                      </details>
                    </li>
                  ))}
                </ul>
              )}
            </Card>
          </div>

          <div className="space-y-6">
            <Card title="Actions">
              <ActionPanel id={String(b._id)} flags={flags} />
            </Card>

            <Card title="Pricing">
              <dl>
                <KV k="Supplier base">{formatCurrency(b.pricing.supplierBase)}</KV>
                <KV k="Supplier taxes">{formatCurrency(b.pricing.supplierTaxes)}</KV>
                <KV k="Supplier total">{formatCurrency(b.pricing.supplierTotal)}</KV>
                <KV k="Markup">
                  {formatCurrency(b.pricing.markup)}
                  <span className="block text-[11px] text-slate-400">
                    {b.pricing.markupRuleId ? <>rule <span className="font-mono">{String(b.pricing.markupRuleId)}</span></> : "no rule matched"}
                  </span>
                </KV>
                {b.pricing.discount > 0 && <KV k="Discount">−{formatCurrency(b.pricing.discount)}</KV>}
                <div className="border-t border-slate-100 mt-1 pt-1">
                  <KV k="Customer total"><span className="font-bold">{formatCurrency(b.pricing.grandTotal)}</span></KV>
                </div>
                {b.pricing.priceChangedFrom != null && (
                  <KV k="Price changed from">{formatCurrency(b.pricing.priceChangedFrom)}</KV>
                )}
                {b.refund && <KV k="Refunded">{formatCurrency(b.refund.amount)} · {dt(b.refund.at)}</KV>}
              </dl>
            </Card>

            <Card title="Supplier references" description="Opaque — never shown to customers.">
              <dl>
                <KV k="PNR"><span className="font-mono">{b.supplier.pnr ?? "—"}</span></KV>
                <KV k="Airline PNRs"><span className="font-mono">{b.supplier.airlinePNRs.join(", ") || "—"}</span></KV>
                <KV k="uniqueTransID"><CopyRef value={b.supplier.uniqueTransID} label="uniqueTransID" /></KV>
                <KV k="itemCodeRef"><CopyRef value={b.supplier.itemCodeRef} label="itemCodeRef" /></KV>
                <KV k="priceCodeRef"><CopyRef value={b.supplier.priceCodeRef} label="priceCodeRef" /></KV>
                <KV k="bookingCodeRef"><CopyRef value={b.supplier.bookingCodeRef} label="bookingCodeRef" /></KV>
                <KV k="ticketCodeRef"><CopyRef value={b.supplier.ticketCodeRef} label="ticketCodeRef" /></KV>
                <KV k="Ticketing deadline">{dt(b.supplier.ticketingDeadline)}</KV>
                <KV k="Our pay-by">{dt(b.holdExpiresAt)}</KV>
                <KV k="Last PNR check">{dt(b.supplier.lastPnrCheckAt)}</KV>
                <KV k="Repriced">{dt(b.supplier.repricedAt)}</KV>
                <KV k="Ticketing attempts">{b.ticketingAttempts}</KV>
                {b.holdIp && <KV k="Hold IP"><span className="font-mono">{b.holdIp}</span></KV>}
                {b.customerId && <KV k="Customer id"><span className="font-mono text-[11px]">{String(b.customerId)}</span></KV>}
              </dl>
            </Card>

            <Card title="Timeline">
              <ol className="space-y-3">
                {[...b.timeline].reverse().map((t, i) => (
                  <li key={i} className="text-sm">
                    <div className="flex items-center justify-between gap-2">
                      {t.status === "note" ? (
                        <span className="text-[11px] font-semibold uppercase tracking-wide text-slate-400">Note</span>
                      ) : (
                        <StatusPill status={t.status} />
                      )}
                      <span className="text-[11px] text-slate-400">{dt(t.at)}</span>
                    </div>
                    {t.note && <p className="text-xs text-slate-600 mt-1 break-words">{t.note}</p>}
                  </li>
                ))}
              </ol>
            </Card>
          </div>
        </div>
      </div>
    </>
  );
}

function JsonBlock({ label, value }: { label: string; value: unknown }) {
  return (
    <div className="min-w-0">
      <p className="text-[11px] uppercase tracking-wider font-semibold text-slate-400 mb-1">{label}</p>
      <pre className="text-[11px] leading-relaxed bg-slate-50 border border-slate-100 rounded-lg p-3 overflow-auto max-h-72 whitespace-pre-wrap break-all">
        {value == null ? "—" : JSON.stringify(value, null, 2)}
      </pre>
    </div>
  );
}
