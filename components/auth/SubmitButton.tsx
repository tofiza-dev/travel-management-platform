"use client";

import { useFormStatus } from "react-dom";
import { ArrowRight } from "lucide-react";
import Button from "@/components/ui/Button";

export default function SubmitButton({
  children,
  pendingLabel,
  showArrow = true,
}: {
  children: React.ReactNode;
  pendingLabel: string;
  showArrow?: boolean;
}) {
  const { pending } = useFormStatus();
  return (
    <Button
      type="submit"
      variant="accent"
      fullWidth
      size="lg"
      loading={pending}
      className="group mt-3 font-semibold tracking-tight shadow-[0_10px_24px_-10px_rgba(249,115,22,0.65)] hover:shadow-[0_14px_28px_-10px_rgba(249,115,22,0.75)]"
    >
      {pending ? pendingLabel : children}
      {!pending && showArrow && (
        <ArrowRight size={17} className="transition-transform duration-200 group-hover:translate-x-0.5" />
      )}
    </Button>
  );
}
