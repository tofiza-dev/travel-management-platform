import { connectDB } from "@/lib/db/connect";
import { Payment } from "@/lib/models/Payment";
import { Booking } from "@/lib/models/Booking";
import { validatePayment } from "@/lib/services/sslcommerz";
import { FlightBooking } from "@/lib/models/FlightBooking";
import { confirmBooking, failBooking } from "@/lib/services/booking-flow";
import { failFlightPayment, flightPaid } from "@/lib/flights/booking-flow";

export interface SettleResult {
  ok: boolean;
  ref?: string;
  reason?: string;
  /** The payment belonged to a flight booking — callers redirect to /book/flight. */
  flight?: boolean;
  /** Flight paid but cannot be ticketed; a refund is on its way. */
  refunding?: boolean;
}

/**
 * The single place a payment is trusted. Both the IPN and the browser redirect
 * funnel through here, and neither is believed until SSLCommerz confirms the
 * transaction and every field matches what we stored.
 */
export async function settlePayment(fields: Record<string, string>): Promise<SettleResult> {
  const tranId = fields.tran_id;
  const valId = fields.val_id;

  if (!tranId) return { ok: false, reason: "No transaction id supplied." };

  await connectDB();
  const payment = await Payment.findOne({ tranId });
  if (!payment) return { ok: false, reason: "Unknown transaction." };

  // Flight payments take their own path through the same validation below.
  const isFlight = payment.bookingModel === "FlightBooking";

  const booking = isFlight
    ? await FlightBooking.findById(payment.bookingId)
    : await Booking.findById(payment.bookingId);
  if (!booking) return { ok: false, reason: "Booking not found." };

  // Already settled — the IPN and the redirect both arrive, in any order.
  if (payment.status === "success") {
    if (isFlight) {
      // Idempotent: repairs a booking whose first `flightPaid` call never finished.
      const again = await flightPaid(String(booking._id), String(payment._id));
      return { ok: again.ok, ref: booking.ref, flight: true, refunding: again.refunding };
    }
    return { ok: true, ref: booking.ref };
  }

  const gatewayStatus = fields.status ?? "";
  if (gatewayStatus === "FAILED" || gatewayStatus === "CANCELLED") {
    payment.status = gatewayStatus === "FAILED" ? "failed" : "cancelled";
    payment.failureReason = fields.error || gatewayStatus;
    payment.gatewayPayload = fields;
    await payment.save();
    if (isFlight) {
      await failFlightPayment(String(booking._id), `Payment ${gatewayStatus.toLowerCase()}`);
    } else {
      await failBooking(String(booking._id), `Payment ${gatewayStatus.toLowerCase()}`);
    }
    return { ok: false, ref: booking.ref, reason: payment.failureReason, ...(isFlight ? { flight: true } : {}) };
  }

  if (!valId) return { ok: false, ref: booking.ref, reason: "No validation id supplied." };

  const validation = await validatePayment(valId);
  if (!validation.valid) {
    payment.status = "failed";
    payment.failureReason = validation.error ?? `Gateway status ${validation.status}`;
    payment.gatewayPayload = fields;
    await payment.save();
    if (isFlight) {
      await failFlightPayment(String(booking._id), "Payment could not be validated");
    } else {
      await failBooking(String(booking._id), "Payment could not be validated");
    }
    return { ok: false, ref: booking.ref, reason: payment.failureReason, ...(isFlight ? { flight: true } : {}) };
  }

  // Never trust the posted amount — compare the gateway's own answer with what
  // we recorded when the session was opened.
  const amountMatches = Math.abs((validation.amount ?? 0) - payment.amount) < 1;
  const currencyMatches = (validation.currency ?? "") === payment.currency;
  const tranMatches = (validation.tranId ?? "") === payment.tranId;

  if (!amountMatches || !currencyMatches || !tranMatches) {
    payment.status = "failed";
    payment.failureReason = `Mismatch — expected ${payment.amount} ${payment.currency} / ${payment.tranId}, gateway said ${validation.amount} ${validation.currency} / ${validation.tranId}`;
    payment.gatewayPayload = { fields, validation: validation.raw };
    await payment.save();
    console.error("[payments] validation mismatch on", payment.tranId, payment.failureReason);
    return {
      ok: false, ref: booking.ref, reason: "The payment details did not match this booking.",
      ...(isFlight ? { flight: true } : {}),
    };
  }

  payment.status = "success";
  payment.valId = valId;
  payment.bankTranId = validation.bankTranId ?? null;
  payment.cardType = validation.cardType ?? null;
  payment.cardIssuer = validation.cardIssuer ?? null;
  payment.validatedAt = new Date();
  payment.gatewayPayload = { fields, validation: validation.raw };
  await payment.save();

  if (isFlight) {
    const paid = await flightPaid(String(booking._id), String(payment._id));
    if (paid.refunding) {
      payment.failureReason = "Paid but the flight could not be ticketed — refund due.";
      await payment.save();
      return {
        ok: false, ref: booking.ref, flight: true, refunding: true,
        reason: "We could not complete this booking, so your payment is being refunded in full.",
      };
    }
    return { ok: paid.ok, ref: booking.ref, flight: true };
  }

  const outcome = await confirmBooking(String(booking._id), String(payment._id));

  if (!outcome.confirmed && !outcome.alreadyDone) {
    // Money has been taken but there is no room to give for it. The payment
    // stays "success" — it is real — and shows up under Needs attention in the
    // admin payments screen, where staff refund it.
    const reason =
      "Your payment arrived after your room hold expired, and the room has since been booked. We will refund you in full.";
    payment.failureReason = "Paid after the hold expired and the room was no longer available — refund due.";
    await payment.save();
    console.error("[payments] paid but room lost:", payment.tranId, booking.ref);
    return { ok: false, ref: booking.ref, reason };
  }

  return { ok: true, ref: booking.ref };
}

/**
 * Where to send the browser back to. Without a booking ref there is no page to
 * show (a `/book/hotel//review` URL is a 404), so fall back to the home page.
 */
export function bookingPath(
  kind: "flight" | "hotel",
  ref: string | undefined,
  page: "payment" | "review" | "confirmation",
  error?: string,
): string {
  if (!ref) return "/";
  const path = `/book/${kind}/${encodeURIComponent(ref)}/${page}`;
  return error ? `${path}?error=${encodeURIComponent(error)}` : path;
}

/** SSLCommerz posts urlencoded form bodies. */
export async function readFields(request: Request): Promise<Record<string, string>> {
  try {
    const form = await request.formData();
    const out: Record<string, string> = {};
    for (const [k, v] of form.entries()) out[k] = String(v);
    return out;
  } catch {
    return {};
  }
}
