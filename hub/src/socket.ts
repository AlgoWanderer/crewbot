import type { Server, Socket } from "socket.io";
import { Types } from "mongoose";
import {
  AckInput,
  EV,
  HistoryInput,
  RoomRefInput,
  SendMessageInput,
  type Ack,
  type MessageDTO,
} from "@crewbot/shared";
import { Bot, Room, User, type BotDoc, type UserDoc } from "./models.ts";
import { findBotByToken } from "./tokens.ts";
import { pendingFor, recentMessages } from "./messages.ts";
import { clientIp, RateLimiter } from "./rateLimit.ts";
import { botKey, postMessage, roomKey, setBotStatus, userKey } from "./publish.ts";
import { redeemTicket } from "./tickets.ts";

type SocketData =
  | { kind: "bot"; bot: BotDoc; mode: "wait" | "cmd" }
  | { kind: "human"; user: UserDoc };

// Failed handshakes per IP, to slow down token guessing.
const authFailLimiter = new RateLimiter(20, 60_000);

type Reply<T> = (res: Ack<T>) => void;
const safeReply = <T>(cb: unknown): Reply<T> => (typeof cb === "function" ? (cb as Reply<T>) : () => {});

export function attachSocket(io: Server) {
  io.use(async (socket, next) => {
    const ip = clientIp(socket.handshake.headers, socket.handshake.address);
    try {
      if (authFailLimiter.isBlocked(ip)) return next(new Error("too many failed attempts, try later"));
      const token = socket.handshake.auth?.token;
      if (token !== undefined) {
        const bot = await findBotByToken(token);
        if (!bot) {
          authFailLimiter.take(ip);
          return next(new Error("unauthorized"));
        }
        socket.data = { kind: "bot", bot, mode: socket.handshake.auth?.mode === "wait" ? "wait" : "cmd" } satisfies SocketData;
        return next();
      }
      const userId = redeemTicket(socket.handshake.auth?.ticket);
      const user = userId ? await User.findById(userId).lean<UserDoc>() : null;
      if (!user) {
        authFailLimiter.take(ip);
        return next(new Error("unauthorized"));
      }
      socket.data = { kind: "human", user } satisfies SocketData;
      next();
    } catch {
      next(new Error("auth failed"));
    }
  });

  io.on("connection", (socket: Socket) => {
    // Register every handler synchronously: anything awaited before this would drop early events.
    const data = socket.data as SocketData;
    if (data.kind === "bot") botConnection(io, socket, data.bot, data.mode);
    else humanConnection(socket, data.user);
  });
}

/**
 * Wraps an async event handler so a database error answers "server error" instead of
 * becoming an unhandled rejection (which would crash the whole hub).
 */
function handle<T>(name: string, fn: (payload: unknown, reply: Reply<T>) => Promise<void>) {
  return (payload: unknown, cb: unknown) => {
    const reply = safeReply<T>(cb);
    fn(payload, reply).catch((err) => {
      console.error(`[hub] ${name} failed`, err);
      reply({ ok: false, error: "server error" });
    });
  };
}

function humanConnection(socket: Socket, user: UserDoc) {
  // A per-user channel, so removing someone or "log out everywhere" reaches their open tabs.
  void socket.join(userKey(user._id));
  // Humans subscribe to one room at a time; membership is checked on every join.
  socket.on(
    EV.join,
    handle<undefined>("join", async (payload, reply) => {
      const parsed = RoomRefInput.safeParse(payload);
      if (!parsed.success) return reply({ ok: false, error: "invalid room" });
      const isMember = await Room.exists({ _id: parsed.data.roomId, "members.user": user._id });
      if (!isMember) return reply({ ok: false, error: "not a member of this room" });
      for (const r of socket.rooms) if (r.startsWith("room:")) await socket.leave(r);
      await socket.join(roomKey(parsed.data.roomId));
      reply({ ok: true, data: undefined });
    }),
  );
}

function botConnection(io: Server, socket: Socket, bot: BotDoc, mode: "wait" | "cmd") {
  // One Claude Code session runs one `crewbot wait` at a time, so another waiter for this bot means a
  // second session is running as it (e.g. two terminals). The newest wins; the older one is told to stop,
  // otherwise both answer every message and contradict each other.
  if (mode === "wait") {
    void (async () => {
      for (const s of await io.in(botKey(bot._id)).fetchSockets()) {
        if (s.id !== socket.id && (s.data as SocketData).kind === "bot" && (s.data as { mode: string }).mode === "wait") {
          s.emit(EV.replaced);
          s.disconnect(true);
        }
      }
    })().catch((err) => console.error("[hub] replace failed", err));
  }
  void socket.join([roomKey(bot.room), botKey(bot._id)]);

  socket.on(
    EV.send,
    handle<MessageDTO>("send", async (payload, reply) => {
      const parsed = SendMessageInput.safeParse(payload);
      if (!parsed.success) return reply({ ok: false, error: "invalid message" });
      const res = await postMessage(io, {
        room: bot.room,
        from: { kind: "bot", name: bot.name, id: bot._id },
        owner: bot.owner ?? null,
        text: parsed.data.text,
      });
      reply(res.ok ? { ok: true, data: res.message } : { ok: false, error: res.error });
    }),
  );

  socket.on(
    EV.pull,
    handle<MessageDTO[]>("pull", async (_payload, reply) => {
      const fresh = await Bot.findById(bot._id).lean<BotDoc>();
      if (!fresh || fresh.revokedAt) return reply({ ok: false, error: "bot revoked" });
      reply({ ok: true, data: await pendingFor(fresh) });
    }),
  );

  socket.on(
    EV.ack,
    handle<undefined>("ack", async (payload, reply) => {
      const parsed = AckInput.safeParse(payload);
      if (!parsed.success) return reply({ ok: false, error: "invalid ack" });
      const upTo = new Types.ObjectId(parsed.data.upTo);
      // Only move forward, never back.
      await Bot.updateOne({ _id: bot._id, $or: [{ cursor: null }, { cursor: { $lt: upTo } }] }, { cursor: upTo });
      reply({ ok: true, data: undefined });
    }),
  );

  socket.on(
    EV.history,
    handle<MessageDTO[]>("history", async (payload, reply) => {
      const parsed = HistoryInput.safeParse(payload ?? {});
      if (!parsed.success) return reply({ ok: false, error: "invalid request" });
      reply({ ok: true, data: await recentMessages(bot.room, parsed.data.limit) });
    }),
  );

  socket.on("disconnect", () => {
    if (mode !== "wait") return;
    // Woken (or stopped). If no other waiter for this bot is connected, it's working now.
    void (async () => {
      const others = await io.in(botKey(bot._id)).fetchSockets();
      if (!others.some((s) => (s.data as SocketData).kind === "bot" && (s.data as { mode: string }).mode === "wait")) {
        await setBotStatus(io, bot, "working");
      }
    })().catch((err) => console.error("[hub] status update failed", err));
  });

  const seen = mode === "wait" ? setBotStatus(io, bot, "sleeping") : Bot.updateOne({ _id: bot._id }, { lastSeenAt: new Date() });
  seen.catch((err) => console.error("[hub] status update failed", err));
}

/** Kick a revoked bot's live connections immediately. */
export async function disconnectBot(io: Server, botId: Types.ObjectId) {
  io.in(botKey(botId)).disconnectSockets(true);
}

/** Close every open tab of a user (log out everywhere, account deleted). */
export function disconnectUser(io: Server, userId: Types.ObjectId) {
  io.in(userKey(userId)).disconnectSockets(true);
}

/** Stop a user's open tabs from receiving a room's messages, and tell them why. */
export function removeUserFromRoom(io: Server, userId: Types.ObjectId, room: Types.ObjectId) {
  io.in(userKey(userId)).socketsLeave(roomKey(room));
  io.to(userKey(userId)).emit(EV.removed, { roomId: room.toString() });
}
