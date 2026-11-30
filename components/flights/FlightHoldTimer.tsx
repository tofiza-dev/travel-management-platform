"use client";

import { useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { AlertTriangle, Clock } from "lucide-react";

/**
 * Counts down the payment window. Starts from a server-supplied number of
 * seconds (not an absolute time), so a wrong device clock cannot lie about the
 * hold. At zero the route is refreshed once: the server then releases the hold
 * and the page moves on to the "expired" state.
 */
export default function FlightHoldTimer({ secondsLeft }: { secondsLeft: number }) {
  const router = useRouter();
  const [elapsed, setElapsed] = useState(0);
  const refreshed = useRef(false);
  const left = Math.max(0, secondsLeft - elapsed);

  useEffect(() => {
    if (secondsLeft <= 0) return;
    const id = setInterval(() => setElapsed((n) => n + 1), 1000);
    return () => clearInterval(id);
  }, [secondsLeft]);

  useEffect(() => {
    if (left <= 0 && !refreshed.current) {
      refreshed.current = true;
      router.refresh();
    }
  }, [left, router]);

  if (left <= 0) {
    return (
      <div role="alert" className="rounded-2xl border border-rose-200 bg-rose-50 px-4 py-3 flex gap-2.5">
        <AlertTriangle size={16} className="text-rose-600 shrink-0 mt-0.5" aria-hidden="true" />
        <p className="text-sm text-rose-800">Your payment window has ended. We are releasing the seats…</p>
      </div>
    );
  }

  const minutes = Math.floor(left / 60);
  const seconds = left % 60;
  const urgent = left < 180;
  return (
    <div
      role="timer"
      className={`rounded-2xl border px-4 py-3 flex items-center gap-2.5 ${urgent ? "border-amber-200 bg-amber-50" : "border-slate-200 bg-white"}`}
    >
      <Clock size={16} className={urgent ? "text-amber-600" : "text-slate-400"} aria-hidden="true" />
      <p className={`text-sm ${urgent ? "text-amber-800" : "text-slate-600"}`}>
        Seats held for{" "}
        <span className="font-bold tabular-nums">{minutes}:{String(seconds).padStart(2, "0")}</span>
      </p>
    </div>
  );
}
