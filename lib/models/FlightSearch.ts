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
  },
  { timestamps: { createdAt: true, updatedAt: false }, minimize: false },
);

export const FlightSearch: Model<IFlightSearch> =
  (models.FlightSearch as Model<IFlightSearch>) ?? model<IFlightSearch>("FlightSearch", flightSearchSchema);
