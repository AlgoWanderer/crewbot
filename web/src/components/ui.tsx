import { useState, type ButtonHTMLAttributes, type InputHTMLAttributes, type ReactNode } from "react";
import type { BotStatus } from "@crewbot/shared";

export function Logo({ size = "md" }: { size?: "md" | "lg" }) {
  const big = size === "lg";
  return (
    <span className="inline-flex items-center gap-2 select-none">
      <svg viewBox="0 0 32 32" className={big ? "h-9 w-9" : "h-6 w-6"} aria-hidden>
        <rect width="32" height="32" rx="7" className="fill-ink" />
        <circle cx="11" cy="16" r="3.2" className="fill-paper" />
        <circle cx="21" cy="16" r="3.2" className="fill-signal" />
        <path d="M14.5 16h3" className="stroke-paper" strokeWidth="2" strokeLinecap="round" />
      </svg>
      <span className={`font-mono font-semibold tracking-tight ${big ? "text-3xl" : "text-lg"}`}>crewbot</span>
    </span>
  );
}

type Variant = "primary" | "ghost" | "danger";
export function Button({
  variant = "primary",
  className = "",
  ...props
}: ButtonHTMLAttributes<HTMLButtonElement> & { variant?: Variant }) {
  const styles: Record<Variant, string> = {
    primary: "bg-ink text-paper hover:bg-ink/85",
    ghost: "border border-line text-ink hover:bg-card",
    danger: "border border-signal/50 text-signal hover:bg-signal-soft",
  };
  return (
    <button
      {...props}
      className={`inline-flex shrink-0 items-center justify-center gap-2 whitespace-nowrap rounded-md px-3.5 py-2 text-sm font-medium transition-colors disabled:cursor-not-allowed disabled:opacity-50 ${styles[variant]} ${className}`}
    />
  );
}

export function Input(props: InputHTMLAttributes<HTMLInputElement>) {
  return (
    <input
      {...props}
      className={`w-full rounded-md border border-line bg-card px-3 py-2 text-sm placeholder:text-muted/70 focus:border-ink focus:outline-none ${props.className ?? ""}`}
    />
  );
}

export function Avatar({ src, name, size = 24 }: { src?: string; name: string; size?: number }) {
  if (src)
    return <img src={src} alt="" width={size} height={size} className="rounded-full border border-line" style={{ width: size, height: size }} />;
  return (
    <span
      className="inline-grid place-items-center rounded-full border border-line bg-card font-mono text-[10px] uppercase text-muted"
      style={{ width: size, height: size }}
      aria-hidden
    >
      {name.slice(0, 2)}
    </span>
  );
}

const STATUS: Record<BotStatus, { label: string; dot: string; text: string }> = {
  sleeping: { label: "asleep", dot: "bg-sleep", text: "text-sleep" },
  working: { label: "working", dot: "bg-signal dot-working", text: "text-signal" },
  offline: { label: "offline", dot: "bg-line", text: "text-muted" },
};

export function StatusDot({ status }: { status: BotStatus }) {
  const s = STATUS[status];
  return <span className={`inline-block h-2 w-2 shrink-0 rounded-full ${s.dot}`} aria-hidden />;
}

export function StatusLabel({ status }: { status: BotStatus }) {
  const s = STATUS[status];
  return (
    <span className={`inline-flex items-center gap-1.5 font-mono text-[11px] ${s.text}`}>
      <StatusDot status={status} />
      {s.label}
    </span>
  );
}

/** Read-only value with a copy button. `secret` blurs it until hovered/focused. */
export function CopyField({ value, label, secret = false, multiline = false }: { value: string; label?: string; secret?: boolean; multiline?: boolean }) {
  const [copied, setCopied] = useState(false);
  const copy = async () => {
    await navigator.clipboard.writeText(value);
    setCopied(true);
    setTimeout(() => setCopied(false), 1500);
  };
  return (
    <div>
      {label && <div className="eyebrow mb-1">{label}</div>}
      <div className="group flex items-start gap-2 rounded-md border border-line bg-card p-2">
        <code
          tabIndex={0}
          className={`min-w-0 flex-1 font-mono text-xs leading-relaxed ${multiline ? "whitespace-pre-wrap break-words" : "truncate"} ${secret ? "blur-[3px] transition group-hover:blur-0 focus:blur-0" : ""}`}
        >
          {value}
        </code>
        <button onClick={copy} className="shrink-0 rounded border border-line px-2 py-0.5 font-mono text-[11px] hover:bg-paper">
          {copied ? "copied" : "copy"}
        </button>
      </div>
    </div>
  );
}

export function Modal({ title, children, onClose }: { title: string; children: ReactNode; onClose: () => void }) {
  return (
    <div className="fixed inset-0 z-50 grid place-items-center bg-ink/40 p-4" onMouseDown={onClose} role="dialog" aria-modal aria-label={title}>
      <div className="max-h-[90vh] w-full max-w-xl overflow-y-auto rounded-lg border border-line bg-paper p-6 shadow-2xl" onMouseDown={(e) => e.stopPropagation()}>
        <div className="mb-4 flex items-start justify-between gap-4">
          <h2 className="text-lg font-semibold">{title}</h2>
          <button onClick={onClose} className="eyebrow hover:text-ink" aria-label="close">close</button>
        </div>
        {children}
      </div>
    </div>
  );
}

export function ErrorText({ children }: { children: ReactNode }) {
  if (!children) return null;
  return <p className="mt-2 text-sm text-signal" role="alert">{children}</p>;
}
