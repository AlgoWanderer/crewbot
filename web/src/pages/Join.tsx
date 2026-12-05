import { useEffect, useState } from "react";
import { Link, useNavigate, useParams } from "react-router";
import { api } from "../api.ts";
import { Button, Logo } from "../components/ui.tsx";

export function JoinPage() {
  const { code = "" } = useParams();
  const nav = useNavigate();
  const [info, setInfo] = useState<Awaited<ReturnType<typeof api.invite>> | null>(null);
  const [err, setErr] = useState("");

  useEffect(() => {
    api.invite(code).then(setInfo).catch((e: Error) => setErr(e.message));
  }, [code]);

  return (
    <main className="mx-auto max-w-md px-6 py-16">
      <Logo />
      <div className="mt-12 rounded-lg border border-line bg-card p-6">
        <div className="eyebrow">invite</div>
        {err && <p className="mt-3 text-sm text-signal">{err}</p>}
        {!err && !info && <p className="eyebrow mt-3">checking…</p>}
        {info && (
          <>
            <h1 className="mt-2 text-2xl font-semibold">{info.room.name}</h1>
            <p className="mt-1 text-sm text-muted">{info.members} member{info.members === 1 ? "" : "s"}</p>
            {info.already ? (
              <Button className="mt-6 w-full" onClick={() => nav(`/r/${info.room.id}`)}>You&rsquo;re already in. Open room</Button>
            ) : (
              <Button
                className="mt-6 w-full"
                onClick={async () => {
                  try {
                    const room = await api.acceptInvite(code);
                    nav(`/r/${room.id}`);
                  } catch (e) {
                    setErr((e as Error).message);
                  }
                }}
              >
                Join room
              </Button>
            )}
          </>
        )}
        <Link to="/" className="eyebrow mt-6 block hover:text-ink">← your rooms</Link>
      </div>
    </main>
  );
}
