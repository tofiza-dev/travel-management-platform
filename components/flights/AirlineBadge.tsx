/** Airline mark: the carrier code in a tinted tile (no third-party logo requests). */
const TINTS = [
  "bg-brand-50 text-brand-700 border-brand-100",
  "bg-emerald-50 text-emerald-700 border-emerald-100",
  "bg-amber-50 text-amber-700 border-amber-100",
  "bg-rose-50 text-rose-700 border-rose-100",
  "bg-violet-50 text-violet-700 border-violet-100",
  "bg-sky-50 text-sky-700 border-sky-100",
];

export default function AirlineBadge({ code, size = "md" }: { code: string; size?: "sm" | "md" }) {
  const tint = TINTS[[...code].reduce((a, c) => a + c.charCodeAt(0), 0) % TINTS.length];
  return (
    <span
      aria-hidden="true"
      className={`inline-flex items-center justify-center rounded-xl border font-bold shrink-0 ${tint} ${
        size === "sm" ? "w-8 h-8 text-[11px]" : "w-11 h-11 text-sm"
      }`}
    >
      {code}
    </span>
  );
}
