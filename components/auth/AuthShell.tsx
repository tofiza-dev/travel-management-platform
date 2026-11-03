import Link from "next/link";
import Image from "next/image";

export default function AuthShell({
  tagline,
  title,
  subtitle,
  children,
  footer,
}: {
  tagline: string;
  title: string;
  subtitle?: string;
  children: React.ReactNode;
  footer?: React.ReactNode;
}) {
  return (
    <div className="min-h-screen bg-gradient-to-br from-brand-700 via-brand-800 to-slate-900 flex items-center justify-center p-4 py-8">
      <div className="w-full max-w-md">
        <div className="text-center mb-8">
          <Link href="/" className="inline-block">
            <Image
              src="/asset/tofiza.png"
              alt="Tofiza Tours &amp; Travels"
              width={340}
              height={100}
              priority
              className="h-10 w-auto object-contain brightness-0 invert mx-auto"
            />
          </Link>
          <p className="text-brand-200 text-sm mt-2">{tagline}</p>
        </div>

        <div className="relative overflow-hidden bg-white rounded-3xl shadow-[0_30px_80px_-20px_rgba(3,7,38,0.6)] ring-1 ring-white/10 px-6 py-8 sm:px-9 sm:py-10">
          {/* Brand-to-accent hairline across the top edge. */}
          <div
            aria-hidden="true"
            className="absolute inset-x-0 top-0 h-1 bg-gradient-to-r from-brand-500 via-brand-400 to-secondary-500"
          />
          <h1 className="font-display text-[28px] sm:text-[32px] leading-tight font-semibold text-brand-900 tracking-tight">
            {title}
          </h1>
          {subtitle && <p className="mt-1.5 text-slate-500 text-sm leading-relaxed">{subtitle}</p>}
          <div className="mt-7">{children}</div>
          {footer && (
            <div className="mt-8 pt-6 border-t border-slate-100 text-center text-sm text-slate-500">
              {footer}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
