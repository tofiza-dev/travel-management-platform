/**
 * Product switches for things that are built but not ready to sell.
 *
 * Keep these honest: a feature that is off must be unreachable, not merely
 * hidden. A screen a customer can still walk into is live, whatever a nav menu
 * says about it.
 */
export type FlightsMode = "off" | "staff" | "on";

const rawMode = process.env.NEXT_PUBLIC_FLIGHTS_MODE;
export const FLIGHTS_MODE: FlightsMode = rawMode === "on" || rawMode === "staff" ? rawMode : "off";

export const FEATURES = {
  /**
   * Flight search and booking.
   *
   * Driven by NEXT_PUBLIC_FLIGHTS_MODE (off | staff | on). Only "on" makes
   * flights visible to customers. "staff" keeps the coming-soon notice for
   * everyone except signed-in platform users, so the live supplier integration
   * can be exercised on UAT — the gate for that is `canUseFlights()` in
   * lib/flights/access.ts, checked by app/(site)/flights/layout.tsx and every
   * flight server action. Until "on", /flights/* shows a coming-soon notice
   * and the Flight tab is a placeholder alongside Visa and Tours.
   */
  flights: FLIGHTS_MODE === "on",
} as const;
