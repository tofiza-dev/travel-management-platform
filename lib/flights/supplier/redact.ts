/**
 * Deep redaction for supplier call logs. Keys are matched case-insensitively
 * and exactly (so `phone` is redacted but `phoneCountryCode` is not). Applied
 * to both request and response bodies before anything is written to Mongo.
 */

const REDACTED = "[redacted]";

const SENSITIVE_KEYS = new Set([
  "password",
  "token",
  "refreshtoken",
  "documentnumber",
  "dateofbirth",
  "phone",
  "email",
  "passportcopy",
  "visacopy",
  "frequentflyernumber",
  "postcode",
  "authorization",
]);

const MAX_DEPTH = 40;

function redactValue(key: string, value: unknown): unknown {
  const k = key.toLowerCase();
  if (k === "documentnumber" && typeof value === "string" && value.length > 2) {
    return `${REDACTED}${value.slice(-2)}`;
  }
  return REDACTED;
}

export function redact<T>(input: T): T {
  return walk(input, 0) as T;
}

function walk(node: unknown, depth: number): unknown {
  if (node === null || typeof node !== "object") return node;
  if (depth > MAX_DEPTH) return "[truncated]";
  if (Array.isArray(node)) return node.map((n) => walk(n, depth + 1));
  const out: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(node as Record<string, unknown>)) {
    if (SENSITIVE_KEYS.has(key.toLowerCase())) {
      // Empty / null values carry no secret; keep them so the shape stays visible.
      out[key] = value === null || value === undefined || value === "" ? value : redactValue(key, value);
    } else {
      out[key] = walk(value, depth + 1);
    }
  }
  return out;
}
