"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { connectDB } from "@/lib/db/connect";
import { requirePlatform } from "@/lib/auth/guards";
import { FlightMarkupRule } from "@/lib/models/FlightMarkupRule";
import { audit } from "@/lib/services/audit";
import { loadActiveMarkupRules, matchRule, priceOffer, describeRule } from "@/lib/flights/pricing";
import type { PaxFare } from "@/lib/flights/types";
import { fail, parseForm, succeed, type ActionState } from "./_result";

const PATH = "/admin/flights/markup";
const ROLES = ["super_admin", "finance"] as const;

const optionalCode = (len: number, label: string) =>
  z
    .string()
    .optional()
    .transform((v) => (v ?? "").trim().toUpperCase())
    .refine((v) => v === "" || new RegExp(`^[A-Z0-9]{${len}}$`).test(v), `${label} must be ${len} letters or digits`)
    .transform((v) => (v === "" ? null : v));

const optionalNumber = z
  .string()
  .optional()
  .transform((v) => (v == null || v.trim() === "" ? null : Number(v)))
  .refine((v) => v === null || (Number.isFinite(v) && v >= 0), "Must be zero or more");

const optionalDate = z
  .string()
  .optional()
  .transform((v) => (v ?? "").trim())
  .refine((v) => v === "" || /^\d{4}-\d{2}-\d{2}$/.test(v), "Pick a valid date")
  .transform((v) => (v === "" ? null : v));

const ruleSchema = z
  .object({
    id: z.string().optional(),
    name: z.string().trim().min(1, "Give the rule a name").max(80),
    airlineCode: optionalCode(2, "Airline code"),
    origin: optionalCode(3, "Origin"),
    destination: optionalCode(3, "Destination"),
    type: z.enum(["percent", "flat"]),
    value: z.coerce.number().min(0),
    maxAmount: optionalNumber,
    applyToInfants: z.string().optional().transform((v) => v === "true"),
    validFrom: optionalDate,
    validTo: optionalDate,
  })
  .refine((d) => d.type !== "percent" || d.value <= 100, { message: "A percentage cannot exceed 100", path: ["value"] })
  .refine((d) => d.type !== "flat" || d.value <= 100_000, { message: "A flat markup cannot exceed ৳100,000", path: ["value"] })
  .refine((d) => !d.validFrom || !d.validTo || d.validFrom <= d.validTo, {
    message: "The end date must be on or after the start date",
    path: ["validTo"],
  });

type RuleInput = z.infer<typeof ruleSchema>;

function toDoc(d: RuleInput) {
  return {
    name: d.name,
    airlineCode: d.airlineCode,
    origin: d.origin,
    destination: d.destination,
    type: d.type,
    value: d.value,
    maxAmount: d.type === "percent" ? d.maxAmount : null,
    applyToInfants: d.applyToInfants,
    validFrom: d.validFrom ? new Date(`${d.validFrom}T00:00:00.000Z`) : null,
    validTo: d.validTo ? new Date(`${d.validTo}T23:59:59.999Z`) : null,
  };
}

export async function createMarkupRuleAction(_prev: ActionState, formData: FormData): Promise<ActionState> {
  const admin = await requirePlatform([...ROLES]);
  const parsed = parseForm(ruleSchema, formData);
  if (!parsed.ok) return parsed.state;

  await connectDB();
  const rule = await FlightMarkupRule.create({ ...toDoc(parsed.data), active: true, updatedBy: admin.id });
  await audit({
    actor: admin, action: "flight_markup.create", entity: "FlightMarkupRule",
    entityId: String(rule._id), after: toDoc(parsed.data),
  });
  revalidatePath(PATH);
  return succeed(`Rule "${parsed.data.name}" created.`);
}

export async function updateMarkupRuleAction(_prev: ActionState, formData: FormData): Promise<ActionState> {
  const admin = await requirePlatform([...ROLES]);
  const parsed = parseForm(ruleSchema, formData);
  if (!parsed.ok) return parsed.state;
  const id = parsed.data.id;
  if (!id) return fail("Missing rule id.");

  await connectDB();
  const rule = await FlightMarkupRule.findById(id);
  if (!rule) return fail("That rule no longer exists.");
  const before = rule.toObject();

  rule.set({ ...toDoc(parsed.data), updatedBy: admin.id });
  await rule.save();

  await audit({
    actor: admin, action: "flight_markup.update", entity: "FlightMarkupRule",
    entityId: id, before, after: toDoc(parsed.data),
  });
  revalidatePath(PATH);
  return succeed(`Rule "${parsed.data.name}" updated.`);
}

export async function setMarkupRuleActiveAction(id: string, active: boolean): Promise<ActionState> {
  const admin = await requirePlatform([...ROLES]);
  await connectDB();
  const rule = await FlightMarkupRule.findById(id);
  if (!rule) return fail("That rule no longer exists.");
  rule.active = active;
  rule.set("updatedBy", admin.id);
  await rule.save();
  await audit({
    actor: admin, action: active ? "flight_markup.activate" : "flight_markup.deactivate",
    entity: "FlightMarkupRule", entityId: id, after: { active },
  });
  revalidatePath(PATH);
  return succeed(active ? "Rule activated." : "Rule deactivated.");
}

export async function deleteMarkupRuleAction(id: string): Promise<ActionState> {
  const admin = await requirePlatform([...ROLES]);
  await connectDB();
  const rule = await FlightMarkupRule.findByIdAndDelete(id);
  if (!rule) return fail("That rule no longer exists.");
  await audit({
    actor: admin, action: "flight_markup.delete", entity: "FlightMarkupRule",
    entityId: id, before: rule.toObject(),
  });
  revalidatePath(PATH);
  return succeed("Rule deleted.");
}

export interface PreviewInput {
  airline: string;
  origin: string;
  destination: string;
  baseFare: number;
  adults: number;
  children: number;
  infants: number;
}

export type PreviewResult =
  | { ok: true; ruleId: string | null; ruleName: string | null; ruleText: string | null; markup: number; supplierTotal: number; total: number }
  | { ok: false; message: string };

/** Read-only: which active rule would win, and what it would add. */
export async function previewMarkupAction(input: PreviewInput): Promise<PreviewResult> {
  await requirePlatform([...ROLES]);
  const n = (v: number, max: number) => Math.min(max, Math.max(0, Math.floor(Number(v) || 0)));
  const adults = n(input.adults, 9);
  const children = n(input.children, 9);
  const infants = n(input.infants, 9);
  const base = Math.max(0, Math.round(Number(input.baseFare) || 0));
  if (adults + children === 0) return { ok: false, message: "Add at least one adult or child." };
  if (base === 0) return { ok: false, message: "Enter a base fare." };

  const fare = (count: number): PaxFare => ({ count, base, taxes: 0, total: base });
  const perPax: Partial<Record<"ADT" | "CHD" | "INF", PaxFare>> = {};
  if (adults) perPax.ADT = fare(adults);
  if (children) perPax.CHD = fare(children);
  if (infants) perPax.INF = fare(infants);
  const supplierBase = base * (adults + children + infants);

  const q = {
    platingCarrier: input.airline.trim().toUpperCase(),
    origin: input.origin.trim().toUpperCase(),
    destination: input.destination.trim().toUpperCase(),
  };
  const rules = await loadActiveMarkupRules();
  const rule = matchRule(rules, q);
  const r = priceOffer({ ...q, perPax, supplierBase, supplierTaxes: 0, supplierTotal: supplierBase }, rules);
  return {
    ok: true,
    ruleId: r.ruleId,
    ruleName: rule?.name ?? null,
    ruleText: rule ? describeRule(rule) : null,
    markup: r.markup,
    supplierTotal: supplierBase,
    total: r.total,
  };
}
