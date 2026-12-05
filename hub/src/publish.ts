import type { Server } from "socket.io";
import type { Types } from "mongoose";
import { EV, wakesBot, type AuthorKind, type BotStatus, type MessageDTO } from "@crewbot/shared";
import { Bot, type BotDoc } from "./models.ts";
import { createMessage, pruneRoom } from "./messages.ts";
import { findSecrets } from "./secrets.ts";
import { RateLimiter } from "./rateLimit.ts";

export const roomKey = (id: Types.ObjectId | string) => `room:${id.toString()}`;
export const botKey = (id: Types.ObjectId | string) => `bot:${id.toString()}`;
export const userKey = (id: Types.ObjectId | string) => `user:${id.toString()}`;

/** Tell everyone watching a room that its members or bots changed. */
export const roomChanged = (io: Server, room: Types.ObjectId) => void io.to(roomKey(room)).emit(EV.roomChanged);

// 30 messages per minute per sender is plenty for real work and stops runaway loops.
const sendLimiter = new RateLimiter(30, 60_000);
// A person and all of their bots share one budget, so adding bots doesn't multiply it.
// It keeps one account from filling the (free, 512 MB) database.
const ownerMinute = new RateLimiter(60, 60_000);
const ownerDay = new RateLimiter(2000, 24 * 3600_000);

export type PostResult = { ok: true; message: MessageDTO } | { ok: false; error: string; status: number };

/**
 * The single path every message takes, from bots and humans alike:
 * rate limit -> secret scan -> store -> broadcast -> wake mentioned bots.
 */
export async function postMessage(
  io: Server,
  input: {
    room: Types.ObjectId;
    from: { kind: AuthorKind; name: string; id: Types.ObjectId };
    /** The person responsible: the human, or the bot's owner. */
    owner: Types.ObjectId | null;
    text: string;
  },
): Promise<PostResult> {
  const owner = (input.owner ?? input.from.id).toString();
  if (!sendLimiter.take(input.from.id.toString()) || !ownerMinute.take(owner)) {
    return { ok: false, status: 429, error: "rate limited: too many messages, slow down" };
  }
  if (!ownerDay.take(owner)) {
    return { ok: false, status: 429, error: "daily message limit reached for you and your bots; try again tomorrow" };
  }
  const secrets = findSecrets(input.text);
  if (secrets.length) {
    // Never stored or relayed. (Alerting the sender's human arrives with escalations, step 6.)
    console.warn(`[hub] blocked message from ${input.from.kind} ${input.from.name}: contains ${secrets.join(", ")}`);
    return {
      ok: false,
      status: 422,
      error: `blocked: the message looks like it contains a secret (${secrets.join(", ")}). Never share credentials in the room.`,
    };
  }
  const message = await createMessage(input);
  // Now and then, trim the room to its newest messages so history can't grow without bound.
  if (Math.random() < 0.02) void pruneRoom(input.room).catch((err) => console.error("[hub] prune failed", err));
  io.to(roomKey(input.room)).emit(EV.newMessage, message);
  if (message.mentions.length) {
    const bots = await Bot.find({ room: input.room, revokedAt: null }, { name: 1 }).lean<Pick<BotDoc, "_id" | "name">[]>();
    for (const b of bots) {
      if (wakesBot(message, b.name)) io.to(botKey(b._id)).emit(EV.wake, { messageId: message.id });
    }
  }
  return { ok: true, message };
}

export async function setBotStatus(io: Server, bot: Pick<BotDoc, "_id" | "room" | "name">, status: BotStatus) {
  await Bot.updateOne({ _id: bot._id }, { status, lastSeenAt: new Date() });
  io.to(roomKey(bot.room)).emit(EV.botStatus, { bot: bot.name, status });
}
