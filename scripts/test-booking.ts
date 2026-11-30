/** End-to-end exercise of the booking flow against the real database. */
import "./_local-db";

import mongoose from "mongoose";
import { connectDB } from "@/lib/db/connect";
import { Booking, Payment, Room, RoomInventory, LedgerEntry, Hotel } from "@/lib/models";
import {
  startBooking, confirmBooking, cancelBooking, releaseExpiredHolds, BookingError,
} from "@/lib/services/booking-flow";
import { InventoryConflictError, toNight, toDateKey } from "@/lib/services/inventory";
import { getRoomOffers } from "@/lib/services/public-hotels";

let failures = 0;
function check(label: string, pass: boolean, detail = "") {
  console.log(`  ${pass ? "PASS" : "FAIL"}  ${label.padEnd(56)} ${detail}`);
  if (!pass) failures++;
}

const day = (n: number) => {
  const d = new Date();
  d.setUTCHours(0, 0, 0, 0);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
};

async function freeUnits(roomId: string, dateKey: string) {
  const row = await RoomInventory.findOne({ roomId, date: toNight(dateKey) }).lean();
  if (!row) return null;
  return { total: row.unitsTotal, booked: row.unitsBooked, held: row.unitsHeld };
}

async function main() {
  await connectDB();
  const hotel = await Hotel.findOne({ name: /Peninsula/ }).lean();
  const room = await Room.findOne({ hotelId: hotel!._id, name: /Superior/ }).lean();
  const roomId = String(room!._id);
  // Anchored to a Friday so the window always straddles the seeded weekend
  // uplift — otherwise this run passes or fails depending on the day it runs.
  const firstFriday = [20, 21, 22, 23, 24, 25, 26].find(
    (n) => new Date(`${day(n)}T00:00:00.000Z`).getUTCDay() === 5,
  )!;
  const checkIn = day(firstFriday);
  const checkOut = day(firstFriday + 2);

  console.log(`\nRoom: ${room!.name} (${room!.totalUnits} units) · ${checkIn} → ${checkOut}`);

  // clean slate for this window
  await Booking.deleteMany({ roomId: room!._id, checkIn: { $gte: toNight(checkIn) } });
  await RoomInventory.updateMany(
    { roomId: room!._id, date: { $gte: toNight(checkIn), $lt: toNight(day(firstFriday + 3)) } },
    { $set: { unitsHeld: 0, unitsBooked: 0, closed: false, taxOverride: null } },
  );
  // One night carries its own tax & service charge; the other falls back to the room's.
  await RoomInventory.updateOne(
    { roomId: room!._id, date: toNight(checkIn) },
    {
      $set: { taxOverride: 777 },
      $setOnInsert: { hotelId: hotel!._id, unitsTotal: room!.totalUnits, unitsBooked: 0, unitsHeld: 0 },
    },
    { upsert: true },
  );

  const before = await freeUnits(roomId, checkIn);
  console.log(`  starting inventory: ${before!.total} total, ${before!.booked} booked, ${before!.held} held\n`);

  console.log("Holding");
  const ref = await startBooking({
    roomId, optionCodes: ["breakfast"], checkIn, checkOut,
    units: 1, adults: 2, children: 0,
  });
  check("startBooking returns a reference", /^TFZ[A-Z0-9]{6}$/.test(ref), ref);

  let booking = await Booking.findOne({ ref });
  check("booking is pending_payment", booking!.status === "pending_payment");
  check("hold has an expiry", booking!.holdExpiresAt != null,
    booking!.holdExpiresAt?.toISOString().slice(11, 19));

  let inv = await freeUnits(roomId, checkIn);
  check("one unit is held, none booked", inv!.held === 1 && inv!.booked === 0,
    `held ${inv!.held} booked ${inv!.booked}`);

  // Derived from the actual inventory rows, which carry weekend uplift, rather
  // than assuming a flat base price.
  const rows = await RoomInventory.find({
    roomId: room!._id,
    date: { $gte: toNight(checkIn), $lt: toNight(checkOut) },
  }).sort({ date: 1 }).lean();
  const expectedRoom = rows.reduce((sum, r) => sum + (r.priceOverride ?? room!.basePrice), 0);
  check("room total follows per-night rates, and nothing else",
    booking!.pricing.roomTotal === expectedRoom,
    `${booking!.pricing.roomTotal} = ${rows.map((r) => r.priceOverride ?? room!.basePrice).join(" + ")}`);

  const breakfast = room!.options.find((o) => o.code === "breakfast")!;
  check("the chosen extra is added on top, not folded into the rate",
    booking!.pricing.extrasTotal === breakfast.price * rows.length,
    `${booking!.pricing.extrasTotal} = ${breakfast.price} x ${rows.length} nights`);
  check("subtotal is the room plus its extras",
    booking!.pricing.subtotal === expectedRoom + booking!.pricing.extrasTotal,
    String(booking!.pricing.subtotal));
  check("a room is never priced per head",
    booking!.pricing.roomTotal === expectedRoom && booking!.guests.adults === 2,
    "2 guests, one room rate");
  check("weekend uplift is actually applied",
    rows.some((r) => r.priceOverride != null),
    rows.map((r) => `${toDateKey(r.date)}:${r.priceOverride ?? "base"}`).join(" "));
  const expectedTax = rows.reduce((sum, r) => sum + (r.taxOverride ?? room!.taxAndService ?? 0), 0);
  check("tax & service charge follows per-night overrides and the room default",
    booking!.pricing.taxes === expectedTax && rows.some((r) => r.taxOverride === 777),
    `${booking!.pricing.taxes} = ${rows.map((r) => r.taxOverride ?? room!.taxAndService ?? 0).join(" + ")}`);
  check("grand total is room, extras and tax & service charge",
    booking!.pricing.grandTotal === booking!.pricing.subtotal + expectedTax && booking!.pricing.serviceFee === 0,
    String(booking!.pricing.grandTotal));
  check("commission split adds up",
    booking!.pricing.commissionAmount + booking!.pricing.vendorEarning === booking!.pricing.grandTotal,
    `${booking!.pricing.commissionAmount} + ${booking!.pricing.vendorEarning} = ${booking!.pricing.grandTotal}`);

  console.log("\nOverselling");
  await RoomInventory.updateMany(
    { roomId: room!._id, date: { $gte: toNight(checkIn), $lt: toNight(checkOut) } },
    { $set: { unitsTotal: 1 } },
  );
  let blocked = false;
  try {
    await startBooking({ roomId, checkIn, checkOut, units: 1, adults: 2, children: 0 });
  } catch (e) {
    blocked = e instanceof BookingError || e instanceof InventoryConflictError;
  }
  check("a second hold on the last room is refused", blocked);
  const holdCount = await Booking.countDocuments({ roomId: room!._id, checkIn: toNight(checkIn), status: "pending_payment" });
  check("no orphan booking was written", holdCount === 1, `${holdCount} pending`);

  console.log("\nConfirming");
  const payment = await Payment.create({
    bookingId: booking!._id, tranId: `TEST-${ref}`,
    amount: booking!.pricing.grandTotal, currency: "BDT",
    status: "success", valId: "test", validatedAt: new Date(),
  });
  const first = await confirmBooking(String(booking!._id), String(payment._id));
  check("confirmBooking confirms", first.confirmed && !first.alreadyDone);

  const second = await confirmBooking(String(booking!._id), String(payment._id));
  check("a repeated confirm is a no-op (idempotent)", second.confirmed && second.alreadyDone);

  inv = await freeUnits(roomId, checkIn);
  check("held converts to booked", inv!.held === 0 && inv!.booked === 1,
    `held ${inv!.held} booked ${inv!.booked}`);

  booking = await Booking.findOne({ ref });
  check("status is confirmed", booking!.status === "confirmed");
  check("hold expiry cleared", booking!.holdExpiresAt === null);

  const ledger = await LedgerEntry.find({ bookingId: booking!._id }).lean();
  const earning = ledger.find((l) => l.type === "earning");
  const commission = ledger.find((l) => l.type === "commission");
  check("ledger has exactly two entries", ledger.length === 2, `${ledger.length} rows`);
  check("earning credits the vendor", earning!.amount === booking!.pricing.vendorEarning, `+${earning!.amount}`);
  check("commission debits the vendor", commission!.amount === -booking!.pricing.commissionAmount, `${commission!.amount}`);
  check("earning is not yet withdrawable", earning!.availableAt! > new Date(),
    `available ${earning!.availableAt!.toISOString().slice(0, 10)}`);

  console.log("\nAvailability now reflects the sale");
  const offers = await getRoomOffers(String(hotel!._id), checkIn, checkOut, 1);
  const thisRoom = offers[roomId];
  check("the sold-out room is offered as unavailable",
    !thisRoom.available, thisRoom.reason ?? "");

  console.log("\nCancelling");
  await cancelBooking(String(booking!._id), { id: null, role: "test" }, "automated test");
  booking = await Booking.findOne({ ref });
  check("status moves to refunded or cancelled",
    ["refunded", "cancelled"].includes(booking!.status), booking!.status);
  inv = await freeUnits(roomId, checkIn);
  check("the room goes back on sale", inv!.booked === 0, `booked ${inv!.booked}`);

  const after = await LedgerEntry.find({ bookingId: booking!._id }).lean();
  const net = after.reduce((s, l) => s + l.amount, 0);
  check("ledger nets to zero after a full refund", Math.abs(net) <= 1, `net ${net}`);

  console.log("\nHold expiry");
  const ref2 = await startBooking({
    roomId, checkIn, checkOut, units: 1, adults: 2, children: 0,
  });
  await Booking.updateOne({ ref: ref2 }, { $set: { holdExpiresAt: new Date(Date.now() - 1000) } });
  const released = await releaseExpiredHolds();
  const expired = await Booking.findOne({ ref: ref2 });
  check("the sweeper expires stale holds", released >= 1 && expired!.status === "expired",
    `released ${released}`);
  inv = await freeUnits(roomId, checkIn);
  check("expired holds free their units", inv!.held === 0, `held ${inv!.held}`);

  // tidy up
  await Booking.deleteMany({ ref: { $in: [ref, ref2] } });
  await Payment.deleteMany({ tranId: `TEST-${ref}` });
  await LedgerEntry.deleteMany({ bookingId: booking!._id });
  await RoomInventory.updateMany(
    { roomId: room!._id, date: { $gte: toNight(checkIn), $lt: toNight(day(firstFriday + 3)) } },
    { $set: { unitsTotal: room!.totalUnits, unitsHeld: 0, unitsBooked: 0, taxOverride: null } },
  );

  console.log(failures === 0 ? "\n✓ all booking checks passed\n" : `\n✗ ${failures} check(s) failed\n`);
  await mongoose.disconnect();
  process.exit(failures === 0 ? 0 : 1);
}

main().catch((e) => { console.error(e); process.exit(1); });
