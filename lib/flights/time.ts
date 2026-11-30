/**
 * Time handling for the supplier's wall-clock strings.
 *
 * - Segment times ("2025-07-06 09:35:00") are AIRPORT-LOCAL and carry no zone;
 *   we keep them as "YYYY-MM-DDTHH:mm:ss" strings and never turn them into Dates.
 * - Booking deadlines are wall-clock in the supplier's zone (Asia/Dhaka, UTC+6,
 *   no DST) and are converted to absolute instants.
 */

/** Asia/Dhaka is a fixed UTC+6 offset (no DST), which is all we need here. */
export const SUPPLIER_UTC_OFFSET_HOURS = 6;

const LOCAL_RE = /^(\d{4})-(\d{2})-(\d{2})[ T](\d{2}):(\d{2})(?::(\d{2}))?/;

/** "2025-07-06 09:35:00" → "2025-07-06T09:35:00". Returns null when unparseable. */
export function toLocalIso(raw: string | null | undefined): string | null {
  if (!raw) return null;
  const m = LOCAL_RE.exec(raw.trim());
  if (!m) return null;
  return `${m[1]}-${m[2]}-${m[3]}T${m[4]}:${m[5]}:${m[6] ?? "00"}`;
}

/** Treats a local wall-clock string as UTC purely so two of them can be subtracted. */
export function localToPseudoUtcMs(local: string): number {
  const m = LOCAL_RE.exec(local);
  if (!m) return NaN;
  return Date.UTC(+m[1], +m[2] - 1, +m[3], +m[4], +m[5], +(m[6] ?? 0));
}

/** Minutes between two local strings. Only meaningful when both are in the same zone. */
export function minutesBetweenLocal(a: string, b: string): number {
  return Math.round((localToPseudoUtcMs(b) - localToPseudoUtcMs(a)) / 60_000);
}

/** "1h 05m" · "04h 05m" · "55m" · "2d 1h" · "17h 50m" → minutes. null when unparseable. */
export function parseDurationMinutes(raw: string | number | null | undefined): number | null {
  if (raw === null || raw === undefined) return null;
  if (typeof raw === "number") return Number.isFinite(raw) ? Math.round(raw) : null;
  const s = raw.trim().toLowerCase();
  if (!s) return null;
  if (/^\d+$/.test(s)) return parseInt(s, 10);
  let total = 0;
  let matched = false;
  for (const m of s.matchAll(/(\d+)\s*(d|h|m)/g)) {
    matched = true;
    const n = parseInt(m[1], 10);
    total += m[2] === "d" ? n * 1440 : m[2] === "h" ? n * 60 : n;
  }
  if (matched) return total;
  const hm = /^(\d+):(\d{2})$/.exec(s);
  return hm ? parseInt(hm[1], 10) * 60 + parseInt(hm[2], 10) : null;
}

export type DeadlineOrder = "dmy" | "mdy";

const DEADLINE_RE =
  /^(\d{1,2})[/.-](\d{1,2})[/.-](\d{4})(?:[ T]+(\d{1,2}):(\d{2})(?::(\d{2}))?)?$/;
const ISO_RE = /^(\d{4})-(\d{2})-(\d{2})(?:[ T](\d{2}):(\d{2})(?::(\d{2}))?)?$/;

function dhakaWallToDate(y: number, mo: number, d: number, h: number, mi: number, s: number): Date | null {
  if (mo < 1 || mo > 12 || d < 1 || d > 31 || h > 23 || mi > 59 || s > 59) return null;
  const ms = Date.UTC(y, mo - 1, d, h - SUPPLIER_UTC_OFFSET_HOURS, mi, s);
  const check = new Date(ms + SUPPLIER_UTC_OFFSET_HOURS * 3_600_000);
  // Rejects impossible dates such as 31/02 that Date.UTC would silently roll over.
  if (check.getUTCFullYear() !== y || check.getUTCMonth() !== mo - 1 || check.getUTCDate() !== d) return null;
  return new Date(ms);
}

function plausible(date: Date, now: Date): boolean {
  const t = date.getTime();
  return t > now.getTime() - 3_600_000 && t < now.getTime() + 30 * 86_400_000;
}

/**
 * Parses a ticketing deadline such as "05/06/2025 17:55:00" as Asia/Dhaka wall
 * time. The day/month order is ambiguous across endpoints, so: try the
 * endpoint's documented order first, accept it only if it lands in
 * (now − 1h, now + 30d), otherwise try the other order, otherwise null
 * (caller should then ask the PNR endpoint).
 */
export function parseDeadline(
  raw: string | null | undefined,
  preferred: DeadlineOrder,
  now: Date = new Date(),
): Date | null {
  if (!raw) return null;
  const s = raw.trim();
  if (!s) return null;

  const iso = ISO_RE.exec(s);
  if (iso) {
    const d = dhakaWallToDate(+iso[1], +iso[2], +iso[3], +(iso[4] ?? 0), +(iso[5] ?? 0), +(iso[6] ?? 0));
    return d && plausible(d, now) ? d : null;
  }

  const m = DEADLINE_RE.exec(s);
  if (!m) return null;
  const a = +m[1];
  const b = +m[2];
  const y = +m[3];
  const h = +(m[4] ?? 0);
  const mi = +(m[5] ?? 0);
  const sec = +(m[6] ?? 0);

  const orders: DeadlineOrder[] = preferred === "dmy" ? ["dmy", "mdy"] : ["mdy", "dmy"];
  for (const order of orders) {
    const d = order === "dmy" ? dhakaWallToDate(y, b, a, h, mi, sec) : dhakaWallToDate(y, a, b, h, mi, sec);
    if (d && plausible(d, now)) return d;
  }
  return null;
}

/** Today's date (YYYY-MM-DD) in the supplier zone. */
export function todayInSupplierTz(now: Date = new Date()): string {
  return new Date(now.getTime() + SUPPLIER_UTC_OFFSET_HOURS * 3_600_000).toISOString().slice(0, 10);
}

/** YYYY-MM-DD + n days (pure calendar arithmetic). */
export function addDaysISO(date: string, days: number): string {
  const [y, m, d] = date.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, d + days)).toISOString().slice(0, 10);
}
