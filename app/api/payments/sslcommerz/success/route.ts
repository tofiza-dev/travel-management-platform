import { NextResponse } from "next/server";
import { publicEnv } from "@/lib/env";
import { isFlightRef } from "@/lib/flights/booking-flow";
import { bookingPath, readFields, settlePayment } from "../_settle";

/**
 * Where the gateway sends the guest's browser. Being here proves nothing —
 * `settlePayment` still asks SSLCommerz directly before anything is confirmed.
 */
export async function POST(request: Request) {
  const fields = await readFields(request);
  const result = await settlePayment(fields);

  // Flights: the confirmation page explains every outcome (ticketing, refund due…);
  // only a plain failure goes back to the payment page.
  const ref = result.ref ?? fields.value_a ?? "";
  const flight = result.flight || isFlightRef(ref);
  const reason = result.reason ?? "Payment failed";

  const target = flight
    ? result.ok || result.refunding
      ? bookingPath("flight", ref, "confirmation")
      : bookingPath("flight", ref, "payment", reason)
    : result.ok
    ? bookingPath("hotel", ref, "confirmation")
    : bookingPath("hotel", ref, "review", reason);

  return NextResponse.redirect(new URL(target, publicEnv.appUrl), 303);
}

export async function GET(request: Request) {
  const url = new URL(request.url);
  const ref = url.searchParams.get("value_a") ?? "";
  const kind = isFlightRef(ref) ? "flight" : "hotel";
  return NextResponse.redirect(new URL(bookingPath(kind, ref, "confirmation"), publicEnv.appUrl), 303);
}
