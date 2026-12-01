import { z } from "zod";

/**
 * Raw supplier response shapes. Everything is loose: unknown keys pass
 * through, optional fields accept null. We only require what mapping.ts
 * genuinely cannot work without, so a supplier adding a field never breaks us.
 */

const str = z.string().nullish();
const num = z.number().nullish();
const bool = z.boolean().nullish();
const strArr = z.array(z.string()).nullish();
/** The supplier sends `warnings: [null]` on a clean Book — tolerate null entries. */
const warnArr = z.array(z.string().nullable()).nullish();

// ─── Envelope ────────────────────────────────────────────────────────────────

export const RawItem2 = z.looseObject({
  apiRef: num,
  uniqueTransID: str,
  isSuccess: bool,
  message: str,
  timeTicks: z.union([z.number(), z.string()]).nullish(),
});
export type RawItem2 = z.infer<typeof RawItem2>;

/** Search returns item2 as an ARRAY (one entry per upstream source); others return an object. */
export const RawEnvelope = z.looseObject({
  item1: z.unknown().optional(),
  item2: z.union([RawItem2, z.array(RawItem2)]).optional(),
});
export type RawEnvelope = z.infer<typeof RawEnvelope>;

// ─── Login ───────────────────────────────────────────────────────────────────

export const RawLogin = z.looseObject({
  isSuccess: bool,
  message: str,
  data: z
    .looseObject({
      token: str,
      tokenExpieryTime: str, // sic — supplier spelling
      tokenCreationTime: str,
    })
    .nullish(),
});

// ─── Itinerary ───────────────────────────────────────────────────────────────

export const RawBaggage = z.looseObject({
  units: str,
  amount: z.union([z.number(), z.string()]).nullish(),
  passengerTypeCode: str,
});

export const RawSegmentDetail = z.looseObject({
  origin: str,
  originName: str,
  originTerminal: str,
  destination: str,
  destinationName: str,
  destinationTerminal: str,
  departure: str,
  arrival: str,
  flightTime: str,
  equipment: str,
});

export const RawSegment = z.looseObject({
  from: z.string(),
  to: z.string(),
  fromAirport: str,
  toAirport: str,
  departure: z.string(),
  arrival: z.string(),
  airline: str,
  airlineCode: str,
  flightNumber: z.union([z.string(), z.number()]).nullish(),
  segmentCodeRef: str,
  details: z.array(RawSegmentDetail).nullish(),
  serviceClass: str,
  plane: strArr,
  duration: strArr,
  bookingClass: str,
  bookingCount: z.union([z.string(), z.number()]).nullish(),
  handBaggage: str,
  baggage: z.array(RawBaggage).nullish(),
  cabinClass: str,
  group: num,
});
export type RawSegment = z.infer<typeof RawSegment>;

export const RawDirection = z.looseObject({
  from: str,
  to: str,
  fromAirport: str,
  toAirport: str,
  stops: num,
  travelTime: str,
  segments: z.array(RawSegment).min(1),
});
export type RawDirection = z.infer<typeof RawDirection>;

export const RawPaxFare = z.looseObject({
  basePrice: num,
  taxes: num,
  ait: num,
  totalPrice: num,
});
export type RawPaxFare = z.infer<typeof RawPaxFare>;

export const RawPassengerFares = z.looseObject({
  adt: RawPaxFare.nullish(),
  chd: RawPaxFare.nullish(),
  cnn: RawPaxFare.nullish(),
  inf: RawPaxFare.nullish(),
  ins: RawPaxFare.nullish(),
});

export const RawPassengerCounts = z.looseObject({
  adt: num,
  chd: num,
  cnn: num,
  inf: num,
  ins: num,
});

/** Fields common to a Search offer, a RePrice result and Book/NewTicket `flightInfo`. */
const priced = {
  totalPrice: num,
  basePrice: num,
  taxes: num,
  platingCarrier: str,
  platingCarrierName: str,
  refundable: bool,
  bookable: bool,
  directions: z.array(z.array(RawDirection)).nullish(),
  passengerFares: RawPassengerFares.nullish(),
  passengerCounts: RawPassengerCounts.nullish(),
  brandedFares: z.array(z.unknown()).nullish(),
};

export const RawOffer = z.looseObject({
  uniqueTransID: z.string(),
  itemCodeRef: z.string(),
  ...priced,
});
export type RawOffer = z.infer<typeof RawOffer>;

export const RawSearchData = z.looseObject({
  airSearchResponses: z.array(z.unknown()).nullish(),
  airlineFilters: z
    .array(
      z.looseObject({
        airlineCode: str,
        airlineName: str,
        minPrice: num,
      }),
    )
    .nullish(),
  stops: z.array(z.number()).nullish(),
});
export type RawSearchData = z.infer<typeof RawSearchData>;

// ─── FareRules / Reprice ─────────────────────────────────────────────────────

export const RawFareRules = z.looseObject({
  fareRuleDetails: z
    .array(z.looseObject({ type: str, fareRuleDetail: str }))
    .nullish(),
});

export const RawReprice = z.looseObject({
  isPriceChanged: bool,
  priceCodeRef: z.string(),
  itemCodeRef: z.string(),
  uniqueTransID: str,
  currency: str,
  ...priced,
});
export type RawReprice = z.infer<typeof RawReprice>;

// ─── Book / NewTicket / PNR / Cancel ─────────────────────────────────────────

export const RawTicketInfo = z.looseObject({
  passengerInfo: z
    .looseObject({
      nameElement: z.looseObject({ firstName: str, lastName: str }).nullish(),
      passengerType: str,
    })
    .nullish(),
  ticketNumbers: strArr,
});

export const RawBook = z.looseObject({
  pnr: str,
  airlinesPNR: strArr,
  bookingRefNumber: str,
  bookingStatus: str,
  ticketingTimeLimit: str,
  bookingCodeRef: str,
  priceCodeRef: str,
  itemCodeRef: str,
  uniqueTransID: str,
  ticketCodeRef: str,
  ticketInfoes: z.array(RawTicketInfo).nullish(),
  warnings: warnArr,
  message: str,
});
export type RawBook = z.infer<typeof RawBook>;

export const RawTicket = z.looseObject({
  pnr: str,
  ticketCodeRef: str,
  ticketInfoes: z.array(RawTicketInfo).nullish(),
  warnings: warnArr,
});
export type RawTicket = z.infer<typeof RawTicket>;

export const RawPnr = z.looseObject({
  pnr: str,
  bookingRef: str,
  airlinePNRs: strArr,
  lastTicketTime: str,
  status: str,
  remarks: str,
  warnings: warnArr,
});
export type RawPnr = z.infer<typeof RawPnr>;

export const RawCancel = z.looseObject({
  isCancel: bool,
});

// ─── AirTicketingDetails (no envelope) ───────────────────────────────────────

export const RawTicketingReport = z.looseObject({
  ticketInfo: z
    .looseObject({
      status: str,
      isPaid: bool,
      isCompleted: bool,
      ticketingPrice: num,
      pnr: str,
    })
    .nullish(),
  passengerInfo: z
    .array(
      z.looseObject({
        first: str,
        last: str,
        passengerType: str,
        ticketNumbers: str, // comma-separated
      }),
    )
    .nullish(),
});
export type RawTicketingReport = z.infer<typeof RawTicketingReport>;
