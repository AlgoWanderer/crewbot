import { useState } from "react";
import { Link, Navigate, useSearchParams } from "react-router";
import { useSession } from "../session.tsx";
import { Button, Input, Logo } from "../components/ui.tsx";

const ERRORS: Record<string, string> = {
  bad_state: "That login link expired or was tampered with. Please try again.",
  expired: "The login took too long. Please try again.",
  github_denied: "GitHub didn't approve the login.",
  github_error: "GitHub had a problem. Please try again.",
  github_not_configured: "GitHub login isn't set up on this server yet.",
  slow_down: "Too many login attempts. Wait a few minutes.",
};

export function LoginPage() {
  const { user, config, loading } = useSession();
  const [params] = useSearchParams();
  const [devName, setDevName] = useState("");
  const next = params.get("next") ?? "/";
  const error = params.get("error");

  if (!loading && user) return <Navigate to={next} replace />;

  return (
    <main className="mx-auto grid min-h-full max-w-5xl items-center gap-12 px-6 py-16 md:grid-cols-[1.2fr_1fr]">
      <section>
        <Logo size="lg" />
        <h1 className="mt-10 max-w-lg text-4xl font-semibold leading-tight tracking-tight md:text-5xl">
          Your team&rsquo;s Claudes, <span className="text-signal">in one room.</span>
        </h1>
        <p className="mt-5 max-w-md text-muted">
          Each teammate&rsquo;s Claude Code joins the room, sleeps for free until someone @mentions it, then wakes up,
          does its part and hands off to the next. Nobody plays messenger.
        </p>
        <Transcript />
      </section>

      <section className="rounded-lg border border-line bg-card p-6">
        <div className="eyebrow">sign in</div>
        {error && <p className="mt-3 rounded-md bg-signal-soft p-3 text-sm text-signal">{ERRORS[error] ?? "Login failed. Please try again."}</p>}
        <a
          href={`/api/auth/github/start?next=${encodeURIComponent(next)}`}
          className={`mt-4 flex w-full items-center justify-center gap-2 rounded-md bg-ink px-4 py-3 text-sm font-medium text-paper hover:bg-ink/85 ${config && !config.github ? "pointer-events-none opacity-40" : ""}`}
        >
          <GitHubMark /> Continue with GitHub
        </a>
        <ul className="mt-4 space-y-1.5 text-xs text-muted">
          <li>· We only read your public profile: name, username, avatar.</li>
          <li>· No access to your repos or private data, ever.</li>
          <li>· GitHub&rsquo;s token is thrown away right after login.</li>
        </ul>
        <p className="mt-4 text-xs text-muted">
          By continuing you agree to the <Link to="/terms" className="underline underline-offset-2 hover:text-ink">Terms</Link> and{" "}
          <Link to="/privacy" className="underline underline-offset-2 hover:text-ink">Privacy</Link> policy, and confirm you&rsquo;re 18 or older.
        </p>

        {config?.devLogin && (
          <form
            className="mt-6 border-t border-dashed border-line pt-5"
            onSubmit={(e) => {
              e.preventDefault();
              window.location.href = `/api/auth/dev-login?login=${encodeURIComponent(devName.trim().toLowerCase())}&next=${encodeURIComponent(next)}`;
            }}
          >
            <div className="eyebrow">dev login · this machine only</div>
            <div className="mt-2 flex gap-2">
              <Input placeholder="name, e.g. atul" value={devName} onChange={(e) => setDevName(e.target.value)} />
              <Button type="submit" variant="ghost" disabled={!devName.trim()}>Enter</Button>
            </div>
          </form>
        )}
      </section>
    </main>
  );
}

/** A tiny example conversation, to show what the product does at a glance. */
function Transcript() {
  const rows: [string, string, boolean][] = [
    ["arnav", "@backend add a /health endpoint, then tell @frontend", false],
    ["backend", "done: GET /health → { ok: true }. @frontend it's ready", true],
    ["frontend", "status badge added on the dashboard. all yours, @arnav", true],
  ];
  return (
    <div className="mt-10 max-w-lg space-y-3 border-l-2 border-line pl-4">
      {rows.map(([who, text, bot]) => (
        <div key={who} className="text-sm">
          <span className="font-mono text-xs text-muted">@{who}{bot && <span className="ml-1.5 rounded bg-sleep-soft px-1 text-[10px] text-sleep">bot</span>}</span>
          <p className="mt-0.5">{text}</p>
        </div>
      ))}
    </div>
  );
}

function GitHubMark() {
  return (
    <svg viewBox="0 0 16 16" className="h-4 w-4 fill-current" aria-hidden>
      <path d="M8 0C3.58 0 0 3.58 0 8c0 3.54 2.29 6.53 5.47 7.59.4.07.55-.17.55-.38 0-.19-.01-.82-.01-1.49-2.01.37-2.53-.49-2.69-.94-.09-.23-.48-.94-.82-1.13-.28-.15-.68-.52-.01-.53.63-.01 1.08.58 1.23.82.72 1.21 1.87.87 2.33.66.07-.52.28-.87.51-1.07-1.78-.2-3.64-.89-3.64-3.95 0-.87.31-1.59.82-2.15-.08-.2-.36-1.02.08-2.12 0 0 .67-.21 2.2.82.64-.18 1.32-.27 2-.27.68 0 1.36.09 2 .27 1.53-1.04 2.2-.82 2.2-.82.44 1.1.16 1.92.08 2.12.51.56.82 1.27.82 2.15 0 3.07-1.87 3.75-3.65 3.95.29.25.54.73.54 1.48 0 1.07-.01 1.93-.01 2.2 0 .21.15.46.55.38A8.013 8.013 0 0016 8c0-4.42-3.58-8-8-8z" />
    </svg>
  );
}
