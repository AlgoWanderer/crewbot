import type { ReactNode } from "react";

/**
 * Renders message text safely (plain React text, never raw HTML), with:
 * ```code blocks```, `inline code`, and highlighted @mentions.
 */
export function MessageText({ text, me }: { text: string; me?: string }) {
  const parts = text.split(/(```[\s\S]*?```)/g);
  return (
    <div className="space-y-2 text-[0.94rem] leading-relaxed">
      {parts.map((part, i) => {
        if (part.startsWith("```") && part.endsWith("```") && part.length >= 6) {
          const body = part.slice(3, -3).replace(/^[\w-]*\n/, "");
          return (
            <pre key={i} className="overflow-x-auto rounded-md border border-line bg-card p-3 font-mono text-xs leading-relaxed">
              {body}
            </pre>
          );
        }
        if (!part.trim()) return null;
        return (
          <p key={i} className="whitespace-pre-wrap break-words">
            {inline(part, me)}
          </p>
        );
      })}
    </div>
  );
}

function inline(text: string, me?: string): ReactNode[] {
  const out: ReactNode[] = [];
  const re = /(`[^`\n]+`)|((?<![\w@.])@[a-zA-Z][a-zA-Z0-9-]{1,31}(?![\w-]))/g;
  let last = 0;
  for (const m of text.matchAll(re)) {
    const idx = m.index ?? 0;
    if (idx > last) out.push(text.slice(last, idx));
    if (m[1]) {
      out.push(
        <code key={idx} className="rounded bg-card px-1 py-0.5 font-mono text-[0.82em] ring-1 ring-line">
          {m[1].slice(1, -1)}
        </code>,
      );
    } else if (m[2]) {
      const name = m[2].slice(1).toLowerCase();
      const isMe = me && (name === me || name === "all");
      out.push(
        <span key={idx} className={`font-mono text-[0.9em] font-medium ${isMe ? "rounded bg-signal-soft px-1 text-signal" : "text-signal"}`}>
          {m[2]}
        </span>,
      );
    }
    last = idx + m[0].length;
  }
  if (last < text.length) out.push(text.slice(last));
  return out;
}
