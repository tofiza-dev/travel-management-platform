import { Schema, model, models, type Model, type Types } from "mongoose";

/**
 * One row per flight-supplier HTTP call. Bodies are stored REDACTED (passport
 * numbers, DOB, phone, email, document copies, tokens, passwords) — see
 * lib/flights/supplier/redact.ts. Rows tied to a booking are kept; the rest
 * expire after 30 days.
 */
export interface ISupplierCallLog {
  _id: Types.ObjectId;
  endpoint: string;             // "search" | "reprice" | "book" | …
  flightBookingId: Types.ObjectId | null;
  uniqueTransID: string | null;
  apiRef: number | null;
  timeTicks: string | null;
  httpStatus: number | null;
  ok: boolean;
  errorCode: string | null;
  message: string | null;
  durationMs: number;
  request: unknown;
  response: unknown;
  expiresAt: Date | null;       // null ⇒ keep
  createdAt: Date;
}

const supplierCallLogSchema = new Schema<ISupplierCallLog>(
  {
    endpoint: { type: String, required: true, index: true },
    flightBookingId: { type: Schema.Types.ObjectId, ref: "FlightBooking", default: null, index: true },
    uniqueTransID: { type: String, default: null, index: true },
    apiRef: { type: Number, default: null },
    timeTicks: { type: String, default: null },
    httpStatus: { type: Number, default: null },
    ok: { type: Boolean, required: true },
    errorCode: { type: String, default: null },
    message: { type: String, default: null },
    durationMs: { type: Number, required: true },
    request: { type: Schema.Types.Mixed, default: null },
    response: { type: Schema.Types.Mixed, default: null },
    expiresAt: { type: Date, default: null, index: { expireAfterSeconds: 0 } },
  },
  { timestamps: { createdAt: true, updatedAt: false }, minimize: false },
);

export const SupplierCallLog: Model<ISupplierCallLog> =
  (models.SupplierCallLog as Model<ISupplierCallLog>) ??
  model<ISupplierCallLog>("SupplierCallLog", supplierCallLogSchema);
