import type { z } from "zod";
import { callSupplier } from "@/lib/flights/supplier/client";
import {
  RawBook,
  RawCancel,
  RawFareRules,
  RawPnr,
  RawReprice,
  RawSearchData,
  RawTicket,
  RawTicketingReport,
} from "@/lib/flights/supplier/raw";
import {
  mapBook,
  mapFareRules,
  mapPnr,
  mapReprice,
  mapSearchData,
  mapTicket,
  mapTicketingReport,
  toSupplierPassengers,
  toSupplierSearchBody,
} from "@/lib/flights/mapping";
import {
  SupplierError,
  type CallContext,
  type FlightSupplier,
  type SupplierHoldRef,
  type SupplierOfferRef,
} from "@/lib/flights/types";

function parse<S extends z.ZodType>(schema: S, data: unknown, endpoint: string): z.infer<S> {
  const r = schema.safeParse(data);
  if (!r.success) {
    // A success envelope we cannot read: for mutations this is "outcome unknown".
    throw new SupplierError("unknown", `Unexpected ${endpoint} response shape: ${r.error.issues[0]?.path.join(".") ?? ""}`, { endpoint });
  }
  return r.data;
}

/** The six-reference set used by PNR, NewTicket and Cancel (PascalCase keys per the API doc). */
function sixRefs(ref: SupplierHoldRef) {
  return {
    PNR: ref.pnr,
    BookingRefNumber: ref.pnr,
    UniqueTransID: ref.uniqueTransID,
    PriceCodeRef: ref.priceCodeRef,
    ItemCodeRef: ref.itemCodeRef,
    BookingCodeRef: ref.bookingCodeRef,
  };
}

function offerRefBody(ref: SupplierOfferRef) {
  return {
    uniqueTransID: ref.uniqueTransID,
    itemCodeRef: ref.itemCodeRef,
    segmentCodeRefs: ref.segmentCodeRefs,
    brandedFareRefs: ref.brandedFareRefs ?? "",
  };
}

export class LiveSupplier implements FlightSupplier {
  async search(req: Parameters<FlightSupplier["search"]>[0], ctx?: CallContext) {
    const { data } = await callSupplier({
      endpoint: "search",
      host: "search",
      path: "/api/Search",
      body: toSupplierSearchBody(req),
      ctx,
    });
    const parsed = parse(RawSearchData, data ?? {}, "search");
    const { offers, filters } = mapSearchData(parsed);
    return { offers, filters };
  }

  async fareRules(ref: SupplierOfferRef, ctx?: CallContext) {
    const { data } = await callSupplier({ endpoint: "fareRules", path: "/api/FareRules", body: offerRefBody(ref), ctx });
    return mapFareRules(parse(RawFareRules, data ?? {}, "fareRules"));
  }

  async reprice(ref: SupplierOfferRef, ctx?: CallContext) {
    const { data } = await callSupplier({
      endpoint: "reprice",
      path: "/api/Reprice",
      body: { ...offerRefBody(ref), taxRedemptions: [], commissionOnTaxes: [] },
      ctx,
    });
    return mapReprice(parse(RawReprice, data, "reprice"));
  }

  async book(input: Parameters<FlightSupplier["book"]>[0], ctx?: CallContext) {
    const { ref, passengers, contact } = input;
    const { data } = await callSupplier({
      endpoint: "book",
      path: "/api/Book",
      body: {
        passengerInfoes: toSupplierPassengers(passengers, contact),
        agentInfo: null,
        taxRedemptions: [],
        priceCodeRef: ref.priceCodeRef,
        uniqueTransID: ref.uniqueTransID,
        itemCodeRef: ref.itemCodeRef,
      },
      uniqueTransID: ref.uniqueTransID,
      ctx,
    });
    return mapBook(parse(RawBook, data, "book"), { priceCodeRef: ref.priceCodeRef, itemCodeRef: ref.itemCodeRef });
  }

  async pnr(ref: SupplierHoldRef, ctx?: CallContext) {
    const { data } = await callSupplier({ endpoint: "pnr", path: "/api/pnr", body: sixRefs(ref), ctx });
    return mapPnr(parse(RawPnr, data, "pnr"), ref.pnr);
  }

  async issueTicket(ref: SupplierHoldRef, ctx?: CallContext) {
    const { data } = await callSupplier({ endpoint: "issueTicket", path: "/api/ticket/NewTicket", body: sixRefs(ref), ctx });
    return mapTicket(parse(RawTicket, data, "issueTicket"));
  }

  async cancel(ref: SupplierHoldRef, ctx?: CallContext) {
    const { data } = await callSupplier({ endpoint: "cancel", path: "/api/Cancel", body: sixRefs(ref), ctx });
    return { cancelled: parse(RawCancel, data, "cancel").isCancel === true };
  }

  async ticketingReport(uniqueTransID: string, ctx?: CallContext) {
    const { data } = await callSupplier({
      endpoint: "ticketingReport",
      method: "GET",
      path: `/api/B2BReport/AirTicketingDetails/${encodeURIComponent(uniqueTransID)}/Confirmed`,
      noEnvelope: true,
      uniqueTransID,
      ctx,
    });
    if (data === null || data === undefined) return null;
    return mapTicketingReport(parse(RawTicketingReport, data, "ticketingReport"));
  }
}
