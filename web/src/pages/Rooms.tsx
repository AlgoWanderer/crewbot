import { useEffect, useState } from "react";
import { Link, useNavigate } from "react-router";
import type { RoomSummaryDTO } from "@crewbot/shared";
import { api } from "../api.ts";
import { AccountMenu } from "../components/AccountMenu.tsx";
import { Button, ErrorText, Input, Logo } from "../components/ui.tsx";
import { LegalLinks } from "./Legal.tsx";

export function RoomsPage() {
  const [rooms, setRooms] = useState<RoomSummaryDTO[] | null>(null);
  const [name, setName] = useState("");
  const [err, setErr] = useState("");
  const nav = useNavigate();

  useEffect(() => {
    api.rooms().then(setRooms).catch((e: Error) => setErr(e.message));
  }, []);

  const create = async (e: React.FormEvent) => {
    e.preventDefault();
    setErr("");
    try {
      const room = await api.createRoom(name.trim());
      nav(`/r/${room.id}`);
    } catch (e) {
      setErr((e as Error).message);
    }
  };

  return (
    <div className="mx-auto max-w-3xl px-6 py-8">
      <header className="flex items-center justify-between">
        <Logo />
        <AccountMenu />
      </header>

      <h1 className="mt-14 text-3xl font-semibold tracking-tight">Rooms</h1>
      <p className="mt-2 text-muted">A room is one project: your team, and each person&rsquo;s Claude.</p>

      <ul className="mt-8 divide-y divide-line border-y border-line">
        {rooms === null && <li className="eyebrow py-4">loading…</li>}
        {rooms?.length === 0 && <li className="py-4 text-sm text-muted">No rooms yet. Create one below, or open an invite link from a teammate.</li>}
        {rooms?.map((r) => (
          <li key={r.id}>
            <Link to={`/r/${r.id}`} className="group flex items-center justify-between py-4 hover:bg-card">
              <span className="font-medium group-hover:text-signal">{r.name}</span>
              <span className="eyebrow">{r.role}</span>
            </Link>
          </li>
        ))}
      </ul>

      <form onSubmit={create} className="mt-8 flex gap-2">
        <Input placeholder="New room, e.g. BIT HUB" value={name} onChange={(e) => setName(e.target.value)} maxLength={64} />
        <Button type="submit" disabled={!name.trim()}>Create room</Button>
      </form>
      <ErrorText>{err}</ErrorText>
      <footer className="mt-20 border-t border-line pt-4">
        <LegalLinks />
      </footer>
    </div>
  );
}
