import { NextResponse } from "next/server";
import { publicEnv } from "@/lib/env";
import { isFlightRef } from "@/lib/flights/booking-flow";
import { bookingPath, readFields, settlePayment } from "../_settle";

export async function POST(request: Request) {
  const fields = await readFields(request);
  const result = await settlePayment({ ...fields, status: "CANCELLED" });
  const ref = result.ref ?? fields.value_a ?? "";
  const target = result.flight || isFlightRef(ref)
    ? bookingPath("flight", ref, "payment", "Payment cancelled. Your seats stay held until the payment window ends — you can try again.")
    : bookingPath("hotel", ref, "review", "Payment cancelled — your room is no longer held.");
  return NextResponse.redirect(new URL(target, publicEnv.appUrl), 303);
}

export const GET = POST;
