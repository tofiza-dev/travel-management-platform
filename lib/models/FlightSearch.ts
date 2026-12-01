import { Schema, model, models, type Model, type Types } from "mongoose";
import type { FlightOffer, FlightSearchRequest, SearchFilters, SupplierOfferRef } from "@/lib/flights/types";

/**
 * A cached supplier search. Offers are what the browser may see; `refs` holds
 * the opaque supplier references for the same index and never leaves the
 * server. Mongo's TTL monitor deletes the document at `expiresAt`.
 */
export interface IFlightSearch {
  _id: Types.ObjectId;
  requestHash: string;
  request: FlightSearchRequest;
  offers: FlightOffer[];
  refs: SupplierOfferRef[]; // refs[i] belongs to offers[i]
  filters: SearchFilters;
  expiresAt: Date;
  /**
   * The supplier accepts ONE Book per search ("You already have tried to Book
   * with this ID, please Search again"). The first booking to reach Book claims
   * the search; a claimed search is never served from cache or booked again.
   */
  bookedBy: Types.ObjectId | null;
  bookedAt: Date | null;
  createdAt: Date;
}

export const SEARCH_TTL_MINUTES = 30;
/** Reuse an identical search younger than this instead of calling the supplier. */
export const SEARCH_REUSE_MINUTES = 10;

const flightSearchSchema = new Schema<IFlightSearch>(
  {
    requestHash: { type: String, required: true, index: true },
    request: { type: Schema.Types.Mixed, required: true },
    offers: { type: Schema.Types.Mixed, default: () => [] },
    refs: { type: Schema.Types.Mixed, default: () => [], select: false },
    filters: { type: Schema.Types.Mixed, required: true },
    expiresAt: { type: Date, required: true, index: { expireAfterSeconds: 0 } },
    bookedBy: { type: Schema.Types.ObjectId, default: null },
    bookedAt: { type: Date, default: null },
  },
  { timestamps: { createdAt: true, updatedAt: false }, minimize: false },
);

export const FlightSearch: Model<IFlightSearch> =
  (models.FlightSearch as Model<IFlightSearch>) ?? model<IFlightSearch>("FlightSearch", flightSearchSchema);
