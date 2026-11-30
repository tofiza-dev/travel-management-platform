import { Schema, model, models, type Model, type Types } from "mongoose";

/**
 * Our margin on top of the supplier fare.
 *
 * A rule matches on any combination of plating airline, origin and destination
 * (null = any). The most specific matching active rule wins (airline + origin +
 * destination beats airline + origin, which beats airline alone, …); ties go to
 * the most recently updated. No match ⇒ no markup.
 *
 * Applied to the supplier BASE fare (never taxes), per ticketed passenger:
 *   percent → round(base × value / 100), capped by maxAmount when set
 *   flat    → value
 * Lap infants (INF) are excluded unless `applyToInfants` is set.
 * See lib/flights/pricing.ts for the single implementation.
 */
export const MARKUP_TYPES = ["percent", "flat"] as const;
export type MarkupType = (typeof MARKUP_TYPES)[number];

export interface IFlightMarkupRule {
  _id: Types.ObjectId;
  name: string;
  active: boolean;
  airlineCode: string | null; // 2-letter IATA plating carrier
  origin: string | null;      // IATA airport of the first departure
  destination: string | null; // IATA airport of the first leg's arrival
  type: MarkupType;
  value: number;              // percent (0–100) or BDT
  maxAmount: number | null;   // per passenger cap for percent rules
  applyToInfants: boolean;
  validFrom: Date | null;     // booking date window, optional
  validTo: Date | null;
  updatedBy?: Types.ObjectId | null;
  createdAt: Date;
  updatedAt: Date;
}

const iata = (len: number) => ({
  type: String,
  default: null,
  uppercase: true,
  trim: true,
  validate: { validator: (v: string | null) => v === null || new RegExp(`^[A-Z0-9]{${len}}$`).test(v) },
});

const flightMarkupRuleSchema = new Schema<IFlightMarkupRule>(
  {
    name: { type: String, required: true, trim: true, maxlength: 80 },
    active: { type: Boolean, default: true, index: true },
    airlineCode: iata(2),
    origin: iata(3),
    destination: iata(3),
    type: { type: String, enum: MARKUP_TYPES, required: true },
    value: { type: Number, required: true, min: 0 },
    maxAmount: { type: Number, default: null, min: 0 },
    applyToInfants: { type: Boolean, default: false },
    validFrom: { type: Date, default: null },
    validTo: { type: Date, default: null },
    updatedBy: { type: Schema.Types.ObjectId, ref: "User", default: null },
  },
  { timestamps: true },
);

export const FlightMarkupRule: Model<IFlightMarkupRule> =
  (models.FlightMarkupRule as Model<IFlightMarkupRule>) ??
  model<IFlightMarkupRule>("FlightMarkupRule", flightMarkupRuleSchema);
