import { NextResponse } from "next/server";
import { publicEnv } from "@/lib/env";
import { isFlightRef } from "@/lib/flights/booking-flow";
import { bookingPath, readFields, settlePayment } from "../_settle";

export async function POST(request: Request) {
  const fields = await readFields(request);
  const result = await settlePayment({ ...fields, status: "FAILED" });
  const ref = result.ref ?? fields.value_a ?? "";
  const target = result.flight || isFlightRef(ref)
    ? bookingPath("flight", ref, "payment", "The payment did not go through.")
    : bookingPath("hotel", ref, "review", "The payment did not go through.");
  return NextResponse.redirect(new URL(target, publicEnv.appUrl), 303);
}

export const GET = POST;
