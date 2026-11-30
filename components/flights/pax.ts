import type { FlightSearchRequest, PaxType } from "@/lib/flights/types";
import { paxSlotsFor } from "@/lib/flights/validation";

export interface PaxSlot {
  type: PaxType;
  label: string;
  /** Age given at search time, children only. */
  age?: number;
}

/** One entry per passenger form block, in the order the server expects them. */
export function paxSlots(request: FlightSearchRequest): PaxSlot[] {
  const types = paxSlotsFor(request);
  let adult = 0;
  let child = 0;
  let lap = 0;
  let seat = 0;
  const lapCount = Math.max(0, request.infants - request.infantsWithSeat);
  return types.map((type) => {
    switch (type) {
      case "ADT":
        adult += 1;
        return { type, label: `Adult ${adult}` };
      case "CHD":
      case "CNN": {
        const age = request.childAges[child];
        child += 1;
        return { type, label: request.childAges.length > 1 ? `Child ${child} (${age} yrs)` : `Child (${age} yrs)`, age };
      }
      case "INF":
        lap += 1;
        return { type, label: lapCount > 1 ? `Infant ${lap}` : "Infant" };
      default:
        seat += 1;
        return { type, label: request.infantsWithSeat > 1 ? `Infant ${seat} (own seat)` : "Infant (own seat)" };
    }
  });
}

export const PAX_TYPE_NAME: Record<PaxType, string> = {
  ADT: "Adult", CHD: "Child", CNN: "Child", INF: "Infant", INS: "Infant (own seat)",
};
