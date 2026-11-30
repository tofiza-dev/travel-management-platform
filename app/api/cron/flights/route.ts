import { NextResponse } from "next/server";
import { headers } from "next/headers";
import { env } from "@/lib/env";
import { sweepFlights } from "@/lib/flights/booking-flow";

/**
 * Flight sweeper — point a scheduler at this every 2–5 minutes. It releases
 * unpaid holds (cancelling the PNR), starts ticketing for paid bookings that
 * never got going, reconciles ticketing outcomes that are still unknown and
 * retries refunds. It never retries a supplier mutation (Book / NewTicket).
 * Protected by AUTH_SECRET like the hotel hold sweeper.
 */
async function sweep() {
  const auth = (await headers()).get("authorization");
  if (auth !== `Bearer ${env.AUTH_SECRET}`) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const result = await sweepFlights();
  return NextResponse.json(result);
}

// Schedulers differ on the verb — Vercel cron sends GET, most others POST.
export { sweep as GET, sweep as POST };
