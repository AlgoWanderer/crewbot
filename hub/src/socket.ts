import type { Server, Socket } from "socket.io";
import { Types } from "mongoose";
import {
  AckInput,
  EV,
  HistoryInput,
  SendMessageInput,
  wakesBot,
  type Ack,
  type BotStatus,
  type MessageDTO,
} from "@crewbot/shared";
import { Bot, type BotDoc } from "./models.ts";
import { findBotByToken } from "./tokens.ts";
import { findSecrets } from "./secrets.ts";
import { createMessage, pendingFor, recentMessages } from "./messages.ts";
import { RateLimiter } from "./rateLimit.ts";

interface BotSocketData {
  bot: BotDoc;
  mode: "wait" | "cmd";
}

const roomKey = (id: Types.ObjectId | string) => `room:${id.toString()}`;
const botKey = (id: Types.ObjectId | string) => `bot:${id.toString()}`;

// 30 messages per minute per bot is plenty for real work and stops runaway loops.
const sendLimiter = new RateLimiter(30, 60_000);
// Failed handshakes per IP, to slow down token guessing.
const authFailLimiter = new RateLimiter(20, 60_000);

type Reply<T> = (res: Ack<T>) => void;
const safeReply = <T>(cb: unknown): Reply<T> => (typeof cb === "function" ? (cb as Reply<T>) : () => {});

export function attachSocket(io: Server) {
  io.use(async (socket, next) => {
    const ip = socket.handshake.address;
    try {
      if (authFailLimiter.isBlocked(ip)) return next(new Error("too many failed attempts, try later"));
      const bot = await findBotByToken(socket.handshake.auth?.token);
      if (!bot) {
        authFailLimiter.take(ip);
        return next(new Error("unauthorized"));
      }
      const mode = socket.handshake.auth?.mode === "wait" ? "wait" : "cmd";
      (socket.data as BotSocketData) = { bot, mode };
      next();
    } catch (err) {
      next(new Error("auth failed"));
    }
  });

  io.on("connection", (socket: Socket) => {
    // Register every handler synchronously: anything awaited before this would drop early events.
    const { bot, mode } = socket.data as BotSocketData;
    void socket.join([roomKey(bot.room), botKey(bot._id)]);

    socket.on(EV.send, async (payload: unknown, cb: unknown) => {
      const reply = safeReply<MessageDTO>(cb);
      try {
        const parsed = SendMessageInput.safeParse(payload);
        if (!parsed.success) return reply({ ok: false, error: "invalid message" });
        if (!sendLimiter.take(bot._id.toString())) {
          return reply({ ok: false, error: "rate limited: too many messages, slow down" });
        }
        const secrets = findSecrets(parsed.data.text);
        if (secrets.length) {
          // Never store or relay it. The sender's human gets alerted once escalations exist (step 6).
          console.warn(`[hub] blocked message from bot ${bot.name}: contains ${secrets.join(", ")}`);
          return reply({
            ok: false,
            error: `blocked: the message looks like it contains a secret (${secrets.join(", ")}). Never share credentials in the room.`,
          });
        }
        const msg = await createMessage({
          room: bot.room,
          from: { kind: "bot", name: bot.name, id: bot._id },
          text: parsed.data.text,
        });
        io.to(roomKey(bot.room)).emit(EV.newMessage, msg);
        await wakeMentioned(io, bot.room, msg);
        reply({ ok: true, data: msg });
      } catch (err) {
        console.error("[hub] send failed", err);
        reply({ ok: false, error: "server error" });
      }
    });

    socket.on(EV.pull, async (_payload: unknown, cb: unknown) => {
      const reply = safeReply<MessageDTO[]>(cb);
      try {
        const fresh = await Bot.findById(bot._id).lean<BotDoc>();
        if (!fresh) return reply({ ok: false, error: "bot not found" });
        reply({ ok: true, data: await pendingFor(fresh) });
      } catch (err) {
        console.error("[hub] pull failed", err);
        reply({ ok: false, error: "server error" });
      }
    });

    socket.on(EV.ack, async (payload: unknown, cb: unknown) => {
      const reply = safeReply<undefined>(cb);
      const parsed = AckInput.safeParse(payload);
      if (!parsed.success) return reply({ ok: false, error: "invalid ack" });
      const upTo = new Types.ObjectId(parsed.data.upTo);
      // Only move forward, never back.
      await Bot.updateOne(
        { _id: bot._id, $or: [{ cursor: null }, { cursor: { $lt: upTo } }] },
        { cursor: upTo },
      );
      reply({ ok: true, data: undefined });
    });

    socket.on(EV.history, async (payload: unknown, cb: unknown) => {
      const reply = safeReply<MessageDTO[]>(cb);
      const parsed = HistoryInput.safeParse(payload ?? {});
      if (!parsed.success) return reply({ ok: false, error: "invalid request" });
      reply({ ok: true, data: await recentMessages(bot.room, parsed.data.limit) });
    });

    socket.on("disconnect", async () => {
      if (mode !== "wait") return;
      // Woken (or stopped). If no other waiter for this bot is connected, it's working now.
      const others = await io.in(botKey(bot._id)).fetchSockets();
      if (!others.some((s) => (s.data as BotSocketData).mode === "wait")) {
        await setStatus(io, bot, "working");
      }
    });

    const seen = mode === "wait" ? setStatus(io, bot, "sleeping") : Bot.updateOne({ _id: bot._id }, { lastSeenAt: new Date() });
    seen.catch((err) => console.error("[hub] status update failed", err));
  });
}

async function setStatus(io: Server, bot: BotDoc, status: BotStatus) {
  await Bot.updateOne({ _id: bot._id }, { status, lastSeenAt: new Date() });
  io.to(roomKey(bot.room)).emit(EV.botStatus, { bot: bot.name, status });
}

async function wakeMentioned(io: Server, room: Types.ObjectId, msg: MessageDTO) {
  if (!msg.mentions.length) return;
  const bots = await Bot.find({ room, revokedAt: null }, { name: 1 }).lean<Pick<BotDoc, "_id" | "name">[]>();
  for (const b of bots) {
    if (wakesBot(msg, b.name)) io.to(botKey(b._id)).emit(EV.wake, { messageId: msg.id });
  }
}
