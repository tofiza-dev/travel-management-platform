import { env, isFlightSupplierConfigured } from "@/lib/env";
import { SupplierError, type FlightSupplier } from "@/lib/flights/types";
import { FixtureSupplier } from "@/lib/flights/supplier/fixtures";
import { LiveSupplier } from "@/lib/flights/supplier/live";

let override: FlightSupplier | null = null;
let live: LiveSupplier | null = null;
let fixtures: FixtureSupplier | null = null;

/** Tests inject a fake here; pass null to restore normal selection. */
export function setSupplierForTests(s: FlightSupplier | null): void {
  override = s;
}

export function getSupplier(): FlightSupplier {
  if (override) return override;
  if (!isFlightSupplierConfigured()) {
    throw new SupplierError("not_configured", "Flight supplier is not configured");
  }
  if (env.FLIGHT_SUPPLIER === "fixtures") return (fixtures ??= new FixtureSupplier());
  return (live ??= new LiveSupplier());
}
