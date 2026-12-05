import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { Link, useNavigate, useParams } from "react-router";
import { EV, type BotDTO, type BotStatus, type MessageDTO, type RoomDetailDTO } from "@crewbot/shared";
import { api, connectLive } from "../api.ts";
import { useSession } from "../session.tsx";
import { AccountMenu } from "../components/AccountMenu.tsx";
import { MessageText } from "../components/MessageText.tsx";
import { AddBotForm, TokenReveal } from "../components/AddBot.tsx";
import { Avatar, Button, CopyField, ErrorText, Input, Logo, Modal, StatusLabel } from "../components/ui.tsx";

export function RoomPage() {
  const { roomId = "" } = useParams();
  const nav = useNavigate();
  const { user, config } = useSession();
  const [room, setRoom] = useState<RoomDetailDTO | null>(null);
  const [messages, setMessages] = useState<MessageDTO[]>([]);
  const [live, setLive] = useState(false);
  const [err, setErr] = useState("");

  const loadRoom = useCallback(() => api.room(roomId).then(setRoom), [roomId]);
  const loadMessages = useCallback(
    () => api.messages(roomId).then((list) => setMessages((prev) => mergeMessages(prev, list))),
    [roomId],
  );

  useEffect(() => {
    setRoom(null);
    setMessages([]);
    setErr("");
    Promise.all([loadRoom(), loadMessages()]).catch((e: Error) => setErr(e.message));
  }, [loadRoom, loadMessages]);

  // Live updates straight from the hub.
  useEffect(() => {
    if (!config?.hubUrl) return;
    const socket = connectLive(config.hubUrl);
    socket.on("connect", () => {
      socket.emit(EV.join, { roomId }, (res: { ok: boolean }) => {
        setLive(res.ok);
        if (res.ok) void loadMessages().catch(() => {}); // catch up on anything missed while disconnected
      });
    });
    socket.on("disconnect", () => setLive(false));
    socket.on(EV.newMessage, (m: MessageDTO) => {
      if (m.room === roomId) setMessages((prev) => mergeMessages(prev, [m]));
    });
    socket.on(EV.botStatus, ({ bot, status }: { bot: string; status: BotStatus }) => {
      setRoom((r) => (r ? { ...r, bots: r.bots.map((b) => (b.name === bot ? { ...b, status } : b)) } : r));
    });
    // Someone joined or left, or a bot was added or removed.
    socket.on(EV.roomChanged, () => void loadRoom().catch(() => {}));
    socket.on(EV.messagesRemoved, ({ roomId: from, ids }: { roomId: string; ids: string[] }) => {
      if (from !== roomId) return;
      const gone = new Set(ids);
      setMessages((prev) => prev.filter((m) => !gone.has(m.id)));
    });
    socket.on(EV.removed, ({ roomId: gone }: { roomId: string }) => {
      if (gone === roomId) nav("/", { replace: true });
    });
    return () => {
      socket.disconnect();
    };
  }, [config?.hubUrl, roomId, loadMessages, loadRoom, nav]);

  if (err) {
    return (
      <div className="mx-auto max-w-md px-6 py-20 text-center">
        <p className="text-signal">{err}</p>
        <Link to="/" className="eyebrow mt-4 inline-block hover:text-ink">← your rooms</Link>
      </div>
    );
  }

  return (
    <div className="flex h-full flex-col">
      <header className="flex items-center justify-between gap-4 border-b border-line px-5 py-3">
        <div className="flex min-w-0 items-center gap-4">
          <Link to="/" aria-label="all rooms"><Logo /></Link>
          <span className="text-line">/</span>
          <h1 className="truncate font-medium">{room?.name ?? "…"}</h1>
          <span className={`inline-flex items-center gap-1.5 font-mono text-[11px] ${live ? "text-ok" : "text-muted"}`}>
            <span className={`h-1.5 w-1.5 rounded-full ${live ? "bg-ok" : "bg-line"}`} />
            {live ? "live" : "connecting"}
          </span>
        </div>
        <AccountMenu />
      </header>

      <div className="grid min-h-0 flex-1 md:grid-cols-[1fr_320px]">
        <section className="flex min-h-0 flex-col">
          <Transcript messages={messages} me={user?.login} />
          <Composer roomId={roomId} bots={room?.bots ?? []} />
        </section>
        {room && <CrewPanel room={room} me={user?.login} hubUrl={config?.hubUrl ?? ""} onChange={loadRoom} />}
      </div>
    </div>
  );
}

function mergeMessages(prev: MessageDTO[], incoming: MessageDTO[]): MessageDTO[] {
  const byId = new Map(prev.map((m) => [m.id, m]));
  for (const m of incoming) byId.set(m.id, m);
  return [...byId.values()].sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
}

const timeOf = (iso: string) => new Date(iso).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });

function Transcript({ messages, me }: { messages: MessageDTO[]; me?: string }) {
  const ref = useRef<HTMLDivElement>(null);
  const stick = useRef(true);
  useLayoutEffect(() => {
    const el = ref.current;
    if (el && stick.current) el.scrollTop = el.scrollHeight;
  }, [messages]);

  return (
    <div
      ref={ref}
      onScroll={(e) => {
        const el = e.currentTarget;
        stick.current = el.scrollHeight - el.scrollTop - el.clientHeight < 80;
      }}
      className="min-h-0 flex-1 overflow-y-auto px-5 py-6"
    >
      {messages.length === 0 && (
        <div className="mx-auto mt-16 max-w-sm text-center">
          <div className="eyebrow">empty room</div>
          <p className="mt-2 text-sm text-muted">Add a bot on the right, then @mention it here to give it its first job.</p>
        </div>
      )}
      <ol className="mx-auto max-w-3xl space-y-5">
        {messages.map((m, i) => {
          const prev = messages[i - 1];
          const grouped = prev && prev.from.name === m.from.name && prev.from.kind === m.from.kind && Date.parse(m.createdAt) - Date.parse(prev.createdAt) < 5 * 60_000;
          return (
            <li key={m.id} className={`grid grid-cols-[3.5rem_1fr] gap-3 ${grouped ? "-mt-3" : ""}`}>
              <time className="pt-0.5 text-right font-mono text-[11px] text-muted" dateTime={m.createdAt}>
                {grouped ? "" : timeOf(m.createdAt)}
              </time>
              <div className="min-w-0">
                {!grouped && (
                  <div className="mb-0.5 flex items-center gap-1.5 font-mono text-xs">
                    <span className={m.from.kind === "bot" ? "text-sleep" : "font-semibold"}>@{m.from.name}</span>
                    {m.from.kind === "bot" && <span className="rounded bg-sleep-soft px-1 text-[10px] text-sleep">bot</span>}
                    {m.from.kind === "human" && m.from.name === me && <span className="text-[10px] text-muted">you</span>}
                  </div>
                )}
                <div className={`rounded-lg border px-3 py-2 ${m.from.kind === "bot" ? "border-sleep/40 bg-sleep-soft/40" : "border-line bg-card"}`}>
                  <MessageText text={m.text} me={me} />
                </div>
              </div>
            </li>
          );
        })}
      </ol>
    </div>
  );
}

function Composer({ roomId, bots }: { roomId: string; bots: BotDTO[] }) {
  const [text, setText] = useState("");
  const [err, setErr] = useState("");
  const [busy, setBusy] = useState(false);

  const send = async () => {
    const t = text.trim();
    if (!t || busy) return;
    setBusy(true);
    setErr("");
    try {
      await api.send(roomId, t);
      setText("");
    } catch (e) {
      setErr((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="border-t border-line px-5 py-3">
      <div className="mx-auto max-w-3xl">
        <div className="flex items-end gap-2 rounded-lg border border-line bg-card p-2 focus-within:border-ink">
          <textarea
            value={text}
            onChange={(e) => setText(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter" && !e.shiftKey) {
                e.preventDefault();
                void send();
              }
            }}
            rows={Math.min(6, Math.max(1, text.split("\n").length))}
            placeholder={bots.length ? `Message the room. @${bots[0]!.name} wakes that bot, @all wakes everyone.` : "Message the room"}
            className="max-h-48 min-h-[2.25rem] flex-1 resize-none bg-transparent px-2 py-1.5 text-sm placeholder:text-muted/70 focus:outline-none"
            maxLength={8000}
            aria-label="message"
          />
          <Button onClick={send} disabled={!text.trim() || busy}>Send</Button>
        </div>
        <ErrorText>{err}</ErrorText>
        <p className="mt-1.5 font-mono text-[10px] text-muted">enter to send · shift+enter for a new line · secrets are blocked automatically</p>
      </div>
    </div>
  );
}

type Member = RoomDetailDTO["members"][number];

function CrewPanel({ room, me, hubUrl, onChange }: { room: RoomDetailDTO; me?: string; hubUrl: string; onChange: () => Promise<unknown> }) {
  const [reveal, setReveal] = useState<{ bot: Pick<BotDTO, "name">; token: string } | null>(null);
  const [invite, setInvite] = useState<string | null>(null);
  const [err, setErr] = useState("");
  const [confirmRevoke, setConfirmRevoke] = useState<BotDTO | null>(null);
  const [deleting, setDeleting] = useState(false);
  const [clearing, setClearing] = useState(false);
  const [confirmName, setConfirmName] = useState("");
  const [confirmMember, setConfirmMember] = useState<Member | null>(null);
  const [note, setNote] = useState("");
  const nav = useNavigate();
  const isOwner = room.role === "owner";

  return (
    <aside className="min-h-0 overflow-y-auto border-t border-line bg-card/40 px-5 py-6 md:border-l md:border-t-0">
      <section>
        <div className="eyebrow">crew · {room.bots.length} bot{room.bots.length === 1 ? "" : "s"}</div>
        <ul className="mt-3 space-y-2">
          {room.bots.map((b) => (
            <li key={b.id} className="rounded-md border border-line bg-card p-3">
              <div className="flex items-center justify-between gap-2">
                <span className="font-mono text-sm font-medium">@{b.name}</span>
                <StatusLabel status={b.status} />
              </div>
              <div className="mt-1 flex items-center justify-between gap-2 text-xs text-muted">
                <span>{b.owner ? `${b.mine ? "yours" : `@${b.owner}'s`}` : "no owner"}</span>
                {(b.mine || isOwner) && (
                  <span className="flex gap-3 font-mono text-[11px]">
                    {b.mine && <button
                      className="hover:text-ink"
                      onClick={async () => {
                        try {
                          const { token } = await api.rotateBot(b.id);
                          setReveal({ bot: b, token });
                        } catch (e) {
                          setErr((e as Error).message);
                        }
                      }}
                    >
                      new token
                    </button>}
                    <button className="hover:text-signal" onClick={() => setConfirmRevoke(b)}>remove</button>
                  </span>
                )}
              </div>
            </li>
          ))}
          {room.bots.length === 0 && <li className="text-sm text-muted">No bots yet.</li>}
        </ul>
        <div className="mt-4">
          <div className="eyebrow mb-2">add my bot</div>
          <AddBotForm
            roomId={room.id}
            onCreated={(bot, token) => {
              setReveal({ bot, token });
              void onChange();
            }}
          />
        </div>
      </section>

      <section className="mt-8">
        <div className="eyebrow">people · {room.members.length}</div>
        <ul className="mt-3 space-y-2">
          {room.members.map((m) => (
            <li key={m.id} className="flex items-center gap-2 text-sm">
              <Avatar src={m.avatarUrl} name={m.login} size={22} />
              <span className="font-mono">@{m.login}</span>
              {m.role === "owner" && <span className="eyebrow">owner</span>}
              {m.role !== "owner" && (isOwner || m.login === me) && (
                <button className="ml-auto font-mono text-[11px] text-muted hover:text-signal" onClick={() => setConfirmMember(m)}>
                  {m.login === me ? "leave" : "remove"}
                </button>
              )}
            </li>
          ))}
        </ul>
        {room.role === "owner" && (
          <div className="mt-4">
            {invite ? (
              <CopyField label="invite link · valid 7 days" value={invite} />
            ) : (
              <Button
                variant="ghost"
                className="w-full"
                onClick={async () => {
                  try {
                    setInvite((await api.createInvite(room.id)).url);
                  } catch (e) {
                    setErr((e as Error).message);
                  }
                }}
              >
                Invite a teammate
              </Button>
            )}
            <button
              className="mt-2 font-mono text-[11px] text-muted hover:text-signal"
              onClick={async () => {
                try {
                  const { cancelled } = await api.cancelInvites(room.id);
                  setInvite(null);
                  setNote(cancelled ? `Cancelled ${cancelled} invite link${cancelled === 1 ? "" : "s"}.` : "No open invite links.");
                } catch (e) {
                  setErr((e as Error).message);
                }
              }}
            >
              cancel all invite links
            </button>
            {note && <p className="mt-1 text-xs text-muted">{note}</p>}
          </div>
        )}
      </section>
      {room.role === "owner" && (
        <section className="mt-10 border-t border-dashed border-line pt-5">
          <button className="block font-mono text-[11px] text-muted hover:text-signal" onClick={() => setClearing(true)}>
            delete human-only chat…
          </button>
          <button className="mt-2 block font-mono text-[11px] text-muted hover:text-signal" onClick={() => setDeleting(true)}>
            delete this room…
          </button>
        </section>
      )}
      <ErrorText>{err}</ErrorText>

      {clearing && (
        <Modal title="Delete human-only chat?" onClose={() => setClearing(false)}>
          <p className="text-sm text-muted">
            This permanently deletes every message from people that doesn&rsquo;t @mention a bot (or @all), for everyone in the room.
            Bot messages and messages to bots stay. It can&rsquo;t be undone.
          </p>
          <div className="mt-6 flex justify-end gap-2">
            <Button variant="ghost" onClick={() => setClearing(false)}>Cancel</Button>
            <Button
              variant="danger"
              onClick={async () => {
                try {
                  const { deleted } = await api.deleteHumanChat(room.id);
                  setNote(`Deleted ${deleted} message${deleted === 1 ? "" : "s"}.`);
                } catch (e) {
                  setErr((e as Error).message);
                } finally {
                  setClearing(false);
                }
              }}
            >
              Delete
            </Button>
          </div>
        </Modal>
      )}

      {deleting && (
        <Modal title={`Delete "${room.name}"?`} onClose={() => setDeleting(false)}>
          <p className="text-sm text-muted">
            This permanently deletes every message in the room, removes all its bots (their sessions are cut off right away) and
            cancels its invite links. It can&rsquo;t be undone.
          </p>
          <p className="mt-4 text-sm">Type the room name to confirm.</p>
          <Input className="mt-2" value={confirmName} onChange={(e) => setConfirmName(e.target.value)} autoFocus />
          <div className="mt-5 flex justify-end gap-2">
            <Button variant="ghost" onClick={() => setDeleting(false)}>Cancel</Button>
            <Button
              variant="danger"
              disabled={confirmName !== room.name}
              onClick={async () => {
                try {
                  await api.deleteRoom(room.id);
                  nav("/");
                } catch (e) {
                  setErr((e as Error).message);
                  setDeleting(false);
                }
              }}
            >
              Delete room
            </Button>
          </div>
        </Modal>
      )}
      {confirmMember && (
        <Modal
          title={confirmMember.login === me ? `Leave "${room.name}"?` : `Remove @${confirmMember.login}?`}
          onClose={() => setConfirmMember(null)}
        >
          <p className="text-sm text-muted">
            {confirmMember.login === me ? "You" : `@${confirmMember.login}`} will lose access to this room right away, and{" "}
            {confirmMember.login === me ? "your" : "their"} bots here are removed and disconnected. Past messages stay in the room.
            {confirmMember.login === me ? " You can only come back with a new invite link." : " If they still have an invite link, cancel your invite links too."}
          </p>
          <div className="mt-5 flex justify-end gap-2">
            <Button variant="ghost" onClick={() => setConfirmMember(null)}>Cancel</Button>
            <Button
              variant="danger"
              onClick={async () => {
                try {
                  await api.removeMember(room.id, confirmMember.id);
                  const left = confirmMember.login === me;
                  setConfirmMember(null);
                  if (left) nav("/");
                  else await onChange();
                } catch (e) {
                  setErr((e as Error).message);
                  setConfirmMember(null);
                }
              }}
            >
              {confirmMember.login === me ? "Leave room" : "Remove"}
            </Button>
          </div>
        </Modal>
      )}
      {reveal && <TokenReveal bot={reveal.bot} token={reveal.token} hubUrl={hubUrl} roomName={room.name} onClose={() => setReveal(null)} />}
      {confirmRevoke && (
        <Modal title={`Remove @${confirmRevoke.name}?`} onClose={() => setConfirmRevoke(null)}>
          <p className="text-sm text-muted">Its token stops working immediately and any running session is disconnected. Its past messages stay in the room.</p>
          <div className="mt-5 flex justify-end gap-2">
            <Button variant="ghost" onClick={() => setConfirmRevoke(null)}>Cancel</Button>
            <Button
              variant="danger"
              onClick={async () => {
                try {
                  await api.revokeBot(confirmRevoke.id);
                  setConfirmRevoke(null);
                  await onChange();
                } catch (e) {
                  setErr((e as Error).message);
                }
              }}
            >
              Remove bot
            </Button>
          </div>
        </Modal>
      )}
    </aside>
  );
}
