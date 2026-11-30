import { Schema, model, models, type Model, type Types } from "mongoose";
import {
  ATTENTION_REASONS,
  FLIGHT_BOOKING_STATUSES,
  type AttentionReason,
  type ContactInput,
  type FlightBookingStatus,
  type FlightOffer,
  type FlightSearchRequest,
  type IssuedTicket,
  type PassengerInput,
} from "@/lib/flights/types";

/**
 * A flight booking and every supplier reference it needs.
 *
 * Rules (enforced in lib/flights/booking-flow.ts, not here):
 * - Status changes go through atomic `findOneAndUpdate({ _id, status: <from> })`
 *   so the IPN and the browser redirect can never both ticket.
 * - Supplier refs from Book are written in the same update that sets `held`.
 * - `supplier.*` and `passengers[].document` are never sent to the browser
 *   except to the booking owner (documents masked) and platform staff.
 */

export interface IFlightBookingTimelineEntry {
  status: FlightBookingStatus | "note";
  at: Date;
  by?: Types.ObjectId | null;
  note?: string;
}

export interface IFlightBookingPricing {
  supplierBase: number;
  supplierTaxes: number;
  supplierTotal: number;
  markup: number;
  /** Id of the markup rule applied, frozen for audit. */
  markupRuleId: Types.ObjectId | null;
  discount: number;
  grandTotal: number;
  currency: "BDT";
  /** Set when reprice moved the fare and the customer accepted the new total. */
  priceChangedFrom: number | null;
}

export interface IFlightBooking {
  _id: Types.ObjectId;
  ref: string; // TFZF + 6
  customerId: Types.ObjectId | null;
  status: FlightBookingStatus;

  searchRequest: FlightSearchRequest;
  /** Itinerary + fare as confirmed after reprice. Frozen for vouchers. */
  offer: FlightOffer;
  passengers: PassengerInput[];
  contact: ContactInput | null;
  pricing: IFlightBookingPricing;

  supplier: {
    uniqueTransID: string;
    itemCodeRef: string;
    segmentCodeRefs: string[];
    brandedFareRefs: string;
    priceCodeRef: string;
    bookingCodeRef: string | null;
    pnr: string | null;
    airlinePNRs: string[];
    ticketCodeRef: string | null;
    bookable: boolean;
    ticketingDeadline: Date | null;
    lastPnrCheckAt: Date | null;
    repricedAt: Date;
  };

  tickets: IssuedTicket[];
  paymentId: Types.ObjectId | null;
  /** Our payment window. Never later than ticketingDeadline − buffer. */
  holdExpiresAt: Date | null;
  holdIp: string | null;

  needsAttention: { reason: AttentionReason; note: string; since: Date } | null;
  /** Ticketing / reconcile attempts, so the sweeper can back off. */
  ticketingAttempts: number;
  lastTicketingAttemptAt: Date | null;

  cancellation: { by: Types.ObjectId | null; byRole: string; reason: string; at: Date } | null;
  refund: { amount: number; at: Date; gatewayRef: string | null; by: Types.ObjectId | null } | null;

  timeline: IFlightBookingTimelineEntry[];
  createdAt: Date;
  updatedAt: Date;
}

const flightBookingSchema = new Schema<IFlightBooking>(
  {
    ref: { type: String, required: true, unique: true, uppercase: true },
    customerId: { type: Schema.Types.ObjectId, ref: "User", default: null, index: true },
    status: { type: String, enum: FLIGHT_BOOKING_STATUSES, default: "draft", index: true },

    searchRequest: { type: Schema.Types.Mixed, required: true },
    offer: { type: Schema.Types.Mixed, required: true },
    passengers: { type: Schema.Types.Mixed, default: () => [] },
    contact: { type: Schema.Types.Mixed, default: null },
    pricing: {
      supplierBase: { type: Number, required: true },
      supplierTaxes: { type: Number, required: true },
      supplierTotal: { type: Number, required: true },
      markup: { type: Number, required: true, default: 0 },
      markupRuleId: { type: Schema.Types.ObjectId, ref: "FlightMarkupRule", default: null },
      discount: { type: Number, default: 0 },
      grandTotal: { type: Number, required: true },
      currency: { type: String, default: "BDT" },
      priceChangedFrom: { type: Number, default: null },
    },

    supplier: {
      uniqueTransID: { type: String, required: true },
      itemCodeRef: { type: String, required: true },
      segmentCodeRefs: { type: [String], default: [] },
      brandedFareRefs: { type: String, default: "" },
      priceCodeRef: { type: String, required: true },
      bookingCodeRef: { type: String, default: null },
      pnr: { type: String, default: null },
      airlinePNRs: { type: [String], default: [] },
      ticketCodeRef: { type: String, default: null },
      bookable: { type: Boolean, required: true },
      ticketingDeadline: { type: Date, default: null },
      lastPnrCheckAt: { type: Date, default: null },
      repricedAt: { type: Date, required: true },
    },

    tickets: { type: Schema.Types.Mixed, default: () => [] },
    paymentId: { type: Schema.Types.ObjectId, ref: "Payment", default: null },
    holdExpiresAt: { type: Date, default: null },
    holdIp: { type: String, default: null },

    needsAttention: {
      type: new Schema(
        {
          reason: { type: String, enum: ATTENTION_REASONS, required: true },
          note: { type: String, default: "" },
          since: { type: Date, default: Date.now },
        },
        { _id: false },
      ),
      default: null,
    },
    ticketingAttempts: { type: Number, default: 0 },
    lastTicketingAttemptAt: { type: Date, default: null },

    cancellation: { type: Schema.Types.Mixed, default: null },
    refund: { type: Schema.Types.Mixed, default: null },

    timeline: {
      type: [
        new Schema<IFlightBookingTimelineEntry>(
          {
            status: String,
            at: { type: Date, default: Date.now },
            by: { type: Schema.Types.ObjectId, ref: "User", default: null },
            note: String,
          },
          { _id: false },
        ),
      ],
      default: [],
    },
  },
  { timestamps: true, minimize: false },
);

flightBookingSchema.index({ customerId: 1, createdAt: -1 });
flightBookingSchema.index({ status: 1, holdExpiresAt: 1 });
flightBookingSchema.index({ "supplier.uniqueTransID": 1 });
flightBookingSchema.index({ "supplier.pnr": 1 }, { sparse: true });
flightBookingSchema.index({ "needsAttention.since": 1 }, { sparse: true });

export const FlightBooking: Model<IFlightBooking> =
  (models.FlightBooking as Model<IFlightBooking>) ??
  model<IFlightBooking>("FlightBooking", flightBookingSchema);

const REF_ALPHABET = "ACDEFGHJKLMNPQRTUVWXY3456789";

/** Unguessable, unambiguous flight booking reference — doubles as the guest credential. */
export function generateFlightBookingRef(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(8));
  let out = "TFZF";
  for (const b of bytes) out += REF_ALPHABET[b % REF_ALPHABET.length];
  return out;
}
