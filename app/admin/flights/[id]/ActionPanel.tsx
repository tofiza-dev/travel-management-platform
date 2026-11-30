"use client";

import { useActionState, useState } from "react";
import { Loader2, RefreshCw, RotateCcw, Ban, CheckCheck, Undo2, Search } from "lucide-react";
import {
  retryTicketingAction, reconcileFlightAction, refreshPnrAction,
  markFlightResolvedAction, cancelFlightHoldStaffAction, recordFlightRefundAction,
} from "@/lib/actions/flight-booking";
import { idleState, type ActionState } from "@/lib/actions/_result";
import { ActionMessage } from "@/components/admin/SubmitBar";

export interface ActionFlags {
  refreshPnr: boolean;
  reconcile: boolean;
  retry: boolean;
  cancelHold: boolean;
  resolve: boolean;
  /** Finance / super admin only — null hides the control. */
  refund: { remaining: number } | null;
}

type Action = (prev: ActionState, formData: FormData) => Promise<ActionState>;

const field =
  "w-full border border-slate-200 rounded-xl px-3 py-2 text-sm bg-white outline-none focus:border-brand-500 focus:ring-2 focus:ring-brand-100";

/** One staff action: a button that either submits straight away or opens a small confirm form. */
function ActionBox({
  id, action, label, icon: Icon, tone = "default", confirm, children,
}: {
  id: string;
  action: Action;
  label: string;
  icon: React.ComponentType<{ size?: number; className?: string }>;
  tone?: "default" | "danger";
  /** When set, clicking opens a form with this explanation (and `children` as fields) first. */
  confirm?: string;
  children?: React.ReactNode;
}) {
  const [state, formAction, pending] = useActionState(action, idleState);
  const [open, setOpen] = useState(false);
  const btn =
    tone === "danger"
      ? "bg-rose-600 hover:bg-rose-700 text-white"
      : "bg-white border border-slate-200 hover:border-slate-300 text-slate-700";

  return (
    <div className="space-y-2">
      <form action={formAction} className={open ? "rounded-xl border border-slate-200 bg-slate-50 p-3 space-y-3" : ""}>
        <input type="hidden" name="id" value={id} />
        {open && confirm && <p className="text-xs text-slate-600">{confirm}</p>}
        {open && children}
        <div className="flex gap-2">
          {confirm && !open ? (
            <button
              key="open"
              type="button"
              onClick={() => setOpen(true)}
              className={`inline-flex items-center gap-2 rounded-xl font-semibold px-3 py-1.5 text-xs ${btn}`}
            >
              <Icon size={13} /> {label}
            </button>
          ) : (
            <button
              key="submit"
              type="submit"
              disabled={pending}
              className={`inline-flex items-center gap-2 rounded-xl font-semibold px-3 py-1.5 text-xs disabled:opacity-60 ${btn}`}
            >
              {pending ? <Loader2 size={13} className="animate-spin" /> : <Icon size={13} />}
              {pending ? "Working…" : confirm ? `Confirm: ${label}` : label}
            </button>
          )}
          {open && (
            <button
              type="button"
              onClick={() => setOpen(false)}
              disabled={pending}
              className="px-3 py-1.5 text-xs font-semibold text-slate-500 hover:text-slate-800"
            >
              Close
            </button>
          )}
        </div>
      </form>
      {state.message && <ActionMessage state={state} />}
    </div>
  );
}

export default function ActionPanel({ id, flags }: { id: string; flags: ActionFlags }) {
  const any =
    flags.refreshPnr || flags.reconcile || flags.retry || flags.cancelHold || flags.resolve || flags.refund;
  if (!any) {
    return <p className="text-sm text-slate-500">No actions available for this booking in its current state.</p>;
  }
  return (
    <div className="space-y-4">
      {flags.refreshPnr && (
        <ActionBox id={id} action={refreshPnrAction} label="Refresh PNR" icon={RefreshCw} />
      )}
      {flags.reconcile && (
        <ActionBox id={id} action={reconcileFlightAction} label="Reconcile with supplier" icon={Search} />
      )}
      {flags.retry && (
        <ActionBox
          id={id}
          action={retryTicketingAction}
          label="Retry ticketing"
          icon={RotateCcw}
          confirm="This first checks the supplier's ticketing report. If tickets were already issued they are recorded and nothing is re-sent; only when the supplier shows no ticket is NewTicket called again."
        />
      )}
      {flags.cancelHold && (
        <ActionBox
          id={id}
          action={cancelFlightHoldStaffAction}
          label="Cancel hold"
          icon={Ban}
          tone="danger"
          confirm="Releases the seats at the supplier and cancels this booking. The customer is emailed."
        >
          <label className="block text-xs font-semibold text-slate-600">
            Reason
            <input name="reason" required minLength={3} maxLength={200} className={`${field} mt-1`} />
          </label>
        </ActionBox>
      )}
      {flags.resolve && (
        <ActionBox
          id={id}
          action={markFlightResolvedAction}
          label="Mark resolved"
          icon={CheckCheck}
          confirm="Clears the attention flag. Use this only after the situation is fixed (for example tickets recorded or refund handled)."
        >
          <label className="block text-xs font-semibold text-slate-600">
            Note
            <textarea name="note" required minLength={3} maxLength={500} rows={2} className={`${field} mt-1`} />
          </label>
        </ActionBox>
      )}
      {flags.refund && (
        <ActionBox
          id={id}
          action={recordFlightRefundAction}
          label="Record refund"
          icon={Undo2}
          confirm={`Refunds through the gateway unless “already refunded elsewhere” is ticked. At most ৳${flags.refund.remaining.toLocaleString("en-BD")} can still be refunded.`}
        >
          <label className="block text-xs font-semibold text-slate-600">
            Amount (৳, whole taka)
            <input
              name="amount" type="number" min={1} max={flags.refund.remaining} step={1} required
              defaultValue={flags.refund.remaining} className={`${field} mt-1`}
            />
          </label>
          <label className="block text-xs font-semibold text-slate-600">
            Note
            <input name="note" required minLength={3} maxLength={255} className={`${field} mt-1`} />
          </label>
          <label className="flex items-center gap-2 text-xs text-slate-700">
            <input type="checkbox" name="manual" value="1" className="rounded border-slate-300" />
            Already refunded elsewhere (record only, do not call the gateway)
          </label>
        </ActionBox>
      )}
    </div>
  );
}
