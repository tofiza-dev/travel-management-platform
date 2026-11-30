// Server-only: reads the session.
import { FLIGHTS_MODE } from "@/lib/config/features";
import { getSessionUser } from "@/lib/auth/guards";

/**
 * Whether the current visitor may use the flight module at all.
 * "on" → everyone · "staff" → signed-in platform users only · "off" → nobody.
 * Call from the /flights layout, the /book/flight pages and EVERY flight
 * server action / route handler — hiding a link is not a gate.
 */
export async function canUseFlights(): Promise<boolean> {
  if (FLIGHTS_MODE === "on") return true;
  if (FLIGHTS_MODE === "off") return false;
  const user = await getSessionUser();
  return user?.role === "platform";
}
