/**
 * Flight markup pricing — the single implementation of the rule semantics
 * documented in lib/models/FlightMarkupRule.ts.
 *
 * `matchRule` and `priceOffer` are pure and synchronous. Only the loaders touch
 * the database, and they import it lazily so this file stays cheap to import.
 */
import type { PaxFare, PaxType } from "./types";

export interface LoadedRule {
  id: string;
  name: string;
  airlineCode: string | null;
  origin: string | null;
  destination: string | null;
  type: "percent" | "flat";
  value: number;
  maxAmount: number | null;
  applyToInfants: boolean;
  validFrom: Date | null;
  validTo: Date | null;
  updatedAt: Date;
}

export async function loadActiveMarkupRules(): Promise<LoadedRule[]> {
  const [{ connectDB }, { FlightMarkupRule }] = await Promise.all([
    import("@/lib/db/connect"),
    import("@/lib/models/FlightMarkupRule"),
  ]);
  await connectDB();
  const docs = await FlightMarkupRule.find({ active: true }).lean();
  return docs.map((d) => ({
    id: String(d._id),
    name: d.name,
    airlineCode: d.airlineCode ?? null,
    origin: d.origin ?? null,
    destination: d.destination ?? null,
    type: d.type,
    value: d.value,
    maxAmount: d.maxAmount ?? null,
    applyToInfants: Boolean(d.applyToInfants),
    validFrom: d.validFrom ?? null,
    validTo: d.validTo ?? null,
    updatedAt: d.updatedAt,
  }));
}

export interface MatchQuery {
  platingCarrier: string;
  origin: string;
  destination: string;
  at?: Date;
}

/** Count of scoped fields first, then airline > destination > origin. */
function specificity(r: LoadedRule): number {
  const count = [r.airlineCode, r.origin, r.destination].filter(Boolean).length;
  return count * 8 + (r.airlineCode ? 4 : 0) + (r.destination ? 2 : 0) + (r.origin ? 1 : 0);
}

export function matchRule(
  rules: LoadedRule[],
  { platingCarrier, origin, destination, at = new Date() }: MatchQuery,
): LoadedRule | null {
  const carrier = platingCarrier.toUpperCase();
  const from = origin.toUpperCase();
  const to = destination.toUpperCase();
  const t = at.getTime();

  let best: LoadedRule | null = null;
  let bestScore = -1;
  for (const r of rules) {
    if (r.airlineCode && r.airlineCode !== carrier) continue;
    if (r.origin && r.origin !== from) continue;
    if (r.destination && r.destination !== to) continue;
    if (r.validFrom && t < r.validFrom.getTime()) continue;
    if (r.validTo && t > r.validTo.getTime()) continue;
    const score = specificity(r);
    if (
      score > bestScore ||
      (score === bestScore && best && r.updatedAt.getTime() > best.updatedAt.getTime())
    ) {
      best = r;
      bestScore = score;
    }
  }
  return best;
}

export interface PriceInput {
  platingCarrier: string;
  origin: string;
  destination: string;
  perPax: Partial<Record<PaxType, PaxFare>>;
  supplierBase: number;
  supplierTaxes: number;
  supplierTotal: number;
  at?: Date;
}

export interface PriceResult {
  markup: number;
  total: number;
  ruleId: string | null;
}

/** Markup for one passenger of the given base fare. */
export function markupPerPax(rule: LoadedRule, base: number): number {
  if (rule.type === "flat") return Math.max(0, Math.round(rule.value));
  let m = Math.round((base * rule.value) / 100);
  if (rule.maxAmount != null) m = Math.min(m, Math.round(rule.maxAmount));
  return Math.max(0, m);
}

export function priceOffer(input: PriceInput, rules: LoadedRule[]): PriceResult {
  const rule = matchRule(rules, input);
  if (!rule) return { markup: 0, total: Math.round(input.supplierTotal), ruleId: null };

  let markup = 0;
  for (const [pax, fare] of Object.entries(input.perPax) as [PaxType, PaxFare][]) {
    if (!fare || fare.count <= 0) continue;
    if (pax === "INF" && !rule.applyToInfants) continue;
    markup += fare.count * markupPerPax(rule, fare.base);
  }
  markup = Math.max(0, markup);
  return { markup, total: Math.round(input.supplierTotal) + markup, ruleId: rule.id };
}

export async function priceOfferNow(input: PriceInput): Promise<PriceResult> {
  return priceOffer(input, await loadActiveMarkupRules());
}

const bdt = (n: number) => `৳${n.toLocaleString("en-BD")}`;

export function describeRule(rule: LoadedRule): string {
  const amount =
    rule.type === "percent"
      ? `${rule.value}% of base fare${rule.maxAmount != null ? ` (max ${bdt(rule.maxAmount)})` : ""}`
      : `${bdt(rule.value)} flat per passenger`;
  const scope = `${rule.airlineCode ?? "any airline"} · ${rule.origin ?? "any"} → ${rule.destination ?? "any"}`;
  return `${amount} · ${scope}${rule.applyToInfants ? " · incl. infants" : ""}`;
}
