/**
 * Supplier transport: token cache, envelope unwrap, error classification,
 * retries (reads only) and call logging. Knows nothing about flights.
 *
 * Hard rules (plan §2, §6.4):
 *  - Book / NewTicket / Cancel are NEVER retried automatically, except that a
 *    401 / "token" rejection (which means nothing was processed) triggers one
 *    re-login and a replay of the same body.
 *  - A timeout on a mutating call is reported as `timeout`; a 5xx on one is
 *    reported as `unknown` — either way `SupplierError.outcomeUnknown` is true.
 *  - Logging must never break a call, and never records the bearer token or password.
 */
import { env } from "@/lib/env";
import { connectDB } from "@/lib/db/connect";
import { SupplierCallLog } from "@/lib/models/SupplierCallLog";
import { redact } from "@/lib/flights/supplier/redact";
import { RawEnvelope, RawLogin, type RawItem2 } from "@/lib/flights/supplier/raw";
import { SupplierError, type CallContext, type SupplierErrorCode } from "@/lib/flights/types";

export type Endpoint =
  | "login"
  | "search"
  | "fareRules"
  | "reprice"
  | "book"
  | "pnr"
  | "issueTicket"
  | "cancel"
  | "ticketingReport";

const MUTATING: ReadonlySet<Endpoint> = new Set(["book", "issueTicket", "cancel"]);
const RETRYABLE: ReadonlySet<Endpoint> = new Set(["search", "fareRules", "reprice", "pnr", "ticketingReport"]);
const MAX_RETRIES = 2;

const TIMEOUT_MS: Record<Endpoint, number> = {
  login: 25_000,
  search: 25_000,
  fareRules: 25_000,
  reprice: 25_000,
  pnr: 25_000,
  ticketingReport: 25_000,
  book: 45_000,
  issueTicket: 45_000,
  cancel: 45_000,
};

const LOG_TTL_MS = 30 * 86_400_000;
const LOG_BODY_CAP = 100_000; // characters of JSON per request/response

export interface CallSpec {
  endpoint: Exclude<Endpoint, "login">;
  method?: "POST" | "GET";
  /** Path including leading slash. */
  path: string;
  host?: "user" | "search";
  body?: unknown;
  ctx?: CallContext;
  /** Echoed into the log when the body does not contain it (GET). */
  uniqueTransID?: string;
  /** AirTicketingDetails: no item1/item2 envelope; 404 / empty body ⇒ data null. */
  noEnvelope?: boolean;
}

export interface CallResult {
  /** `item1` of the envelope (or the whole body when `noEnvelope`). null if the supplier has nothing. */
  data: unknown;
  meta: { httpStatus: number; apiRef?: number; uniqueTransID?: string; timeTicks?: string };
}

// ─── Config ──────────────────────────────────────────────────────────────────

function baseUrl(host: "user" | "search"): string {
  const raw = host === "search" ? env.FLIGHT_API_SEARCH_URL : env.FLIGHT_API_BASE_URL;
  if (!raw) throw new SupplierError("not_configured", "Flight supplier URL is not configured");
  return raw.replace(/\/+$/, "");
}

// ─── Token cache ─────────────────────────────────────────────────────────────

interface TokenState { token: string; expiresAt: number }
let tokenState: TokenState | null = null;
let loginInFlight: Promise<TokenState> | null = null;

const REFRESH_MARGIN_MS = 2 * 60_000;
const TOKEN_LIFETIME_MS = 30 * 60_000;

function parseExpiry(raw: string | null | undefined, now: number): number {
  const fallback = now + 25 * 60_000;
  if (!raw) return fallback;
  // "2026-05-07T10:29:32.1167688Z" — 7 fractional digits; trim to ms for portability.
  const t = Date.parse(raw.replace(/(\.\d{3})\d+/, "$1"));
  if (!Number.isFinite(t)) return fallback;
  // Guard against clock skew between us and the supplier.
  if (t < now + REFRESH_MARGIN_MS || t > now + TOKEN_LIFETIME_MS + 60_000) return fallback;
  return t;
}

async function getToken(): Promise<string> {
  const now = Date.now();
  if (tokenState && tokenState.expiresAt - now > REFRESH_MARGIN_MS) return tokenState.token;
  loginInFlight ??= login().finally(() => {
    loginInFlight = null;
  });
  return (await loginInFlight).token;
}

/** Drops the cached token only if it is still the one that was rejected. */
function invalidateToken(rejected: string): void {
  if (tokenState?.token === rejected) tokenState = null;
}

/** Test hook. */
export function resetSupplierClientForTests(): void {
  tokenState = null;
  loginInFlight = null;
}

async function login(): Promise<TokenState> {
  const url = `${baseUrl("user")}/api/user/apiLogIn`;
  const body = { email: env.FLIGHT_API_EMAIL, password: env.FLIGHT_API_PASSWORD };
  const raw = await rawFetch("login", url, "POST", body, null, undefined);

  const parsed = RawLogin.safeParse(raw.json);
  writeLog({
    endpoint: "login",
    request: body,
    response: raw.json,
    httpStatus: raw.status,
    durationMs: raw.durationMs,
    error: raw.status >= 400 ? new SupplierError("auth", `HTTP ${raw.status}`) : null,
  });
  const token = parsed.success ? parsed.data.data?.token : null;
  if (raw.status >= 400 || !parsed.success || parsed.data.isSuccess === false || !token) {
    const message = (parsed.success && parsed.data.message) || `Supplier login failed (HTTP ${raw.status})`;
    const code: SupplierErrorCode = raw.status === 429 ? "rate_limited" : raw.status >= 500 ? "upstream" : "auth";
    throw new SupplierError(code, message, { endpoint: "login", httpStatus: raw.status });
  }
  const now = Date.now();
  tokenState = { token, expiresAt: parseExpiry(parsed.data.data?.tokenExpieryTime, now) };
  return tokenState;
}

// ─── HTTP + logging ──────────────────────────────────────────────────────────

interface RawResponse { status: number; json: unknown; durationMs: number }

const pendingLogs = new Set<Promise<void>>();

/** Resolves when every in-flight log write has settled (scripts call this before exiting). */
export async function flushSupplierLogs(): Promise<void> {
  await Promise.allSettled([...pendingLogs]);
}

function capBody(value: unknown): unknown {
  if (value === undefined) return null;
  try {
    const s = JSON.stringify(value);
    if (s.length <= LOG_BODY_CAP) return value;
    return { truncated: true, bytes: s.length, head: s.slice(0, 2000) };
  } catch {
    return null;
  }
}

function writeLog(row: {
  endpoint: Endpoint;
  ctx?: CallContext;
  uniqueTransID?: string;
  request: unknown;
  response: unknown;
  httpStatus: number | null;
  durationMs: number;
  error?: SupplierError | null;
  item2?: RawItem2;
}): void {
  const { error, item2 } = row;
  const task = (async () => {
    try {
      await connectDB();
      await SupplierCallLog.create({
        endpoint: row.endpoint,
        flightBookingId: row.ctx?.flightBookingId ?? null,
        uniqueTransID: item2?.uniqueTransID ?? row.uniqueTransID ?? null,
        apiRef: item2?.apiRef ?? null,
        timeTicks: item2?.timeTicks != null ? String(item2.timeTicks) : null,
        httpStatus: row.httpStatus,
        ok: !error,
        errorCode: error?.code ?? null,
        message: (error?.message ?? item2?.message ?? null)?.slice(0, 500) ?? null,
        durationMs: row.durationMs,
        request: capBody(redact(row.request)),
        response: capBody(redact(row.response)),
        expiresAt: row.ctx?.flightBookingId ? null : new Date(Date.now() + LOG_TTL_MS),
      });
    } catch {
      // Logging is best-effort by design.
    }
  })();
  pendingLogs.add(task);
  void task.finally(() => pendingLogs.delete(task));
}

function isTimeoutError(e: unknown): boolean {
  return e instanceof Error && (e.name === "TimeoutError" || e.name === "AbortError");
}

/**
 * One HTTP exchange. Never throws for HTTP status; throws SupplierError("timeout")
 * for aborts and network failures. Writes the log row either way.
 */
async function rawFetch(
  endpoint: Endpoint,
  url: string,
  method: "POST" | "GET",
  body: unknown,
  token: string | null,
  spec: CallSpec | undefined,
): Promise<RawResponse> {
  const started = Date.now();
  const headers: Record<string, string> = { Accept: "application/json" };
  if (body !== undefined) headers["Content-Type"] = "application/json";
  if (token) headers.Authorization = `Bearer ${token}`;

  let res: Response;
  try {
    res = await fetch(url, {
      method,
      headers,
      body: body === undefined ? undefined : JSON.stringify(body),
      signal: AbortSignal.timeout(TIMEOUT_MS[endpoint]),
      cache: "no-store",
    });
  } catch (e) {
    const err = new SupplierError(
      "timeout",
      isTimeoutError(e) ? `Supplier did not answer within ${TIMEOUT_MS[endpoint] / 1000}s` : `Network error calling supplier: ${(e as Error).message}`,
      { endpoint },
    );
    writeLog({ endpoint, ctx: spec?.ctx, uniqueTransID: spec?.uniqueTransID ?? uidOf(body), request: body, response: null, httpStatus: null, durationMs: Date.now() - started, error: err });
    throw err;
  }

  let json: unknown = null;
  try {
    const text = await res.text();
    json = text ? JSON.parse(text) : null;
  } catch {
    json = null; // non-JSON body (HTML error page, truncated response)
  }
  const durationMs = Date.now() - started;
  // The log row for a completed exchange is written by the caller once the outcome is classified.
  return { status: res.status, json, durationMs };
}

function uidOf(body: unknown): string | undefined {
  if (body && typeof body === "object") {
    const b = body as Record<string, unknown>;
    const v = b.uniqueTransID ?? b.UniqueTransID;
    if (typeof v === "string") return v;
  }
  return undefined;
}

// ─── Classification ──────────────────────────────────────────────────────────

const TOKEN_RE = /\btoken\b/i;

export function classifyMessage(message: string): SupplierErrorCode | null {
  const m = message.toLowerCase();
  if (/session/.test(m) && /(expire|invalid|timed? ?out|not found|no longer)/.test(m)) return "session_expired";
  // Book on a search that was already booked against: only a fresh search helps.
  if (/already (have )?tried to book/.test(m) || /please search again/.test(m)) return "session_expired";
  if (/(price|fare).*(chang|differ)/.test(m)) return "price_changed";
  if (/(time ?limit|deadline|auto.?releas|ticketing.*(elapsed|expired|passed))/.test(m)) return "deadline_passed";
  if (/(sold|no seat|not available|unavailable|no longer available|seat.*(not|no)|inventory|waitlist|no availability)/.test(m)) return "sold_out";
  if (/(too many|rate.?limit|throttl)/.test(m)) return "rate_limited";
  return null;
}

function classify(spec: CallSpec, status: number, message: string): SupplierErrorCode {
  const byMessage = message ? classifyMessage(message) : null;
  if (byMessage) return byMessage;
  if (status === 401 || status === 403) return "auth";
  if (status === 429) return "rate_limited";
  if (status === 400) return "invalid_request";
  if (status === 404) return ["fareRules", "reprice", "book"].includes(spec.endpoint) ? "session_expired" : "invalid_request";
  if (status >= 500) return MUTATING.has(spec.endpoint) ? "unknown" : "upstream";
  // HTTP 200 with isSuccess:false and a message we do not recognise: a definite refusal.
  return "upstream";
}

function item2Summary(json: unknown): { ok: boolean; message: string; item2?: RawItem2; hasEnvelope: boolean } {
  const parsed = RawEnvelope.safeParse(json);
  if (!parsed.success || parsed.data.item2 === undefined) return { ok: false, message: "", hasEnvelope: false };
  const list = Array.isArray(parsed.data.item2) ? parsed.data.item2 : [parsed.data.item2];
  const okOne = list.find((x) => x.isSuccess === true);
  if (okOne) return { ok: true, message: "", item2: okOne, hasEnvelope: true };
  const msg = list.map((x) => x.message).find((m) => m && m.trim());
  return { ok: false, message: msg?.trim() ?? "", item2: list[0], hasEnvelope: true };
}

/** The message of a flat `{ isSuccess: false, message }` body, or null. */
export function flatRefusal(json: unknown): string | null {
  if (!json || typeof json !== "object" || Array.isArray(json)) return null;
  const o = json as Record<string, unknown>;
  if (o.isSuccess !== false || typeof o.message !== "string") return null;
  return o.message.replace(/^\s*M:\s*/i, "").trim() || null;
}

function needsRelogin(r: RawResponse, noEnvelope: boolean): boolean {
  if (r.status === 401) return true;
  if (noEnvelope) return false;
  const s = item2Summary(r.json);
  return s.hasEnvelope && !s.ok && TOKEN_RE.test(s.message);
}

function interpret(spec: CallSpec, r: RawResponse): CallResult {
  const meta0 = { endpoint: spec.endpoint, httpStatus: r.status };

  if (spec.noEnvelope) {
    if (r.status === 404 || r.status === 204) return { data: null, meta: { httpStatus: r.status } };
    if (r.status >= 400) throw new SupplierError(classify(spec, r.status, ""), `Supplier returned HTTP ${r.status}`, meta0);
    return { data: r.json ?? null, meta: { httpStatus: r.status } };
  }

  const s = item2Summary(r.json);
  if (!s.hasEnvelope) {
    if (r.status >= 400) throw new SupplierError(classify(spec, r.status, ""), `Supplier returned HTTP ${r.status}`, meta0);
    // Some refusals come back flat — `{ isSuccess:false, message }` with no item1/item2.
    // An explicit isSuccess:false is the supplier saying no, not an unknown outcome.
    const refusal = flatRefusal(r.json);
    if (refusal) throw new SupplierError(classify(spec, r.status, refusal), refusal, meta0);
    // 2xx without an envelope: we cannot tell what happened.
    throw new SupplierError("unknown", "Unrecognised supplier response (no envelope)", meta0);
  }

  const meta = {
    ...meta0,
    apiRef: s.item2?.apiRef ?? undefined,
    uniqueTransID: s.item2?.uniqueTransID ?? spec.uniqueTransID ?? uidOf(spec.body),
  };

  if (!s.ok || r.status >= 400) {
    const message = s.message || `Supplier returned HTTP ${r.status}`;
    // A token complaint that survived the one re-login is an auth problem, not a business error.
    const code = TOKEN_RE.test(message) || r.status === 401 ? "auth" : classify(spec, r.status, message);
    throw new SupplierError(code, message, meta);
  }

  const item1 = (r.json as { item1?: unknown }).item1;
  return {
    data: item1 ?? null,
    meta: {
      httpStatus: r.status,
      apiRef: s.item2?.apiRef ?? undefined,
      uniqueTransID: s.item2?.uniqueTransID ?? undefined,
      timeTicks: s.item2?.timeTicks != null ? String(s.item2.timeTicks) : undefined,
    },
  };
}

// ─── Public call ─────────────────────────────────────────────────────────────

function sleep(ms: number): Promise<void> {
  return new Promise((r) => setTimeout(r, ms));
}

function isTransient(e: unknown): boolean {
  if (!(e instanceof SupplierError)) return false;
  if (e.code === "rate_limited" || e.code === "timeout") return true;
  return e.code === "upstream" && (e.meta.httpStatus == null || e.meta.httpStatus >= 500);
}

async function attempt(spec: CallSpec): Promise<CallResult> {
  const url = `${baseUrl(spec.host ?? "user")}${spec.path}`;
  const method = spec.method ?? (spec.body === undefined ? "GET" : "POST");

  // Login problems happen before anything was sent, so they are definite — never "outcome unknown".
  const acquire = async () => {
    try {
      return await getToken();
    } catch (e) {
      if (e instanceof SupplierError && e.code !== "auth" && e.code !== "not_configured") {
        throw new SupplierError("upstream", `Supplier login failed: ${e.message}`, { endpoint: spec.endpoint, httpStatus: e.meta.httpStatus });
      }
      throw e;
    }
  };

  let token = await acquire();
  let r = await exchange(spec, url, method, token);
  if (needsRelogin(r.raw, !!spec.noEnvelope)) {
    invalidateToken(token);
    token = await acquire();
    r = await exchange(spec, url, method, token);
  }
  if (r.error) throw r.error;
  return r.result as CallResult;
}

async function exchange(spec: CallSpec, url: string, method: "POST" | "GET", token: string) {
  const raw = await rawFetch(spec.endpoint, url, method, spec.body, token, spec);
  let result: CallResult | undefined;
  let error: SupplierError | undefined;
  try {
    result = interpret(spec, raw);
  } catch (e) {
    error = e instanceof SupplierError ? e : new SupplierError("unknown", (e as Error).message, { endpoint: spec.endpoint });
  }
  const summary = spec.noEnvelope ? { item2: undefined } : item2Summary(raw.json);
  writeLog({
    endpoint: spec.endpoint,
    ctx: spec.ctx,
    uniqueTransID: spec.uniqueTransID ?? uidOf(spec.body),
    request: spec.body,
    response: raw.json,
    httpStatus: raw.status,
    durationMs: raw.durationMs,
    error: error ?? null,
    item2: summary.item2,
  });
  return { raw, result, error };
}

/**
 * Calls a supplier endpoint. Retries (max 2, jittered backoff) only for
 * read-only endpoints on 429 / 5xx / timeout. Mutations are attempted exactly
 * once (plus the one-time token replay).
 */
export async function callSupplier(spec: CallSpec): Promise<CallResult> {
  const retries = RETRYABLE.has(spec.endpoint) ? MAX_RETRIES : 0;
  for (let n = 0; ; n++) {
    try {
      return await attempt(spec);
    } catch (e) {
      if (n >= retries || !isTransient(e)) throw e;
      await sleep(400 * 2 ** n + Math.floor(Math.random() * 250));
    }
  }
}
