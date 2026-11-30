import { Suspense } from "react";
import { PageHeader } from "@/components/admin/Shell";
import { requirePlatform } from "@/lib/auth/guards";
import { connectDB } from "@/lib/db/connect";
import { FlightMarkupRule } from "@/lib/models/FlightMarkupRule";
import { describeRule, type LoadedRule } from "@/lib/flights/pricing";
import MarkupManager, { type MarkupRuleRow } from "./MarkupManager";

export default function FlightMarkupPage() {
  return (
    <>
      <PageHeader
        title="Flight markup"
        subtitle="Our margin on top of the supplier base fare. The most specific active rule wins."
      />
      <Suspense fallback={<div className="h-64 bg-white rounded-2xl border border-slate-200 animate-pulse" />}>
        <Body />
      </Suspense>
    </>
  );
}

async function Body() {
  await requirePlatform(["super_admin", "finance"]);
  await connectDB();
  const docs = await FlightMarkupRule.find({}).sort({ updatedAt: -1 }).limit(200).lean();

  const rules: MarkupRuleRow[] = docs.map((d) => {
    const loaded: LoadedRule = {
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
    };
    return {
      id: loaded.id,
      name: loaded.name,
      active: d.active,
      airlineCode: loaded.airlineCode,
      origin: loaded.origin,
      destination: loaded.destination,
      type: loaded.type,
      value: loaded.value,
      maxAmount: loaded.maxAmount,
      applyToInfants: loaded.applyToInfants,
      validFrom: loaded.validFrom ? loaded.validFrom.toISOString().slice(0, 10) : null,
      validTo: loaded.validTo ? loaded.validTo.toISOString().slice(0, 10) : null,
      updatedAt: loaded.updatedAt.toISOString(),
      text: describeRule(loaded),
    };
  });

  return <MarkupManager rules={rules} />;
}
