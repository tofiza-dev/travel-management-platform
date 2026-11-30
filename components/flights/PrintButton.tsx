"use client";

import { Printer } from "lucide-react";

export default function PrintButton() {
  return (
    <button
      type="button"
      onClick={() => window.print()}
      className="inline-flex items-center justify-center gap-2 px-5 py-3 border-2 border-slate-200 hover:border-brand-300 text-slate-700 font-bold rounded-xl transition-colors"
    >
      <Printer size={16} aria-hidden="true" /> Print e-ticket
    </button>
  );
}
