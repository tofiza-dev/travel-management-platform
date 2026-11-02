import { Phone, Mail, Plane } from "lucide-react";
import { CONTACT } from "@/lib/config/contact";

const DESK = CONTACT.ticketing;

const EMAIL_BODY = [
  "From:",
  "To:",
  "Departure date:",
  "Return date (if any):",
  "Passengers (adults / children / infants):",
  "Cabin class:",
  "Contact number:",
].join("\n");

const mailto = `mailto:${DESK.email}?subject=${encodeURIComponent("Flight booking request")}&body=${encodeURIComponent(
  `Hello Tofiza ticketing team,\n\nI would like to book a flight.\n\n${EMAIL_BODY}\n`,
)}`;

/**
 * Flight booking as it actually works today: online booking is coming soon,
 * and until then our ticketing desk books it by hand. Shown in the homepage
 * Flight tab and on /flights while `FEATURES.flights` is off, so both places
 * tell a customer the same thing.
 */
export default function FlightDesk({ headingLevel = "h2" }: { headingLevel?: "h1" | "h2" }) {
  const Heading = headingLevel;

  return (
    <div className="flex flex-col items-center text-center py-12 sm:py-14 px-6">
      <div className="w-14 h-14 rounded-full bg-brand-50 flex items-center justify-center mb-4">
        <Plane size={26} className="ih-fly text-brand-500" />
      </div>
      <Heading className="text-xl sm:text-2xl font-bold text-slate-900 tracking-tight">
        Online flight booking is coming soon
      </Heading>
      <p className="mt-2 text-slate-500 text-sm sm:text-[15px] max-w-md leading-relaxed">
        Until then, our ticketing team books domestic and international flights for you. Just call
        or email us.
      </p>

      <div className="mt-7 flex flex-col sm:flex-row gap-3 w-full sm:w-auto">
        <a
          href={`tel:${DESK.phoneE164}`}
          className="flex items-center justify-center gap-2.5 h-12 px-6 rounded-xl bg-secondary-500 hover:bg-secondary-600 active:bg-secondary-700 text-white text-[15px] font-semibold shadow-sm hover:shadow-md transition-all"
        >
          <Phone size={17} />
          Call <span className="tabular-nums">{DESK.phone}</span>
        </a>
        <a
          href={mailto}
          className="flex items-center justify-center gap-2.5 h-12 px-6 rounded-xl border-2 border-secondary-500 text-secondary-600 hover:bg-secondary-50 text-[15px] font-semibold transition-colors"
        >
          <Mail size={17} />
          {DESK.email}
        </a>
      </div>
    </div>
  );
}
