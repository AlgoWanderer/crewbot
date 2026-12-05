import { Types } from "mongoose";
import { parseMentions, type AuthorKind, type MessageDTO, type MessageKind } from "@crewbot/shared";
import { Message, type MessageDoc } from "./models.ts";

export function toDTO(m: MessageDoc): MessageDTO {
  return {
    id: m._id.toString(),
    room: m.room.toString(),
    from: { kind: (m.from?.kind ?? "system") as AuthorKind, name: m.from?.name ?? "?" },
    text: m.text,
    mentions: m.mentions,
    kind: m.kind as MessageKind,
    createdAt: m.createdAt.toISOString(),
  };
}

export async function createMessage(input: {
  room: Types.ObjectId;
  from: { kind: AuthorKind; name: string; id?: Types.ObjectId | null };
  text: string;
  kind?: MessageKind;
}): Promise<MessageDTO> {
  const doc = await Message.create({
    room: input.room,
    from: { kind: input.from.kind, name: input.from.name, id: input.from.id ?? null },
    text: input.text,
    mentions: parseMentions(input.text),
    kind: input.kind ?? "chat",
  });
  return toDTO(doc.toObject() as MessageDoc);
}

/** Messages after the bot's cursor that should wake it: @name or @all, not written by itself. */
export async function pendingFor(bot: {
  room: Types.ObjectId;
  name: string;
  cursor?: Types.ObjectId | null;
}): Promise<MessageDTO[]> {
  const docs = await Message.find({
    room: bot.room,
    ...(bot.cursor ? { _id: { $gt: bot.cursor } } : {}),
    mentions: { $in: [bot.name, "all"] },
    $nor: [{ "from.kind": "bot", "from.name": bot.name }],
  })
    .sort({ _id: 1 })
    .limit(50)
    .lean<MessageDoc[]>();
  return docs.map(toDTO);
}

/** Rooms keep their newest messages only. */
export const MAX_MESSAGES_PER_ROOM = 5000;

/** Deletes a room's messages older than its newest MAX_MESSAGES_PER_ROOM. */
export async function pruneRoom(room: Types.ObjectId, keep = MAX_MESSAGES_PER_ROOM): Promise<number> {
  const cutoff = await Message.find({ room }, { _id: 1 }).sort({ _id: -1 }).skip(keep - 1).limit(1).lean();
  if (!cutoff[0]) return 0;
  const { deletedCount } = await Message.deleteMany({ room, _id: { $lt: cutoff[0]._id } });
  return deletedCount;
}

export async function recentMessages(room: Types.ObjectId, limit: number): Promise<MessageDTO[]> {
  const docs = await Message.find({ room }).sort({ _id: -1 }).limit(limit).lean<MessageDoc[]>();
  return docs.reverse().map(toDTO);
}
