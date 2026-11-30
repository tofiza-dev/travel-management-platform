"use client";

import { useActionState, useState, useTransition } from "react";
import { Percent, Pencil, Trash2, Loader2, Calculator } from "lucide-react";
import {
  createMarkupRuleAction,
  updateMarkupRuleAction,
  setMarkupRuleActiveAction,
  deleteMarkupRuleAction,
  previewMarkupAction,
  type PreviewResult,
} from "@/lib/actions/flight-markup";
import { idleState, type ActionState } from "@/lib/actions/_result";
import { Card, EmptyState, StatusPill, TableWrap, Th, Td } from "@/components/admin/Shell";
import { SubmitButton, ActionMessage } from "@/components/admin/SubmitBar";
import { FormGrid, Select, TextInput, Toggle } from "@/components/admin/Inputs";
import { formatCurrency, formatDate } from "@/lib/utils/formatters";

export interface MarkupRuleRow {
  id: string;
  name: string;
  active: boolean;
  airlineCode: string | null;
  origin: string | null;
  destination: string | null;
  type: "percent" | "flat";
  value: number;
  maxAmount: number | null;
  applyToInfants: boolean;
  validFrom: string | null;
  validTo: string | null;
  updatedAt: string;
  text: string;
}

export default function MarkupManager({ rules }: { rules: MarkupRuleRow[] }) {
  const [editing, setEditing] = useState<MarkupRuleRow | null>(null);
  const [confirmId, setConfirmId] = useState<string | null>(null);
  const [busy, start] = useTransition();
  const [note, setNote] = useState<ActionState | null>(null);

  const run = (fn: () => Promise<ActionState>) =>
    start(async () => {
      setNote(await fn());
    });

  return (
    <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
      <div className="lg:col-span-2 space-y-6">
        <Card title="Markup rules" description="Applied to the supplier base fare (never taxes), per ticketed passenger.">
          {note && <div className="mb-4"><ActionMessage state={note} /></div>}
          {rules.length === 0 ? (
            <EmptyState
              icon={Percent}
              title="No markup rules yet"
              description="Without a matching active rule, flights are sold at the supplier price."
            />
          ) : (
            <TableWrap>
              <thead>
                <tr className="border-b border-slate-100">
                  <Th>Rule</Th>
                  <Th>Markup</Th>
                  <Th>Status</Th>
                  <Th>Updated</Th>
                  <Th align="right" />
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-50">
                {rules.map((r) => (
                  <tr key={r.id} className="hover:bg-slate-50/60">
                    <Td>
                      <span className="font-semibold text-slate-900">{r.name}</span>
                      <span className="block text-[11px] text-slate-500">
                        {r.airlineCode ?? "Any airline"} · {r.origin ?? "any"} → {r.destination ?? "any"}
                      </span>
                      {(r.validFrom || r.validTo) && (
                        <span className="block text-[11px] text-slate-400">
                          {r.validFrom ? formatDate(r.validFrom) : "…"} – {r.validTo ? formatDate(r.validTo) : "…"}
                        </span>
                      )}
                    </Td>
                    <Td className="text-xs text-slate-700">{r.text.split(" · ")[0]}{r.applyToInfants && <span className="block text-[11px] text-slate-400">incl. infants</span>}</Td>
                    <Td>
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => run(() => setMarkupRuleActiveAction(r.id, !r.active))}
                        title={r.active ? "Click to deactivate" : "Click to activate"}
                        className="disabled:opacity-50"
                      >
                        <StatusPill status={r.active ? "active" : "paused"} />
                      </button>
                    </Td>
                    <Td className="text-xs text-slate-500">{formatDate(r.updatedAt)}</Td>
                    <Td align="right">
                      {confirmId === r.id ? (
                        <span className="inline-flex items-center gap-1">
                          <button
                            type="button"
                            disabled={busy}
                            onClick={() => {
                              setConfirmId(null);
                              if (editing?.id === r.id) setEditing(null);
                              run(() => deleteMarkupRuleAction(r.id));
                            }}
                            className="px-2.5 py-1.5 rounded-lg text-xs font-semibold bg-rose-600 text-white hover:bg-rose-700"
                          >
                            Delete
                          </button>
                          <button
                            type="button"
                            onClick={() => setConfirmId(null)}
                            className="px-2.5 py-1.5 rounded-lg text-xs font-semibold text-slate-600 hover:bg-slate-100"
                          >
                            Cancel
                          </button>
                        </span>
                      ) : (
                        <span className="inline-flex items-center">
                          <button
                            type="button"
                            onClick={() => setEditing(r)}
                            title="Edit"
                            className="p-2 rounded-lg text-slate-400 hover:text-brand-600 hover:bg-brand-50 transition-colors"
                          >
                            <Pencil size={14} />
                          </button>
                          <button
                            type="button"
                            onClick={() => setConfirmId(r.id)}
                            title="Delete"
                            className="p-2 rounded-lg text-slate-400 hover:text-rose-600 hover:bg-rose-50 transition-colors"
                          >
                            <Trash2 size={14} />
                          </button>
                        </span>
                      )}
                    </Td>
                  </tr>
                ))}
              </tbody>
            </TableWrap>
          )}
        </Card>

        <PreviewCalculator />
      </div>

      <RuleForm key={editing?.id ?? "new"} rule={editing} onDone={() => setEditing(null)} />
    </div>
  );
}

function RuleForm({ rule, onDone }: { rule: MarkupRuleRow | null; onDone: () => void }) {
  const [state, formAction] = useActionState(rule ? updateMarkupRuleAction : createMarkupRuleAction, idleState);
  const e = state.ok ? undefined : state.fieldErrors;

  return (
    <Card
      title={rule ? "Edit rule" : "Add a rule"}
      description="Leave airline or airports empty to match any."
      action={
        rule ? (
          <button type="button" onClick={onDone} className="text-xs font-semibold text-slate-500 hover:text-slate-800">
            Cancel edit
          </button>
        ) : undefined
      }
    >
      <form action={formAction} className="space-y-4">
        <ActionMessage state={state} />
        {rule && <input type="hidden" name="id" value={rule.id} />}
        <TextInput label="Name" name="name" required defaultValue={rule?.name} placeholder="Biman domestic 7%" errors={e?.name} />
        <FormGrid cols={3}>
          <TextInput label="Airline" name="airlineCode" defaultValue={rule?.airlineCode ?? ""} placeholder="BS" hint="2-letter code" errors={e?.airlineCode} />
          <TextInput label="From" name="origin" defaultValue={rule?.origin ?? ""} placeholder="DAC" hint="IATA" errors={e?.origin} />
          <TextInput label="To" name="destination" defaultValue={rule?.destination ?? ""} placeholder="CXB" hint="IATA" errors={e?.destination} />
        </FormGrid>
        <FormGrid>
          <Select
            label="Type"
            name="type"
            defaultValue={rule?.type ?? "percent"}
            options={[
              { value: "percent", label: "Percent of base fare" },
              { value: "flat", label: "Flat per passenger" },
            ]}
          />
          <TextInput label="Value" name="value" type="number" min={0} max={100000} step={0.01} required defaultValue={rule?.value ?? 5} hint="% (0–100) or ৳" errors={e?.value} />
        </FormGrid>
        <TextInput label="Cap per passenger" name="maxAmount" type="number" min={0} prefix="৳" defaultValue={rule?.maxAmount ?? ""} placeholder="No cap" hint="Percent rules only." errors={e?.maxAmount} />
        <FormGrid>
          <TextInput label="Valid from" name="validFrom" type="date" defaultValue={rule?.validFrom ?? ""} hint="Booking date, optional" errors={e?.validFrom} />
          <TextInput label="Valid to" name="validTo" type="date" defaultValue={rule?.validTo ?? ""} errors={e?.validTo} />
        </FormGrid>
        <Toggle label="Also charge lap infants" name="applyToInfants" defaultChecked={rule?.applyToInfants} hint="Off by default — infants are normally exempt." />
        <SubmitButton pendingLabel="Saving...">{rule ? "Save changes" : "Add rule"}</SubmitButton>
      </form>
    </Card>
  );
}

const field =
  "w-full border border-slate-200 rounded-xl px-3 py-2.5 text-sm outline-none bg-white focus:border-brand-500 focus:ring-2 focus:ring-brand-100";

function PreviewCalculator() {
  const [pending, start] = useTransition();
  const [result, setResult] = useState<PreviewResult | null>(null);
  const [v, setV] = useState({ airline: "", origin: "", destination: "", baseFare: "10000", adults: "1", children: "0", infants: "0" });
  const set = (k: keyof typeof v) => (ev: React.ChangeEvent<HTMLInputElement>) => setV((p) => ({ ...p, [k]: ev.target.value }));

  return (
    <Card title="Preview" description="Test which active rule wins for a route and what it adds.">
      <form
        onSubmit={(ev) => {
          ev.preventDefault();
          start(async () => {
            setResult(
              await previewMarkupAction({
                airline: v.airline, origin: v.origin, destination: v.destination,
                baseFare: Number(v.baseFare), adults: Number(v.adults),
                children: Number(v.children), infants: Number(v.infants),
              }),
            );
          });
        }}
        className="space-y-4"
      >
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-4">
          <Lbl label="Airline"><input className={field} value={v.airline} onChange={set("airline")} placeholder="BS" maxLength={2} /></Lbl>
          <Lbl label="From"><input className={field} value={v.origin} onChange={set("origin")} placeholder="DAC" maxLength={3} /></Lbl>
          <Lbl label="To"><input className={field} value={v.destination} onChange={set("destination")} placeholder="CXB" maxLength={3} /></Lbl>
          <Lbl label="Base fare / pax (৳)"><input className={field} type="number" min={0} value={v.baseFare} onChange={set("baseFare")} /></Lbl>
        </div>
        <div className="grid grid-cols-3 gap-4">
          <Lbl label="Adults"><input className={field} type="number" min={0} max={9} value={v.adults} onChange={set("adults")} /></Lbl>
          <Lbl label="Children"><input className={field} type="number" min={0} max={9} value={v.children} onChange={set("children")} /></Lbl>
          <Lbl label="Infants"><input className={field} type="number" min={0} max={9} value={v.infants} onChange={set("infants")} /></Lbl>
        </div>
        <button
          type="submit"
          disabled={pending}
          className="inline-flex items-center gap-2 rounded-xl font-semibold px-5 py-2.5 text-sm bg-white border border-slate-200 hover:border-slate-300 text-slate-700 disabled:opacity-60"
        >
          {pending ? <Loader2 size={14} className="animate-spin" /> : <Calculator size={14} />}
          Calculate
        </button>
      </form>
      {result && (
        <div
          role="status"
          className={`mt-4 rounded-xl px-4 py-3 text-sm border ${result.ok ? "bg-slate-50 border-slate-200 text-slate-800" : "bg-rose-50 border-rose-200 text-rose-700"}`}
        >
          {!result.ok ? (
            result.message
          ) : result.ruleId ? (
            <>
              <p className="font-semibold">{result.ruleName}</p>
              <p className="text-xs text-slate-500">{result.ruleText}</p>
              <p className="mt-2">
                Markup <span className="font-bold">{formatCurrency(result.markup)}</span> on {formatCurrency(result.supplierTotal)} → customer pays{" "}
                <span className="font-bold">{formatCurrency(result.total)}</span>
              </p>
            </>
          ) : (
            <p>No active rule matches — no markup is added.</p>
          )}
        </div>
      )}
    </Card>
  );
}

function Lbl({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <label className="block">
      <span className="block text-xs font-semibold text-slate-600 mb-1.5">{label}</span>
      {children}
    </label>
  );
}
