const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

/** "YYYY-MM-DDTHH:mm[:ss]" airport-local wall clock → "05 Mar 2026, 14:30". No timezone shifting. */
export function fmtLocal(s: string | undefined | null, withTime = true): string {
  if (!s) return "—";
  const m = /^(\d{4})-(\d{2})-(\d{2})(?:T(\d{2}):(\d{2}))?/.exec(s);
  if (!m) return s;
  const date = `${m[3]} ${MONTHS[Number(m[2]) - 1] ?? m[2]} ${m[1]}`;
  return withTime && m[4] ? `${date}, ${m[4]}:${m[5]}` : date;
}

export function fmtDuration(min: number): string {
  return `${Math.floor(min / 60)}h ${String(min % 60).padStart(2, "0")}m`;
}

/** "3h", "2d" — coarse age for queues. */
export function ageOf(iso: string): string {
  const mins = Math.max(0, Math.floor((Date.now() - new Date(iso).getTime()) / 60000));
  if (mins < 60) return `${mins}m`;
  if (mins < 60 * 48) return `${Math.floor(mins / 60)}h`;
  return `${Math.floor(mins / 1440)}d`;
}

export const ATTENTION_LABELS: Record<string, string> = {
  outcome_unknown: "Outcome unknown",
  ticketing_failed: "Ticketing failed",
  cancel_failed: "Cancel failed",
  refund_failed: "Refund failed",
  paid_after_expiry: "Paid after expiry",
  price_mismatch: "Price mismatch",
};
