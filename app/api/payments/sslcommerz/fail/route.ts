import { NextResponse } from "next/server";
import { publicEnv } from "@/lib/env";
import { isFlightRef } from "@/lib/flights/booking-flow";
import { readFields, settlePayment } from "../_settle";

export async function POST(request: Request) {
  const fields = await readFields(request);
  const result = await settlePayment({ ...fields, status: "FAILED" });
  const ref = result.ref ?? fields.value_a ?? "";
  if (result.flight || isFlightRef(ref)) {
    return NextResponse.redirect(
      new URL(`/book/flight/${ref}/payment?error=${encodeURIComponent("The payment did not go through.")}`, publicEnv.appUrl),
      303,
    );
  }
  return NextResponse.redirect(
    new URL(`/book/hotel/${ref}/review?error=${encodeURIComponent("The payment did not go through.")}`, publicEnv.appUrl),
    303,
  );
}

export const GET = POST;
