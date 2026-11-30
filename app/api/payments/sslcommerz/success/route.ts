import { NextResponse } from "next/server";
import { publicEnv } from "@/lib/env";
import { isFlightRef } from "@/lib/flights/booking-flow";
import { readFields, settlePayment } from "../_settle";

/**
 * Where the gateway sends the guest's browser. Being here proves nothing —
 * `settlePayment` still asks SSLCommerz directly before anything is confirmed.
 */
export async function POST(request: Request) {
  const fields = await readFields(request);
  const result = await settlePayment(fields);

  // Flights: the confirmation page explains every outcome (ticketing, refund due…);
  // only a plain failure goes back to the payment page.
  const flightTarget = result.ok || result.refunding
    ? `/book/flight/${result.ref}/confirmation`
    : `/book/flight/${result.ref ?? ""}/payment?error=${encodeURIComponent(result.reason ?? "Payment failed")}`;

  const target = result.flight
    ? flightTarget
    : result.ok
    ? `/book/hotel/${result.ref}/confirmation`
    : `/book/hotel/${result.ref ?? ""}/review?error=${encodeURIComponent(result.reason ?? "Payment failed")}`;

  return NextResponse.redirect(new URL(target, publicEnv.appUrl), 303);
}

export async function GET(request: Request) {
  const url = new URL(request.url);
  const ref = url.searchParams.get("value_a") ?? "";
  const kind = isFlightRef(ref) ? "flight" : "hotel";
  return NextResponse.redirect(new URL(`/book/${kind}/${ref}/confirmation`, publicEnv.appUrl), 303);
}
