import FlightDesk from "./FlightDesk";

/**
 * Stands in for every /flights route while `FEATURES.flights` is off.
 *
 * Flights are sold today, just not online: the page hands the customer to the
 * ticketing desk. It deliberately gives no way further into the flight
 * screens — those still take a customer through a checkout that takes no
 * payment and then tells them a flight is booked.
 */
export default function FlightsComingSoon() {
  return (
    <main className="relative min-h-screen flex items-center overflow-hidden bg-brand-900">
      <div
        className="absolute inset-0 bg-cover bg-center"
        style={{ backgroundImage: "url(/home-bg.jpg)" }}
        aria-hidden="true"
      />
      <div
        className="absolute inset-0"
        style={{
          background:
            "linear-gradient(180deg, rgba(10,30,80,0.70) 0%, rgba(10,30,80,0.50) 45%, rgba(10,30,80,0.65) 100%)",
        }}
        aria-hidden="true"
      />

      <div className="relative z-10 w-full max-w-5xl mx-auto px-4 sm:px-6 pt-32 pb-16 flex flex-col items-center gap-8">
        <div className="text-center">
          <h1 className="text-3xl sm:text-4xl lg:text-5xl font-bold text-white tracking-tight text-balance">
            Book Domestic &amp; International Flights
          </h1>
          <p className="mt-3 text-white/80 text-base sm:text-lg text-balance">
            Best available fares, ticketed by Tofiza&apos;s travel experts.
          </p>
        </div>

        <div className="w-full bg-white rounded-2xl shadow-2xl">
          <FlightDesk />
        </div>
      </div>
    </main>
  );
}
