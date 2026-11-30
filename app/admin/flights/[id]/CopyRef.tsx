"use client";

import { useState } from "react";
import { Check, Copy } from "lucide-react";

/** Opaque supplier reference: truncated on screen, full value on copy / hover. */
export default function CopyRef({ value, label }: { value: string | null | undefined; label?: string }) {
  const [done, setDone] = useState(false);
  if (!value) return <span className="text-slate-300">—</span>;
  const short = value.length > 18 ? `${value.slice(0, 8)}…${value.slice(-6)}` : value;
  return (
    <span className="inline-flex items-center gap-1.5">
      <code title={value} className="font-mono text-[11px] text-slate-700">{short}</code>
      <button
        type="button"
        aria-label={`Copy ${label ?? "reference"}`}
        onClick={async () => {
          try {
            await navigator.clipboard.writeText(value);
            setDone(true);
            setTimeout(() => setDone(false), 1500);
          } catch {
            /* clipboard unavailable — the full value is in the title attribute */
          }
        }}
        className="p-1 rounded-md text-slate-400 hover:text-slate-700 hover:bg-slate-100"
      >
        {done ? <Check size={12} className="text-emerald-600" /> : <Copy size={12} />}
      </button>
    </span>
  );
}
