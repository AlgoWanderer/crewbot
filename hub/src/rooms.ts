import { randomBytes } from "node:crypto";
import { Router, type Request, type Response, type NextFunction } from "express";
import { Types } from "mongoose";
import type { Server } from "socket.io";
import {
  CreateBotInput,
  CreateRoomInput,
  EV,
  SendMessageInput,
  type BotDTO,
  type CreatedBotDTO,
  type RoomDetailDTO,
  type RoomSummaryDTO,
  type UserDTO,
} from "@crewbot/shared";
import type { Config } from "./config.ts";
import { Bot, Invite, Message, Room, Session, User, type BotDoc, type RoomDoc, type UserDoc } from "./models.ts";
import { hashToken, newBotToken } from "./tokens.ts";
import { recentMessages } from "./messages.ts";
import { postMessage, roomChanged, roomKey } from "./publish.ts";
import { disconnectBot, disconnectUser, removeUserFromRoom } from "./socket.ts";
import { requireUser, destroySession } from "./session.ts";
import { RateLimiter } from "./rateLimit.ts";
import { issueTicket } from "./tickets.ts";

const MAX_BOTS_PER_USER_PER_ROOM = 5;
const MAX_ROOMS_PER_USER = 20;
const MAX_MEMBERS_PER_ROOM = 20;
const INVITE_DAYS = 7;
const inviteLimiter = new RateLimiter(30, 10 * 60_000);

const isId = (s: unknown): s is string => typeof s === "string" && /^[a-f0-9]{24}$/.test(s);

const userDTO = (u: UserDoc): UserDTO => ({ id: u._id.toString(), login: u.login, name: u.name ?? "", avatarUrl: u.avatarUrl ?? "" });

function botDTO(b: BotDoc, ownerLogin: string | null, me: Types.ObjectId): BotDTO {
  return {
    id: b._id.toString(),
    name: b.name,
    owner: ownerLogin,
    status: b.revokedAt ? "offline" : (b.status as BotDTO["status"]),
    lastSeenAt: b.lastSeenAt ? b.lastSeenAt.toISOString() : null,
    mine: !!b.owner && b.owner.equals(me),
    revoked: !!b.revokedAt,
  };
}

declare module "express-serve-static-core" {
  interface Request {
    room?: RoomDoc;
    role?: "owner" | "member";
  }
}

/** Loads :roomId and checks the user is a member. Non-members get 404, so room ids can't be probed. */
async function loadRoom(req: Request, res: Response, next: NextFunction) {
  const id = req.params.roomId;
  if (!isId(id)) return void res.status(404).json({ error: "room not found" });
  const room = await Room.findById(id).lean<RoomDoc>();
  const member = room?.members.find((m) => m.user.equals(req.user!._id));
  if (!room || !member) return void res.status(404).json({ error: "room not found" });
  req.room = room;
  req.role = member.role as "owner" | "member";
  next();
}

export function roomsRouter(cfg: Config, io: Server) {
  const r = Router();
  r.use(requireUser);

  r.get("/me", (req, res) => void res.json(userDTO(req.user!)));

  /** One-time ticket for opening the live websocket (see tickets.ts). */
  r.post("/socket-ticket", (req, res) => void res.json({ ticket: issueTicket(req.user!._id) }));

  /** Delete my account: sessions, memberships, my bots (revoked), and rooms I solely own. */
  r.delete("/me", async (req, res) => {
    const me = req.user!._id;
    const myBots = await Bot.find({ owner: me, revokedAt: null }, { _id: 1 }).lean();
    await Bot.updateMany({ owner: me }, { revokedAt: new Date(), owner: null });
    for (const b of myBots) await disconnectBot(io, b._id);
    const owned = await Room.find({ members: { $elemMatch: { user: me, role: "owner" } } }).lean<RoomDoc[]>();
    for (const room of owned) {
      const others = room.members.filter((m) => !m.user.equals(me));
      if (others.length === 0) {
        await Promise.all([Message.deleteMany({ room: room._id }), Bot.deleteMany({ room: room._id }), Invite.deleteMany({ room: room._id })]);
        await Room.deleteOne({ _id: room._id });
      }
      else if (!others.some((m) => m.role === "owner")) {
        // Hand ownership to the longest-standing member.
        await Room.updateOne({ _id: room._id, "members.user": others[0]!.user }, { $set: { "members.$.role": "owner" } });
      }
    }
    const memberOf = await Room.find({ "members.user": me }, { _id: 1 }).lean();
    await Room.updateMany({ "members.user": me }, { $pull: { members: { user: me } } });
    for (const room of memberOf) roomChanged(io, room._id);
    await Invite.deleteMany({ createdBy: me });
    await Session.deleteMany({ user: me });
    await User.deleteOne({ _id: me });
    await destroySession(req, res, cfg.isProd);
    disconnectUser(io, me);
    res.json({ ok: true });
  });

  r.get("/rooms", async (req, res) => {
    const me = req.user!._id;
    const rooms = await Room.find({ "members.user": me }).sort({ updatedAt: -1 }).lean<RoomDoc[]>();
    const out: RoomSummaryDTO[] = rooms.map((room) => ({
      id: room._id.toString(),
      name: room.name,
      role: room.members.find((m) => m.user.equals(me))!.role as "owner" | "member",
    }));
    res.json(out);
  });

  r.post("/rooms", async (req, res) => {
    const parsed = CreateRoomInput.safeParse(req.body);
    if (!parsed.success) return void res.status(400).json({ error: "room name must be 1-64 characters" });
    const count = await Room.countDocuments({ members: { $elemMatch: { user: req.user!._id, role: "owner" } } });
    if (count >= MAX_ROOMS_PER_USER) return void res.status(400).json({ error: "room limit reached" });
    const room = await Room.create({ name: parsed.data.name, members: [{ user: req.user!._id, role: "owner" }] });
    res.status(201).json({ id: room._id.toString(), name: room.name, role: "owner" } satisfies RoomSummaryDTO);
  });

  r.get("/rooms/:roomId", loadRoom, async (req, res) => {
    const room = req.room!;
    const users = await User.find({ _id: { $in: room.members.map((m) => m.user) } }).lean<UserDoc[]>();
    const byId = new Map(users.map((u) => [u._id.toString(), u]));
    const bots = await Bot.find({ room: room._id }).sort({ createdAt: 1 }).lean<BotDoc[]>();
    const detail: RoomDetailDTO = {
      id: room._id.toString(),
      name: room.name,
      role: req.role!,
      members: room.members.flatMap((m) => {
        const u = byId.get(m.user.toString());
        return u ? [{ id: u._id.toString(), login: u.login, name: u.name ?? "", avatarUrl: u.avatarUrl ?? "", role: m.role as "owner" | "member" }] : [];
      }),
      bots: bots
        .filter((b) => !b.revokedAt)
        .map((b) => botDTO(b, b.owner ? (byId.get(b.owner.toString())?.login ?? null) : null, req.user!._id)),
    };
    res.json(detail);
  });

  /** Room owner deletes the room and everything in it: messages, bots (revoked + disconnected), invites. */
  r.delete("/rooms/:roomId", loadRoom, async (req, res) => {
    if (req.role !== "owner") return void res.status(403).json({ error: "only the room owner can delete the room" });
    const room = req.room!;
    const bots = await Bot.find({ room: room._id }, { _id: 1 }).lean();
    for (const b of bots) await disconnectBot(io, b._id);
    await Promise.all([
      Message.deleteMany({ room: room._id }),
      Bot.deleteMany({ room: room._id }),
      Invite.deleteMany({ room: room._id }),
    ]);
    await Room.deleteOne({ _id: room._id });
    for (const m of room.members) removeUserFromRoom(io, m.user, room._id);
    io.in(roomKey(room._id)).socketsLeave(roomKey(room._id));
    res.json({ ok: true });
  });

  /**
   * Remove someone from the room: the owner removes a member, or anyone leaves (their own id).
   * Their bots in the room are revoked and cut off, and their open tabs stop receiving messages.
   */
  r.delete("/rooms/:roomId/members/:userId", loadRoom, async (req, res) => {
    const room = req.room!;
    const target = req.params.userId;
    if (!isId(target)) return void res.status(404).json({ error: "member not found" });
    const self = req.user!._id.equals(target);
    if (!self && req.role !== "owner") return void res.status(403).json({ error: "only the room owner can remove people" });
    const member = room.members.find((m) => m.user.equals(target));
    if (!member) return void res.status(404).json({ error: "member not found" });
    if (member.role === "owner") {
      return void res.status(400).json({ error: self ? "owners can't leave; delete the room instead" : "can't remove the owner" });
    }
    const userId = member.user;
    const bots = await Bot.find({ room: room._id, owner: userId, revokedAt: null }, { _id: 1 }).lean();
    await Bot.updateMany({ room: room._id, owner: userId, revokedAt: null }, { revokedAt: new Date(), status: "offline" });
    for (const b of bots) await disconnectBot(io, b._id);
    await Room.updateOne({ _id: room._id }, { $pull: { members: { user: userId } } });
    removeUserFromRoom(io, userId, room._id);
    roomChanged(io, room._id);
    res.json({ ok: true });
  });

  /** Owner cancels every invite link for the room (for when one was shared too widely). */
  r.delete("/rooms/:roomId/invites", loadRoom, async (req, res) => {
    if (req.role !== "owner") return void res.status(403).json({ error: "only the room owner can cancel invites" });
    const { deletedCount } = await Invite.deleteMany({ room: req.room!._id });
    res.json({ ok: true, cancelled: deletedCount });
  });

  r.get("/rooms/:roomId/messages", loadRoom, async (req, res) => {
    const limit = Math.min(Math.max(Number(req.query.limit) || 50, 1), 200);
    res.json(await recentMessages(req.room!._id, limit));
  });

  /** Humans post through the same pipeline as bots (rate limit, secret scan, wake). */
  r.post("/rooms/:roomId/messages", loadRoom, async (req, res) => {
    const parsed = SendMessageInput.safeParse(req.body);
    if (!parsed.success) return void res.status(400).json({ error: "invalid message" });
    const result = await postMessage(io, {
      room: req.room!._id,
      from: { kind: "human", name: req.user!.login, id: req.user!._id },
      owner: req.user!._id,
      text: parsed.data.text,
    });
    if (!result.ok) return void res.status(result.status).json({ error: result.error });
    res.status(201).json(result.message);
  });

  /** Create a bot for myself in this room. The token is returned once and never again. */
  r.post("/rooms/:roomId/bots", loadRoom, async (req, res) => {
    const parsed = CreateBotInput.safeParse(req.body);
    if (!parsed.success) return void res.status(400).json({ error: parsed.error.issues[0]?.message ?? "invalid name" });
    const me = req.user!._id;
    const room = req.room!;
    const mine = await Bot.countDocuments({ room: room._id, owner: me, revokedAt: null });
    if (mine >= MAX_BOTS_PER_USER_PER_ROOM) return void res.status(400).json({ error: "bot limit reached for this room" });
    const name = parsed.data.name;
    const people = await User.exists({ _id: { $in: room.members.map((m) => m.user) }, login: name });
    if (people) return void res.status(409).json({ error: "a person in this room already has that name" });
    // A removed bot's name is free again (its old messages keep the name).
    await Bot.deleteOne({ room: room._id, name, revokedAt: { $ne: null } });
    const t = newBotToken();
    let bot;
    try {
      bot = await Bot.create({ room: room._id, owner: me, name, tokenHash: t.tokenHash, tokenExpiresAt: t.expiresAt });
    } catch (err) {
      if ((err as { code?: number }).code === 11000) return void res.status(409).json({ error: "that name is taken in this room" });
      throw err;
    }
    roomChanged(io, room._id);
    const out: CreatedBotDTO = { bot: botDTO(bot.toObject() as BotDoc, req.user!.login, me), token: t.token };
    res.status(201).json(out);
  });

  /** Only the bot's owner (or the room owner) may revoke or rotate it. */
  async function loadBotForChange(req: Request, res: Response): Promise<BotDoc | null> {
    const id = req.params.botId;
    if (!isId(id)) return void res.status(404).json({ error: "bot not found" }), null;
    const bot = await Bot.findById(id).lean<BotDoc>();
    if (!bot || bot.revokedAt) return void res.status(404).json({ error: "bot not found" }), null;
    const room = await Room.findById(bot.room).lean<RoomDoc>();
    const member = room?.members.find((m) => m.user.equals(req.user!._id));
    const allowed = (bot.owner && bot.owner.equals(req.user!._id)) || member?.role === "owner";
    if (!member || !allowed) return void res.status(404).json({ error: "bot not found" }), null;
    return bot;
  }

  r.post("/bots/:botId/revoke", async (req, res) => {
    const bot = await loadBotForChange(req, res);
    if (!bot) return;
    await Bot.updateOne({ _id: bot._id }, { revokedAt: new Date(), status: "offline" });
    await disconnectBot(io, bot._id);
    roomChanged(io, bot.room);
    res.json({ ok: true });
  });

  r.post("/bots/:botId/rotate", async (req, res) => {
    const bot = await loadBotForChange(req, res);
    if (!bot) return;
    if (!bot.owner?.equals(req.user!._id)) return void res.status(403).json({ error: "only the bot's owner can get a new token" });
    const t = newBotToken();
    await Bot.updateOne({ _id: bot._id }, { tokenHash: t.tokenHash, tokenExpiresAt: t.expiresAt });
    await disconnectBot(io, bot._id); // the old token stops working right now
    res.json({ token: t.token });
  });

  /**
   * Owner only: permanently deletes human-only chat, i.e. messages from people that don't @mention a
   * bot of this room (or @all). Bot messages and instructions to bots stay, so the bots' work history
   * is untouched.
   */
  r.delete("/rooms/:roomId/messages/human", loadRoom, async (req, res) => {
    if (req.role !== "owner") return void res.status(403).json({ error: "only the room owner can delete chat" });
    const room = req.room!._id;
    const botNames = (await Bot.find({ room }, { name: 1 }).lean()).map((b) => b.name);
    const filter = { room, "from.kind": "human", mentions: { $nin: [...botNames, "all"] } };
    const ids = (await Message.find(filter, { _id: 1 }).lean()).map((m) => m._id);
    if (ids.length) await Message.deleteMany({ _id: { $in: ids } });
    io.to(roomKey(room)).emit(EV.messagesRemoved, { roomId: room.toString(), ids: ids.map(String) });
    res.json({ ok: true, deleted: ids.length });
  });

  /** Room owners create invite links. Only the code's hash is stored. */
  r.post("/rooms/:roomId/invites", loadRoom, async (req, res) => {
    if (req.role !== "owner") return void res.status(403).json({ error: "only the room owner can invite" });
    const code = randomBytes(18).toString("base64url");
    const expiresAt = new Date(Date.now() + INVITE_DAYS * 24 * 3600 * 1000);
    await Invite.create({ room: req.room!._id, codeHash: hashToken(code), createdBy: req.user!._id, expiresAt });
    res.status(201).json({ url: new URL(`/join/${code}`, cfg.PUBLIC_URL).toString(), expiresAt: expiresAt.toISOString() });
  });

  async function findInvite(req: Request, res: Response) {
    if (!inviteLimiter.take(req.user!._id.toString())) return void res.status(429).json({ error: "slow down" }), null;
    const code = req.params.code;
    if (typeof code !== "string" || !/^[A-Za-z0-9_-]{24}$/.test(code)) return void res.status(404).json({ error: "invite not found" }), null;
    const inv = await Invite.findOne({ codeHash: hashToken(code) }).lean();
    if (!inv || inv.expiresAt.getTime() <= Date.now()) return void res.status(404).json({ error: "invite expired or not found" }), null;
    const room = await Room.findById(inv.room).lean<RoomDoc>();
    if (!room) return void res.status(404).json({ error: "invite not found" }), null;
    return room;
  }

  r.get("/invites/:code", async (req, res) => {
    const room = await findInvite(req, res);
    if (!room) return;
    const already = room.members.some((m) => m.user.equals(req.user!._id));
    res.json({ room: { id: room._id.toString(), name: room.name }, members: room.members.length, already });
  });

  r.post("/invites/:code/accept", async (req, res) => {
    const room = await findInvite(req, res);
    if (!room) return;
    const already = room.members.some((m) => m.user.equals(req.user!._id));
    if (!already && room.members.length >= MAX_MEMBERS_PER_ROOM) return void res.status(400).json({ error: "this room is full" });
    const { modifiedCount } = await Room.updateOne(
      { _id: room._id, "members.user": { $ne: req.user!._id } },
      { $push: { members: { user: req.user!._id, role: "member" } } },
    );
    if (modifiedCount) roomChanged(io, room._id);
    res.json({ id: room._id.toString(), name: room.name });
  });

  return r;
}
