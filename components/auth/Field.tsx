"use client";

import { useId, useState } from "react";
import { AlertCircle, CheckCircle2, Eye, EyeOff, type LucideIcon } from "lucide-react";

export function Field({
  label,
  name,
  type = "text",
  icon: Icon,
  placeholder,
  errors,
  defaultValue,
  value,
  required = true,
  autoComplete,
  labelAction,
  onValueChange,
}: {
  label: string;
  name: string;
  type?: string;
  icon?: LucideIcon;
  placeholder?: string;
  errors?: string[];
  defaultValue?: string;
  /**
   * Pass this to run the input controlled. React 19 resets an uncontrolled form
   * once its action settles, which would wipe everything the guest typed the
   * moment the server rejects one field.
   */
  value?: string;
  required?: boolean;
  autoComplete?: string;
  labelAction?: React.ReactNode;
  /** Notified on every keystroke, for things like a password strength meter. */
  onValueChange?: (value: string) => void;
}) {
  const id = useId();
  const [reveal, setReveal] = useState(false);
  const isPassword = type === "password";
  const invalid = Boolean(errors?.length);

  return (
    <div>
      <div className="flex items-center justify-between mb-2">
        <label htmlFor={id} className="text-[13px] font-medium text-slate-700 tracking-tight">
          {label}
        </label>
        {labelAction}
      </div>
      <div className="group relative">
        {Icon && (
          <Icon
            size={17}
            strokeWidth={1.75}
            aria-hidden="true"
            className={`absolute left-3.5 top-1/2 -translate-y-1/2 transition-colors pointer-events-none ${
              invalid ? "text-red-400" : "text-slate-400 group-focus-within:text-brand-600"
            }`}
          />
        )}
        <input
          id={id}
          name={name}
          type={isPassword && reveal ? "text" : type}
          placeholder={placeholder}
          {...(value === undefined ? { defaultValue } : { value })}
          required={required}
          autoComplete={autoComplete}
          onChange={onValueChange ? (e) => onValueChange(e.target.value) : undefined}
          readOnly={value !== undefined && !onValueChange}
          aria-invalid={invalid}
          aria-describedby={invalid ? `${id}-error` : undefined}
          className={`w-full h-12 border rounded-xl text-[15px] text-slate-900 placeholder:text-slate-400 outline-none! transition-[border-color,background-color,box-shadow] duration-150 read-only:text-slate-500 ${
            Icon ? "pl-11" : "pl-4"
          } ${isPassword ? "pr-12" : "pr-4"} ${
            invalid
              ? "bg-red-50/40 border-red-300 focus:bg-white focus:border-red-500 focus:ring-4 focus:ring-red-500/10"
              : "bg-slate-50/70 border-slate-200 hover:border-slate-300 focus:bg-white focus:border-brand-400 focus:ring-4 focus:ring-brand-400/15"
          }`}
        />
        {isPassword && (
          <button
            type="button"
            onClick={() => setReveal((v) => !v)}
            aria-label={reveal ? "Hide password" : "Show password"}
            className="absolute right-2 top-1/2 -translate-y-1/2 w-8 h-8 rounded-lg flex items-center justify-center text-slate-400 hover:text-slate-700 hover:bg-slate-100 transition-colors"
          >
            {reveal ? <EyeOff size={17} strokeWidth={1.75} /> : <Eye size={17} strokeWidth={1.75} />}
          </button>
        )}
      </div>
      {invalid && (
        <p id={`${id}-error`} className="mt-1.5 flex items-center gap-1.5 text-xs font-medium text-red-600">
          <AlertCircle size={13} aria-hidden="true" className="shrink-0" />
          {errors![0]}
        </p>
      )}
    </div>
  );
}

export function FormMessage({ state }: { state: { ok: boolean; message?: string } }) {
  if (!state.message) return null;
  return (
    <div
      role="status"
      className={`flex items-start gap-2.5 rounded-xl px-4 py-3 text-sm leading-snug border ${
        state.ok
          ? "bg-emerald-50 text-emerald-800 border-emerald-200"
          : "bg-red-50 text-red-700 border-red-200"
      }`}
    >
      {state.ok ? (
        <CheckCircle2 size={17} aria-hidden="true" className="shrink-0 mt-px" />
      ) : (
        <AlertCircle size={17} aria-hidden="true" className="shrink-0 mt-px" />
      )}
      <span>{state.message}</span>
    </div>
  );
}
