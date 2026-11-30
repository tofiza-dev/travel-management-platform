import { publicEnv } from "@/lib/env";
import { CONTACT } from "@/lib/config/contact";
import type { FlightLeg, IssuedTicket, PaxType } from "@/lib/flights/types";

/**
 * Flight emails. The layout mirrors lib/services/email-templates.ts (whose
 * `layout` helper is private) so flight mail looks like the rest of the site.
 */

const BRAND = "#0b1878";
const BRAND_LIGHT = "#f0f1fc";

export function escapeHtml(s: string): string {
  return s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
}

function layout(heading: string, body: string, cta?: { label: string; href: string }): string {
  return `<!doctype html>
<html><body style="margin:0;padding:0;background:#f1f5f9;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif;">
  <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#f1f5f9;padding:32px 12px;">
    <tr><td align="center">
      <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:600px;background:#ffffff;border-radius:16px;overflow:hidden;box-shadow:0 1px 3px rgba(15,23,42,.08);">
        <tr><td style="background:${BRAND};padding:24px 32px;">
          <span style="color:#ffffff;font-size:20px;font-weight:700;letter-spacing:-.02em;">Tofiza</span>
          <span style="color:#c0c5f2;font-size:13px;margin-left:8px;">Tours &amp; Travels</span>
        </td></tr>
        <tr><td style="padding:32px;">
          <h1 style="margin:0 0 16px;font-size:22px;line-height:1.3;color:#0f172a;font-weight:700;">${heading}</h1>
          <div style="font-size:15px;line-height:1.65;color:#475569;">${body}</div>
          ${
            cta
              ? `<div style="margin:28px 0 8px;"><a href="${cta.href}" style="display:inline-block;background:${BRAND};color:#ffffff;text-decoration:none;font-size:15px;font-weight:600;padding:13px 26px;border-radius:10px;">${cta.label}</a></div>
                 <p style="font-size:12px;color:#94a3b8;margin:16px 0 0;word-break:break-all;">If the button does not work, paste this into your browser:<br>${cta.href}</p>`
              : ""
          }
        </td></tr>
        <tr><td style="background:${BRAND_LIGHT};padding:20px 32px;font-size:12px;color:#64748b;">
          <p style="margin:0;">
            Need help? Call <a href="tel:${CONTACT.phoneE164}" style="color:${BRAND};text-decoration:none;font-weight:600;">${CONTACT.phone}</a>
            or email <a href="mailto:${CONTACT.supportEmail}" style="color:${BRAND};text-decoration:none;font-weight:600;">${CONTACT.supportEmail}</a>.
          </p>
        </td></tr>
      </table>
    </td></tr>
  </table>
</body></html>`;
}

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const DAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];

/** "2027-01-12T14:30:00" (airport-local wall clock) → "Tue 12 Jan 2027, 14:30". No timezone maths. */
export function localDateTime(iso: string): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})/.exec(iso);
  if (!m) return iso;
  const dow = DAYS[new Date(Date.UTC(+m[1], +m[2] - 1, +m[3])).getUTCDay()];
  return `${dow} ${Number(m[3])} ${MONTHS[+m[2] - 1]} ${m[1]}, ${m[4]}:${m[5]}`;
}

function duration(min: number): string {
  return `${Math.floor(min / 60)}h ${String(min % 60).padStart(2, "0")}m`;
}

export interface FlightEmailData {
  ref: string;
  /** Lead passenger. */
  name: string;
  pnr?: string | null;
  airlinePNRs?: string[];
  legs: FlightLeg[];
  tickets?: (IssuedTicket & { name: string })[];
  /** Pre-formatted, e.g. "৳12,400". */
  total: string;
  refundable?: boolean;
  /** Pre-formatted payment-window end for the "held" email. */
  payBefore?: string;
  refundAmount?: string;
  reason?: string;
  guestCheckout?: boolean;
}

const link = (ref: string) => `${publicEnv.appUrl}/book/flight/${encodeURIComponent(ref)}/confirmation`;

const PAX_LABEL: Record<PaxType, string> = { ADT: "Adult", CHD: "Child", CNN: "Child", INF: "Infant", INS: "Infant" };

function itinerary(legs: FlightLeg[]): string {
  return legs
    .map((leg, i) => {
      const heading =
        legs.length > 1
          ? `<p style="margin:16px 0 6px;font-weight:700;color:#0f172a;">${legs.length === 2 && i === 1 ? "Return" : `Flight ${i + 1}`} · ${escapeHtml(leg.from)} → ${escapeHtml(leg.to)}</p>`
          : `<p style="margin:16px 0 6px;font-weight:700;color:#0f172a;">${escapeHtml(leg.from)} → ${escapeHtml(leg.to)}</p>`;
      const segs = leg.segments
        .map((s) => {
          const bag = s.baggage.find((b) => b.paxType === "ADT") ?? s.baggage[0];
          const baggage = bag ? `Checked baggage ${bag.amount} ${escapeHtml(bag.units)}` : "";
          const hand = s.handBaggage ? `Hand baggage ${escapeHtml(s.handBaggage)}` : "";
          const extras = [baggage, hand].filter(Boolean).join(" · ");
          return `<tr><td style="padding:10px 12px;border:1px solid #e2e8f0;border-radius:8px;font-size:14px;line-height:1.5;">
            <strong style="color:#0f172a;">${escapeHtml(s.airline)} ${escapeHtml(s.flightNumber)}</strong>
            <span style="color:#64748b;"> · ${escapeHtml(s.cabin)} (${escapeHtml(s.bookingClass)}) · ${duration(s.durationMinutes)}</span><br>
            ${escapeHtml(s.from)}${s.fromTerminal ? ` T${escapeHtml(s.fromTerminal)}` : ""} — ${localDateTime(s.departure)}<br>
            ${escapeHtml(s.to)}${s.toTerminal ? ` T${escapeHtml(s.toTerminal)}` : ""} — ${localDateTime(s.arrival)}
            ${extras ? `<br><span style="color:#64748b;">${extras}</span>` : ""}
          </td></tr>`;
        })
        .join(`<tr><td style="height:6px;"></td></tr>`);
      return `${heading}<table role="presentation" width="100%" cellpadding="0" cellspacing="0">${segs}</table>
        <p style="margin:6px 0 0;font-size:12px;color:#94a3b8;">Times are local to each airport.</p>`;
    })
    .join("");
}

function ticketTable(tickets: NonNullable<FlightEmailData["tickets"]>): string {
  if (!tickets.length) return "";
  const rows = tickets
    .map(
      (t) => `<tr>
        <td style="padding:8px 12px;border-bottom:1px solid #e2e8f0;">${escapeHtml(t.name)}<br><span style="font-size:12px;color:#94a3b8;">${PAX_LABEL[t.paxType]}</span></td>
        <td style="padding:8px 12px;border-bottom:1px solid #e2e8f0;font-family:monospace;">${t.ticketNumbers.map(escapeHtml).join("<br>") || "—"}</td>
      </tr>`,
    )
    .join("");
  return `<p style="margin:20px 0 6px;font-weight:700;color:#0f172a;">E-ticket numbers</p>
    <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="font-size:14px;">${rows}</table>`;
}

/** Seats are held, payment still to come. */
export function flightHeldTemplate(d: FlightEmailData) {
  return {
    subject: `Complete your payment — flight ${d.ref}`,
    html: layout(
      "Your seats are on hold",
      `<p style="margin:0 0 12px;">Hello ${escapeHtml(d.name)}, we are holding your flight under reference <strong>${escapeHtml(d.ref)}</strong>. Pay ${escapeHtml(d.total)}${d.payBefore ? ` before <strong>${escapeHtml(d.payBefore)}</strong>` : " soon"} or the hold is released and the fare may change.</p>
       ${itinerary(d.legs)}`,
      { label: "Complete payment", href: `${publicEnv.appUrl}/book/flight/${encodeURIComponent(d.ref)}/payment` },
    ),
  };
}

/** Tickets issued. */
export function flightTicketedTemplate(d: FlightEmailData) {
  const pnrs = [d.pnr, ...(d.airlinePNRs ?? [])].filter((x, i, a): x is string => Boolean(x) && a.indexOf(x) === i);
  return {
    subject: `Your e-ticket${d.pnr ? ` · PNR ${d.pnr}` : ""} · ${d.ref}`,
    html: layout(
      "Your flight is confirmed",
      `<p style="margin:0 0 12px;">Hello ${escapeHtml(d.name)}, your e-ticket${(d.tickets?.length ?? 0) > 1 ? "s have" : " has"} been issued. Total paid: <strong>${escapeHtml(d.total)}</strong>.</p>
       <p style="margin:0 0 4px;">Booking reference <strong>${escapeHtml(d.ref)}</strong>${pnrs.length ? ` · PNR <strong>${pnrs.map(escapeHtml).join(" / ")}</strong>` : ""}</p>
       ${ticketTable(d.tickets ?? [])}
       ${itinerary(d.legs)}
       <p style="margin:20px 0 0;font-size:13px;color:#64748b;">Carry a passport (or the ID you booked with) and arrive at the airport at least 3 hours before an international departure, 2 hours before a domestic one.${d.refundable === false ? " This fare is non-refundable." : ""}</p>
       ${d.guestCheckout ? `<p style="margin:12px 0 0;font-size:13px;color:#64748b;">Keep this email — your booking reference is the only way to open this booking without an account.</p>` : ""}`,
      { label: "View booking", href: link(d.ref) },
    ),
  };
}

/** Hold released / booking cancelled (no money taken or already returned). */
export function flightCancelledTemplate(d: FlightEmailData) {
  return {
    subject: `Flight booking ${d.ref} cancelled`,
    html: layout(
      "Booking cancelled",
      `<p style="margin:0 0 12px;">Hello ${escapeHtml(d.name)}, your flight booking <strong>${escapeHtml(d.ref)}</strong> has been cancelled${d.reason ? ` (${escapeHtml(d.reason)})` : ""}. No ticket was issued.</p>
       ${itinerary(d.legs)}
       <p style="margin:16px 0 0;">If you paid, we will return it in full — you will get a separate email once it is on its way.</p>`,
    ),
  };
}

/** Money is being returned. */
export function flightRefundTemplate(d: FlightEmailData) {
  return {
    subject: `Refund for flight ${d.ref}`,
    html: layout(
      "We are refunding you",
      `<p style="margin:0 0 12px;">Hello ${escapeHtml(d.name)}, we could not issue a ticket for booking <strong>${escapeHtml(d.ref)}</strong>${d.reason ? ` (${escapeHtml(d.reason)})` : ""}, so we are returning <strong>${escapeHtml(d.refundAmount ?? d.total)}</strong> to your original payment method. It usually takes 5–10 working days to appear.</p>
       <p style="margin:0;">We are sorry for the trouble. Our team can help you rebook — just reply to this email or call us.</p>`,
    ),
  };
}
