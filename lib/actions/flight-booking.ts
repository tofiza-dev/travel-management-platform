"use server";

/**
 * Server actions for the flight booking UI — thin wrappers over
 * lib/flights/booking-flow.ts. Every action re-checks `canUseFlights()` (except
 * the staff ones, which are gated by `requirePlatform` and must keep working
 * for money that is already in flight even if the module is switched off),
 * parses input with zod, checks ownership and takes every price from our DB.
 *
 * ── URL scheme ──────────────────────────────────────────────────────────────
 *   /book/flight/[ref]/passengers     passenger + contact form (price-change banner here)
 *   /book/flight/[ref]/payment        review, countdown to `payBefore`, "Pay" button
 *   /book/flight/[ref]/confirmation   status page — polls while `ticketing`
 *   Gateway callbacks land on /confirmation, or /payment?error=… when payment failed.
 *
 * ── Form actions (React `useActionState(action, idleState)`) ────────────────
 *   startFlightBookingAction   fields: offerId                  → redirects to /passengers
 *   acceptFlightPriceAction    fields: ref
 *   savePassengersAction       fields: ref, acceptPrice? ("1"), pax[i].*, contact.*  → redirects to /payment
 *   holdAndPayAction           fields: ref                      → ok:true, data.gatewayUrl (navigate to it)
 *   cancelFlightAction         fields: ref, reason?
 *   Failures: `{ ok:false, message, fieldErrors }`. `fieldErrors.code[0]` carries the machine code
 *   (search_expired | unavailable | price_changed | price_not_accepted | window_expired |
 *   deadline_too_close | outcome_unknown | …) so the UI can branch (e.g. send the user back to search).
 *
 * ── Staff actions (platform roles) — fields: id, plus ──────────────────────
 *   retryTicketingAction · reconcileFlightAction · refreshPnrAction
 *   markFlightResolvedAction (note) · cancelFlightHoldStaffAction (reason)
 *   recordFlightRefundAction (amount, note, manual?)  — super_admin / finance only
 */
import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { z } from "zod";
import { getSessionUser, requirePlatform } from "@/lib/auth/guards";
import { canUseFlights } from "@/lib/flights/access";
import {
  FlightBookingError, acceptPriceChange, cancelFlightHold, holdOrPrepare, loadOwnedFlightBooking,
  saveFlightPassengers, staffCancelHold, staffMarkResolved, staffReconcile, staffRecordRefund,
  staffRefreshPnr, staffRetryTicketing, startFlightBooking, startFlightPayment,
} from "@/lib/flights/booking-flow";
import { parseBookingDetailsForm } from "@/lib/flights/validation";
import { clientIp } from "@/lib/utils/client-ip";
import { fail, fromZod, succeed, type ActionState } from "./_result";

const refSchema = z.string().trim().regex(/^TFZF[A-Z0-9]{8}$/i, "Invalid booking reference");
const idSchema = z.string().trim().regex(/^[a-f0-9]{24}$/i, "Invalid booking id");

const NOT_AVAILABLE = "Flight booking is not available right now.";

function failFrom(error: unknown, fallback: string): ActionState<never> {
  if (error instanceof FlightBookingError) return fail(error.message, { code: [error.code] });
  console.error("[flight-booking] action failed:", error);
  return fail(fallback);
}

function field(formData: FormData, name: string): string {
  const v = formData.get(name);
  return typeof v === "string" ? v : "";
}

// ─── Customer actions ────────────────────────────────────────────────────────

/** Reprices the chosen offer, creates the draft and sends the customer to the passenger form. */
export async function startFlightBookingAction(_prev: ActionState, formData: FormData): Promise<ActionState> {
  if (!(await canUseFlights())) return fail(NOT_AVAILABLE);
  const parsed = z.string().trim().min(3).max(100).regex(/^[A-Za-z0-9._-]+$/).safeParse(field(formData, "offerId"));
  if (!parsed.success) return fail("That fare is no longer available.", { code: ["search_expired"] });

  const user = await getSessionUser();
  let ref: string;
  try {
    const started = await startFlightBooking({
      offerId: parsed.data,
      customerId: user?.id ?? null,
      ip: (await clientIp()) ?? null,
    });
    ref = started.ref;
  } catch (error) {
    return failFrom(error, "Could not start that booking. Please try again.");
  }
  redirect(`/book/flight/${ref}/passengers`);
}

/** The customer clicked "Continue at ৳X" after a fare change. */
export async function acceptFlightPriceAction(_prev: ActionState, formData: FormData): Promise<ActionState> {
  if (!(await canUseFlights())) return fail(NOT_AVAILABLE);
  const ref = refSchema.safeParse(field(formData, "ref"));
  if (!ref.success) return fromZod(ref.error);
  const booking = await loadOwnedFlightBooking(ref.data);
  if (!booking) return fail("We could not find that booking.");
  try {
    await acceptPriceChange(booking.ref);
  } catch (error) {
    return failFrom(error, "Could not confirm the new price.");
  }
  revalidatePath(`/book/flight/${booking.ref}/passengers`);
  return succeed("Price confirmed.");
}

export async function savePassengersAction(_prev: ActionState, formData: FormData): Promise<ActionState> {
  if (!(await canUseFlights())) return fail(NOT_AVAILABLE);
  const ref = refSchema.safeParse(field(formData, "ref"));
  if (!ref.success) return fromZod(ref.error);

  const booking = await loadOwnedFlightBooking(ref.data);
  if (!booking) return fail("We could not find that booking.");
  if (booking.status !== "draft" && booking.status !== "details_complete") {
    return fail("This booking is no longer being edited.", { code: ["invalid_state"] });
  }

  const parsed = parseBookingDetailsForm(formData, booking);
  if (!parsed.ok) return fail(parsed.message, parsed.fieldErrors);

  const user = await getSessionUser();
  try {
    if (["1", "on", "true"].includes(field(formData, "acceptPrice"))) {
      await acceptPriceChange(booking.ref);
    }
    await saveFlightPassengers(booking.ref, parsed.data.passengers, parsed.data.contact, {
      customerId: user?.id ?? null,
    });
  } catch (error) {
    return failFrom(error, "Could not save the passenger details.");
  }
  redirect(`/book/flight/${booking.ref}/payment`);
}

type PayState = ActionState<{ gatewayUrl: string }>;

/**
 * Holds the seats (if the fare is hold-then-ticket) and opens the gateway
 * session. The amount is always the stored `pricing.grandTotal`.
 */
export async function holdAndPayAction(_prev: PayState, formData: FormData): Promise<PayState> {
  if (!(await canUseFlights())) return fail(NOT_AVAILABLE);
  const ref = refSchema.safeParse(field(formData, "ref"));
  if (!ref.success) return fromZod(ref.error);
  const booking = await loadOwnedFlightBooking(ref.data);
  if (!booking) return fail("We could not find that booking.");

  try {
    const held = await holdOrPrepare(booking.ref);
    if (!held.ok) {
      revalidatePath(`/book/flight/${booking.ref}/payment`);
      if (held.reason === "price_changed") {
        return fail("The fare changed. Please review the new price before paying.", { code: ["price_changed"] });
      }
      return fail(held.message, { code: [held.reason] });
    }
    const { gatewayUrl } = await startFlightPayment(booking.ref);
    return succeed(undefined, { gatewayUrl });
  } catch (error) {
    revalidatePath(`/book/flight/${booking.ref}/payment`);
    return failFrom(error, "Could not start the payment. Please try again.");
  }
}

export async function cancelFlightAction(_prev: ActionState, formData: FormData): Promise<ActionState> {
  if (!(await canUseFlights())) return fail(NOT_AVAILABLE);
  const ref = refSchema.safeParse(field(formData, "ref"));
  if (!ref.success) return fromZod(ref.error);
  const booking = await loadOwnedFlightBooking(ref.data);
  if (!booking) return fail("We could not find that booking.");

  const user = await getSessionUser();
  const reason = field(formData, "reason").trim().slice(0, 200) || "Cancelled by customer";
  try {
    const result = await cancelFlightHold(booking.ref, {
      by: user?.id ?? null,
      byRole: user ? "customer" : "guest",
      reason,
      actor: user,
    });
    revalidatePath(`/book/flight/${booking.ref}/confirmation`);
    revalidatePath("/account/bookings");
    if (!result.ok) {
      return fail("We could not release the seats just now. Your booking is unchanged — please try again or contact support.");
    }
    return succeed("Booking cancelled.");
  } catch (error) {
    return failFrom(error, "Could not cancel that booking.");
  }
}

// ─── Staff actions ───────────────────────────────────────────────────────────

const STAFF = ["super_admin", "ops", "support"] as const;
const FINANCE = ["super_admin", "finance"] as const;

function refresh(id: string) {
  revalidatePath("/admin/flights");
  revalidatePath(`/admin/flights/${id}`);
}

function staffId(formData: FormData) {
  return idSchema.safeParse(field(formData, "id"));
}

export async function retryTicketingAction(_prev: ActionState, formData: FormData): Promise<ActionState> {
  const staff = await requirePlatform([...STAFF]);
  const id = staffId(formData);
  if (!id.success) return fromZod(id.error);
  try {
    const r = await staffRetryTicketing(id.data, staff);
    refresh(id.data);
    return succeed(
      r.result === "already_issued"
        ? "The supplier had already issued the tickets — recorded."
        : `Ticketing retried: ${r.state}.`,
    );
  } catch (error) {
    refresh(id.data);
    return failFrom(error, "Could not retry ticketing.");
  }
}

export async function reconcileFlightAction(_prev: ActionState, formData: FormData): Promise<ActionState> {
  const staff = await requirePlatform([...STAFF]);
  const id = staffId(formData);
  if (!id.success) return fromZod(id.error);
  try {
    const r = await staffReconcile(id.data, staff);
    refresh(id.data);
    return succeed(`Reconcile: ${r.state}${r.detail ? ` (${r.detail})` : ""}.`);
  } catch (error) {
    return failFrom(error, "Could not reconcile.");
  }
}

export async function refreshPnrAction(_prev: ActionState, formData: FormData): Promise<ActionState> {
  const staff = await requirePlatform([...STAFF]);
  const id = staffId(formData);
  if (!id.success) return fromZod(id.error);
  try {
    const r = await staffRefreshPnr(id.data, staff);
    refresh(id.data);
    return succeed(`PNR status: ${r.status}${r.ticketingDeadline ? ` · deadline ${r.ticketingDeadline.toISOString()}` : ""}.`);
  } catch (error) {
    return failFrom(error, "Could not refresh the PNR.");
  }
}

export async function markFlightResolvedAction(_prev: ActionState, formData: FormData): Promise<ActionState> {
  const staff = await requirePlatform([...STAFF]);
  const id = staffId(formData);
  if (!id.success) return fromZod(id.error);
  const text = z.string().trim().min(3, "Add a short note").max(500).safeParse(field(formData, "note"));
  if (!text.success) return fromZod(text.error);
  try {
    await staffMarkResolved(id.data, staff, text.data);
    refresh(id.data);
    return succeed("Marked as resolved.");
  } catch (error) {
    return failFrom(error, "Could not mark as resolved.");
  }
}

export async function cancelFlightHoldStaffAction(_prev: ActionState, formData: FormData): Promise<ActionState> {
  const staff = await requirePlatform([...STAFF]);
  const id = staffId(formData);
  if (!id.success) return fromZod(id.error);
  const reason = z.string().trim().min(3, "Add a reason").max(200).safeParse(field(formData, "reason"));
  if (!reason.success) return fromZod(reason.error);
  try {
    const r = await staffCancelHold(id.data, staff, reason.data);
    refresh(id.data);
    return r.ok ? succeed("Hold cancelled.") : fail("The supplier did not confirm the cancel — the hold was kept and flagged.");
  } catch (error) {
    return failFrom(error, "Could not cancel the hold.");
  }
}

export async function recordFlightRefundAction(_prev: ActionState, formData: FormData): Promise<ActionState> {
  const staff = await requirePlatform([...FINANCE]);
  const id = staffId(formData);
  if (!id.success) return fromZod(id.error);
  const input = z
    .object({
      amount: z.coerce.number().int("Whole taka only").positive("Enter an amount"),
      note: z.string().trim().min(3, "Add a note").max(255),
    })
    .safeParse({ amount: field(formData, "amount"), note: field(formData, "note") });
  if (!input.success) return fromZod(input.error);
  const manual = ["1", "on", "true"].includes(field(formData, "manual"));
  try {
    const r = await staffRecordRefund(id.data, staff, input.data.amount, input.data.note, { manual });
    refresh(id.data);
    return succeed(`Refunded ৳${r.refunded.toLocaleString("en-BD")}${r.gatewayRef ? ` (ref ${r.gatewayRef})` : ""}.`);
  } catch (error) {
    refresh(id.data);
    return failFrom(error, "Could not record the refund.");
  }
}
