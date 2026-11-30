/** Pure unit tests for lib/flights/pricing.ts (no database). */
import { matchRule, priceOffer, describeRule, type LoadedRule } from "@/lib/flights/pricing";
import type { PaxFare } from "@/lib/flights/types";

let failures = 0;
function check(label: string, pass: boolean, detail = "") {
  console.log(`  ${pass ? "PASS" : "FAIL"}  ${label.padEnd(54)} ${detail}`);
  if (!pass) failures++;
}

let seq = 0;
function rule(p: Partial<LoadedRule>): LoadedRule {
  seq++;
  return {
    id: p.id ?? `r${seq}`, name: "r", airlineCode: null, origin: null, destination: null,
    type: "percent", value: 5, maxAmount: null, applyToInfants: false,
    validFrom: null, validTo: null, updatedAt: new Date(2026, 0, 1), ...p,
  };
}
const q = { platingCarrier: "BS", origin: "DAC", destination: "CXB" };
const fare = (count: number, base: number): PaxFare => ({ count, base, taxes: 0, total: base });
const input = (perPax: Record<string, PaxFare>) => {
  const base = Object.values(perPax).reduce((s, f) => s + f.count * f.base, 0);
  return { ...q, perPax, supplierBase: base, supplierTaxes: 0, supplierTotal: base };
};

console.log("\nSpecificity");
const all = [
  rule({ id: "none" }),
  rule({ id: "od", origin: "DAC", destination: "CXB" }),
  rule({ id: "o", origin: "DAC" }),
  rule({ id: "a", airlineCode: "BS" }),
  rule({ id: "ao", airlineCode: "BS", origin: "DAC" }),
  rule({ id: "ad", airlineCode: "BS", destination: "CXB" }),
  rule({ id: "aod", airlineCode: "BS", origin: "DAC", destination: "CXB" }),
];
const without = (...ids: string[]) => all.filter((r) => !ids.includes(r.id));
check("three fields wins", matchRule(all, q)?.id === "aod");
check("airline+dest beats airline+origin", matchRule(without("aod"), q)?.id === "ad");
check("airline+origin beats origin+dest", matchRule(without("aod", "ad"), q)?.id === "ao");
check("origin+dest beats airline only", matchRule(without("aod", "ad", "ao"), q)?.id === "od");
check("airline only beats origin only", matchRule(without("aod", "ad", "ao", "od"), q)?.id === "a");
check("origin only beats catch-all", matchRule(without("aod", "ad", "ao", "od", "a"), q)?.id === "o");
check("catch-all as last resort", matchRule([all[0]], q)?.id === "none");
check("non-matching fields excluded", matchRule([rule({ airlineCode: "BG" })], q) === null);
check("lowercase query normalised", matchRule([rule({ id: "x", airlineCode: "BS" })], { platingCarrier: "bs", origin: "dac", destination: "cxb" })?.id === "x");

console.log("\nTies and validity");
const older = rule({ id: "old", airlineCode: "BS", updatedAt: new Date(2026, 0, 1) });
const newer = rule({ id: "new", airlineCode: "BS", updatedAt: new Date(2026, 5, 1) });
check("tie → newest updatedAt", matchRule([older, newer], q)?.id === "new");
check("tie → newest (reverse order)", matchRule([newer, older], q)?.id === "new");
const at = new Date("2026-06-15T00:00:00Z");
const win = rule({ id: "w", validFrom: new Date("2026-06-01T00:00:00Z"), validTo: new Date("2026-06-30T23:59:59Z") });
check("inside window matches", matchRule([win], { ...q, at })?.id === "w");
check("before window excluded", matchRule([win], { ...q, at: new Date("2026-05-31T00:00:00Z") }) === null);
check("after window excluded", matchRule([win], { ...q, at: new Date("2026-07-01T00:00:00Z") }) === null);
check("expired specific falls back to general",
  matchRule([win, rule({ id: "g", airlineCode: "BS", validTo: new Date("2020-01-01") }), rule({ id: "any" })], { ...q, at: new Date("2026-07-01T00:00:00Z") })?.id === "any");

console.log("\nPricing");
const pct = rule({ id: "pct", value: 7 });
let r = priceOffer({ ...input({ ADT: fare(2, 10_000) }), supplierTotal: 23_000 }, [pct]);
check("percent: 2 × 700", r.markup === 1_400 && r.total === 24_400 && r.ruleId === "pct", `${r.markup}/${r.total}`);
r = priceOffer(input({ ADT: fare(1, 1_234) }), [rule({ value: 7 })]);
check("percent rounds per pax (86.38 → 86)", r.markup === 86, String(r.markup));
r = priceOffer(input({ ADT: fare(3, 50_000) }), [rule({ value: 7, maxAmount: 1_500 })]);
check("percent capped per pax", r.markup === 4_500, String(r.markup));
r = priceOffer(input({ ADT: fare(2, 10_000), CHD: fare(1, 8_000) }), [rule({ type: "flat", value: 500 })]);
check("flat per ticketed pax", r.markup === 1_500, String(r.markup));
r = priceOffer(input({ ADT: fare(1, 10_000), INF: fare(1, 2_000) }), [rule({ value: 10 })]);
check("infant excluded by default", r.markup === 1_000, String(r.markup));
r = priceOffer(input({ ADT: fare(1, 10_000), INF: fare(1, 2_000) }), [rule({ value: 10, applyToInfants: true })]);
check("infant included when set", r.markup === 1_200, String(r.markup));
r = priceOffer(input({ ADT: fare(1, 10_000), INS: fare(1, 5_000) }), [rule({ value: 10 })]);
check("INS (own seat) included", r.markup === 1_500, String(r.markup));
r = priceOffer(input({ ADT: fare(1, 10_000) }), []);
check("no rule → zero markup", r.markup === 0 && r.total === 10_000 && r.ruleId === null);
r = priceOffer(input({ ADT: fare(1, 10_000) }), [rule({ airlineCode: "BG" })]);
check("non-matching rule → zero markup", r.markup === 0 && r.ruleId === null);
r = priceOffer(input({ ADT: fare(1, 10_000) }), [rule({ value: 0 })]);
check("zero-value rule never negative", r.markup === 0 && r.total === 10_000);
check("describeRule text", describeRule(rule({ value: 7, maxAmount: 1500, airlineCode: "BS", origin: "DAC" })).includes("7% of base fare (max ৳1,500) · BS · DAC → any"),
  describeRule(rule({ value: 7, maxAmount: 1500, airlineCode: "BS", origin: "DAC" })));

console.log(failures ? `\n${failures} FAILED` : "\nAll passed");
process.exit(failures ? 1 : 0);
