import { connectDB } from "@/lib/db/connect";
import { FlightBooking, type IFlightBooking } from "@/lib/models/FlightBooking";
import type { AttentionReason, FlightBookingStatus } from "@/lib/flights/types";

/**
 * Admin list loader. Platform staff only — callers must have passed
 * `requirePlatform` first. Lives beside the page (not in lib/flights) because it
 * needs multi-status tabs and the supplier-net/markup columns, which the shared
 * summary loader does not carry.
 */

export const FLIGHT_TABS = [
  { value: "all", label: "All" },
  { value: "attention", label: "Needs attention" },
  { value: "held", label: "Held" },
  { value: "ticketed", label: "Ticketed" },
  { value: "closed", label: "Cancelled & expired" },
  { value: "refunds", label: "Refunds" },
] as const;
export type FlightTab = (typeof FLIGHT_TABS)[number]["value"];

export function parseTab(v: string | undefined): FlightTab {
  return FLIGHT_TABS.some((t) => t.value === v) ? (v as FlightTab) : "all";
}

const TAB_FILTERS: Record<FlightTab, Record<string, unknown>> = {
  all: {},
  attention: { $or: [{ needsAttention: { $ne: null } }, { status: "refund_due" }] },
  held: { status: { $in: ["held", "awaiting_payment", "paid", "ticketing"] } },
  ticketed: { status: "ticketed" },
  closed: { status: { $in: ["cancelled", "expired"] } },
  refunds: { status: { $in: ["refund_due", "refunded"] } },
};

const escapeRegex = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
export const PAGE_SIZE = 25;

export interface FlightListRow {
  id: string;
  ref: string;
  status: FlightBookingStatus;
  route: string;
  departure: string;
  passengers: number;
  lead: string;
  email: string | null;
  total: number;
  supplierTotal: number;
  markup: number;
  pnr: string | null;
  attention: { reason: AttentionReason; since: string } | null;
  createdAt: string;
}

function routeOf(b: IFlightBooking): string {
  const legs = b.offer.legs;
  if (legs.length === 1) return `${legs[0].from} → ${legs[0].to}`;
  if (legs.length === 2 && legs[0].from === legs[1].to) return `${legs[0].from} ⇄ ${legs[0].to}`;
  return legs.map((l) => `${l.from}→${l.to}`).join(", ");
}

export async function loadFlightList(input: {
  tab: FlightTab;
  q?: string;
  page: number;
}): Promise<{ rows: FlightListRow[]; total: number; page: number; pages: number }> {
  await connectDB();
  const and: Record<string, unknown>[] = [TAB_FILTERS[input.tab]];
  const q = input.q?.trim().slice(0, 60);
  if (q) {
    const rx = new RegExp(escapeRegex(q), "i");
    and.push({
      $or: [
        { ref: rx }, { "supplier.pnr": rx }, { "contact.email": rx },
        { "passengers.lastName": rx }, { "supplier.airlinePNRs": rx },
      ],
    });
  }
  // Drafts are abandoned searches — noise unless explicitly looking at "All".
  if (input.tab !== "all") and.push({ status: { $ne: "draft" } });
  const filter = { $and: and };

  const total = await FlightBooking.countDocuments(filter);
  const pages = Math.max(1, Math.ceil(total / PAGE_SIZE));
  const page = Math.min(Math.max(1, input.page), pages);
  const docs = (await FlightBooking.find(filter)
    .sort({ createdAt: -1 })
    .skip((page - 1) * PAGE_SIZE)
    .limit(PAGE_SIZE)
    .lean()) as unknown as IFlightBooking[];

  const rows: FlightListRow[] = docs.map((b) => {
    const p = b.passengers[0];
    return {
      id: String(b._id),
      ref: b.ref,
      status: b.status,
      route: routeOf(b),
      departure: b.offer.legs[0]?.departure ?? "",
      passengers: b.passengers.length || paxCount(b),
      lead: p ? `${p.firstName} ${p.lastName}` : "",
      email: b.contact?.email ?? null,
      total: b.pricing.grandTotal,
      supplierTotal: b.pricing.supplierTotal,
      markup: b.pricing.markup,
      pnr: b.supplier.pnr,
      attention: b.needsAttention
        ? { reason: b.needsAttention.reason, since: new Date(b.needsAttention.since).toISOString() }
        : null,
      createdAt: new Date(b.createdAt).toISOString(),
    };
  });
  return { rows, total, page, pages };
}

function paxCount(b: IFlightBooking): number {
  const r = b.searchRequest;
  return r ? r.adults + r.childAges.length + r.infants : 0;
}
