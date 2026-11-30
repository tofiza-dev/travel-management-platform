/**
 * Passenger + contact validation for the flight booking.
 *
 * ── Form field naming (for the UI) ──────────────────────────────────────────
 * One block per passenger slot, index = position in `paxSlots(searchRequest)`:
 * adults first, then children (in search order), then lap infants, then
 * infants with a seat. `paxSlotsFor(request)` returns the same list so the UI
 * can render the right number of blocks with the right labels.
 *
 *   pax[0].paxType            optional; if sent it must equal the slot's type
 *   pax[0].title              Mr | Mrs | Ms  (adults) · Mstr | Miss (child/infant)
 *   pax[0].firstName
 *   pax[0].lastName
 *   pax[0].gender             Male | Female
 *   pax[0].dateOfBirth        YYYY-MM-DD
 *   pax[0].nationality        ISO-2, e.g. BD
 *   pax[0].documentNumber     passport no. (required unless the offer is domestic)
 *   pax[0].documentExpiry     YYYY-MM-DD
 *   pax[0].documentCountry    issuing country, ISO-2
 *   pax[0].frequentFlyerNumber  optional
 *
 *   contact.email
 *   contact.phone             digits only (spaces / dashes are stripped)
 *   contact.phoneCountryCode  "+880"
 *   contact.countryCode       ISO-2
 *   contact.city              optional
 *
 * Errors come back keyed by those same names (`pax[1].dateOfBirth`,
 * `contact.email`, …) so the UI can put each message next to its input.
 * Passenger-level problems that are not about one field use `pax[i]`.
 */
import { z } from "zod";
import type {
  ContactInput, FlightOffer, FlightSearchRequest, PassengerInput, PaxType,
} from "./types";

// ─── Pax slots ───────────────────────────────────────────────────────────────

/** CHD 5–11, CNN 2–4 (by the age given at search time). */
export function childPaxType(age: number): PaxType {
  return age >= 5 ? "CHD" : "CNN";
}

/** The ordered passenger types a booking made from this search must contain. */
export function paxSlotsFor(request: FlightSearchRequest): PaxType[] {
  const lapInfants = Math.max(0, request.infants - request.infantsWithSeat);
  return [
    ...Array<PaxType>(request.adults).fill("ADT"),
    ...request.childAges.map(childPaxType),
    ...Array<PaxType>(lapInfants).fill("INF"),
    ...Array<PaxType>(request.infantsWithSeat).fill("INS"),
  ];
}

// ─── Dates ───────────────────────────────────────────────────────────────────

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

function parseDate(s: string): Date | null {
  if (!DATE_RE.test(s)) return null;
  const d = new Date(`${s}T00:00:00.000Z`);
  if (Number.isNaN(d.getTime()) || d.toISOString().slice(0, 10) !== s) return null;
  return d;
}

/** Whole years between `dob` and `on` (both UTC dates). */
export function ageOn(dob: Date, on: Date): number {
  let age = on.getUTCFullYear() - dob.getUTCFullYear();
  const beforeBirthday =
    on.getUTCMonth() < dob.getUTCMonth() ||
    (on.getUTCMonth() === dob.getUTCMonth() && on.getUTCDate() < dob.getUTCDate());
  if (beforeBirthday) age--;
  return age;
}

const AGE_RANGE: Record<PaxType, [number, number]> = {
  ADT: [12, 120],
  CHD: [5, 11],
  CNN: [2, 4],
  INF: [0, 1],
  INS: [0, 1],
};

export interface ValidationContext {
  offer: Pick<FlightOffer, "legs" | "domestic">;
  searchRequest: FlightSearchRequest;
  /** For tests / deterministic runs. */
  now?: Date;
}

function firstDeparture(ctx: ValidationContext): Date {
  const d = ctx.offer.legs[0]?.segments[0]?.departure ?? ctx.offer.legs[0]?.departure;
  return parseDate((d ?? "").slice(0, 10)) ?? parseDate(ctx.searchRequest.routes[0].departureDate)!;
}

function lastArrival(ctx: ValidationContext): Date {
  const leg = ctx.offer.legs[ctx.offer.legs.length - 1];
  const seg = leg?.segments[leg.segments.length - 1];
  return parseDate((seg?.arrival ?? leg?.arrival ?? "").slice(0, 10)) ?? firstDeparture(ctx);
}

function addMonths(d: Date, months: number): Date {
  const out = new Date(d.getTime());
  out.setUTCMonth(out.getUTCMonth() + months);
  return out;
}

// ─── Field schemas ───────────────────────────────────────────────────────────

const NAME_RE = /^[A-Za-z][A-Za-z '\-]*$/;
const iso2 = z
  .string()
  .trim()
  .transform((s) => s.toUpperCase())
  .pipe(z.string().regex(/^[A-Z]{2}$/, "Use a 2-letter country code"));

const nameField = (label: string) =>
  z
    .string()
    .transform((s) => s.trim().replace(/\s+/g, " "))
    .pipe(
      z
        .string()
        .min(1, `${label} is required`)
        .max(40, `${label} is too long (40 characters max)`)
        .regex(NAME_RE, `${label}: use English letters, spaces, hyphens and apostrophes only`),
    );

const optionalStr = z
  .string()
  .optional()
  .transform((s) => (s ?? "").trim());

const rawPassenger = z.object({
  paxType: z.enum(["ADT", "CHD", "CNN", "INF", "INS"]).optional(),
  title: z.enum(["Mr", "Mrs", "Ms", "Mstr", "Miss"], "Choose a title"),
  firstName: nameField("First name"),
  lastName: nameField("Last name"),
  gender: z.enum(["Male", "Female"], "Choose a gender"),
  dateOfBirth: z.string().trim(),
  nationality: iso2,
  documentNumber: optionalStr,
  documentExpiry: optionalStr,
  documentCountry: optionalStr,
  frequentFlyerNumber: optionalStr,
});
type RawPassenger = z.infer<typeof rawPassenger>;

const contactSchema = z.object({
  email: z.string().trim().toLowerCase().pipe(z.email("Enter a valid email address")),
  phone: z
    .string()
    .transform((s) => s.replace(/[\s\-().]/g, ""))
    .pipe(z.string().regex(/^\d{6,14}$/, "Phone number must be 6–14 digits")),
  phoneCountryCode: z
    .string()
    .trim()
    .regex(/^\+\d{1,4}$/, "Country code looks like +880"),
  countryCode: iso2,
  city: optionalStr.pipe(z.string().max(60, "City is too long")),
});

// ─── Public API ──────────────────────────────────────────────────────────────

export type FieldErrors = Record<string, string[]>;

export type ParseResult<T> =
  | { ok: true; data: T }
  | { ok: false; message: string; fieldErrors: FieldErrors };

function addErr(errors: FieldErrors, key: string, msg: string) {
  (errors[key] ??= []).push(msg);
}

function firstMessage(errors: FieldErrors): string {
  return Object.values(errors).flat()[0] ?? "Please check the highlighted fields.";
}

function titleOk(paxType: PaxType, title: string): boolean {
  return paxType === "ADT" ? ["Mr", "Mrs", "Ms"].includes(title) : ["Mstr", "Miss"].includes(title);
}

const MALE_TITLES = ["Mr", "Mstr"];

/**
 * Validates one passenger list against the booking's search + offer. `raw` may
 * be partially untyped (it comes from a form); the result is the clean
 * `PassengerInput[]` to store. Keys in `fieldErrors` look like `pax[2].firstName`.
 */
export function validatePassengers(raw: unknown, ctx: ValidationContext): ParseResult<PassengerInput[]> {
  const errors: FieldErrors = {};
  const slots = paxSlotsFor(ctx.searchRequest);
  const list = Array.isArray(raw) ? raw : [];

  if (list.length !== slots.length) {
    addErr(errors, "pax", `Expected ${slots.length} passenger${slots.length === 1 ? "" : "s"} but received ${list.length}.`);
    return { ok: false, message: firstMessage(errors), fieldErrors: errors };
  }

  const today = ctx.now ?? new Date();
  const departs = firstDeparture(ctx);
  const arrives = lastArrival(ctx);
  const minExpiry = addMonths(arrives, 6);
  const out: PassengerInput[] = [];

  list.forEach((item, i) => {
    const key = (f: string) => `pax[${i}].${f}`;
    const slot = slots[i];
    const parsed = rawPassenger.safeParse(item);
    if (!parsed.success) {
      for (const issue of parsed.error.issues) {
        addErr(errors, key(String(issue.path[0] ?? "")).replace(/\.$/, ""), issue.message);
      }
      return;
    }
    const p: RawPassenger = parsed.data;
    let bad = false;
    const err = (field: string, msg: string) => { bad = true; addErr(errors, key(field), msg); };

    if (p.paxType && p.paxType !== slot) err("paxType", `Passenger ${i + 1} must be ${slot}.`);

    if (!titleOk(slot, p.title)) {
      err("title", slot === "ADT" ? "Adults use Mr, Mrs or Ms." : "Children and infants use Mstr or Miss.");
    } else if (MALE_TITLES.includes(p.title) !== (p.gender === "Male")) {
      err("gender", "Title and gender do not match.");
    }

    if (`${p.firstName}${p.lastName}`.length > 50) {
      err("lastName", "First and last name together may not exceed 50 characters.");
    }

    // Date of birth vs pax type, measured on the first departure date.
    const dob = parseDate(p.dateOfBirth);
    if (!dob) {
      err("dateOfBirth", "Enter the date of birth as YYYY-MM-DD.");
    } else if (dob.getTime() > today.getTime()) {
      err("dateOfBirth", "Date of birth cannot be in the future.");
    } else {
      const age = ageOn(dob, departs);
      const [min, max] = AGE_RANGE[slot];
      if (age < min || age > max) {
        const label = { ADT: "an adult (12+)", CHD: "a child (5–11)", CNN: "a child (2–4)", INF: "an infant (under 2)", INS: "an infant (under 2)" }[slot];
        err("dateOfBirth", `On the departure date this passenger would be ${age}, but this seat is for ${label}.`);
      }
    }

    // Travel document
    const anyDoc = Boolean(p.documentNumber || p.documentExpiry || p.documentCountry);
    let document: PassengerInput["document"] = null;
    if (!ctx.offer.domestic || anyDoc) {
      const docNumber = p.documentNumber.toUpperCase().replace(/\s+/g, "");
      if (!/^[A-Z0-9]{5,15}$/.test(docNumber)) {
        err("documentNumber", "Passport number must be 5–15 letters or digits.");
      }
      const expiry = parseDate(p.documentExpiry);
      if (!expiry) {
        err("documentExpiry", "Enter the passport expiry as YYYY-MM-DD.");
      } else if (expiry.getTime() < minExpiry.getTime()) {
        err("documentExpiry", "The passport must be valid for at least 6 months after your last flight.");
      }
      const issuing = iso2.safeParse(p.documentCountry);
      if (!issuing.success) err("documentCountry", "Choose the passport's issuing country.");

      if (expiry && issuing.success && /^[A-Z0-9]{5,15}$/.test(docNumber) && expiry.getTime() >= minExpiry.getTime()) {
        document = {
          number: docNumber,
          expiry: p.documentExpiry,
          issuingCountry: issuing.data,
          nationality: p.nationality,
        };
      }
    }

    if (p.frequentFlyerNumber && !/^[A-Za-z0-9]{3,20}$/.test(p.frequentFlyerNumber)) {
      err("frequentFlyerNumber", "Frequent-flyer number looks wrong.");
    }

    if (!bad) {
      out.push({
        paxType: slot,
        title: p.title,
        firstName: p.firstName,
        lastName: p.lastName,
        gender: p.gender,
        dateOfBirth: p.dateOfBirth,
        nationality: p.nationality,
        document,
        ...(p.frequentFlyerNumber ? { frequentFlyerNumber: p.frequentFlyerNumber } : {}),
      });
    }
  });

  if (Object.keys(errors).length) return { ok: false, message: firstMessage(errors), fieldErrors: errors };
  return { ok: true, data: out };
}

export function validateContact(raw: unknown): ParseResult<ContactInput> {
  const parsed = contactSchema.safeParse(raw);
  if (!parsed.success) {
    const errors: FieldErrors = {};
    for (const issue of parsed.error.issues) {
      addErr(errors, `contact.${String(issue.path[0] ?? "")}`, issue.message);
    }
    return { ok: false, message: firstMessage(errors), fieldErrors: errors };
  }
  const d = parsed.data;
  return {
    ok: true,
    data: {
      email: d.email,
      phone: d.phone,
      phoneCountryCode: d.phoneCountryCode,
      countryCode: d.countryCode,
      ...(d.city ? { city: d.city } : {}),
    },
  };
}

/** Validates passengers + contact together (errors merged). */
export function validateBookingDetails(
  passengers: unknown,
  contact: unknown,
  ctx: ValidationContext,
): ParseResult<{ passengers: PassengerInput[]; contact: ContactInput }> {
  const p = validatePassengers(passengers, ctx);
  const c = validateContact(contact);
  if (p.ok && c.ok) return { ok: true, data: { passengers: p.data, contact: c.data } };
  const fieldErrors = { ...(p.ok ? {} : p.fieldErrors), ...(c.ok ? {} : c.fieldErrors) };
  return { ok: false, message: firstMessage(fieldErrors), fieldErrors };
}

// ─── FormData ────────────────────────────────────────────────────────────────

const PAX_KEY = /^pax\[(\d+)\]\.(\w+)$/;
const CONTACT_KEY = /^contact\.(\w+)$/;

/** Collects `pax[i].field` and `contact.field` entries into plain objects. */
export function collectFormFields(formData: FormData): { pax: Record<string, string>[]; contact: Record<string, string> } {
  const pax: Record<string, string>[] = [];
  const contact: Record<string, string> = {};
  for (const [k, v] of formData.entries()) {
    if (typeof v !== "string") continue;
    const m = PAX_KEY.exec(k);
    if (m) {
      const idx = Number(m[1]);
      if (idx > 20) continue; // never allocate a huge sparse array from a hostile form
      (pax[idx] ??= {})[m[2]] = v;
      continue;
    }
    const c = CONTACT_KEY.exec(k);
    if (c) contact[c[1]] = v;
  }
  // Fill holes so the count check reports a missing block instead of crashing.
  for (let i = 0; i < pax.length; i++) pax[i] ??= {};
  return { pax, contact };
}

export function parsePassengersForm(
  formData: FormData,
  booking: { offer: ValidationContext["offer"]; searchRequest: FlightSearchRequest },
): ParseResult<PassengerInput[]> {
  return validatePassengers(collectFormFields(formData).pax, {
    offer: booking.offer,
    searchRequest: booking.searchRequest,
  });
}

export function parseContactForm(formData: FormData): ParseResult<ContactInput> {
  return validateContact(collectFormFields(formData).contact);
}

export function parseBookingDetailsForm(
  formData: FormData,
  booking: { offer: ValidationContext["offer"]; searchRequest: FlightSearchRequest },
): ParseResult<{ passengers: PassengerInput[]; contact: ContactInput }> {
  const f = collectFormFields(formData);
  return validateBookingDetails(f.pax, f.contact, { offer: booking.offer, searchRequest: booking.searchRequest });
}
