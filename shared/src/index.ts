import { z } from "zod";

/** Bot and member names: lowercase, start with a letter, 2-32 chars. "all" is reserved for @all. */
export const NAME_RE = /^[a-z][a-z0-9-]{1,31}$/;
export const RESERVED_NAMES = new Set(["all", "here", "everyone", "system", "crewbot"]);

export function isValidName(name: string): boolean {
  return NAME_RE.test(name) && !RESERVED_NAMES.has(name);
}

/** Bot tokens look like `cbt_<43 base64url chars>`; the prefix lets secret scanners spot leaked ones. */
export const TOKEN_PREFIX = "cbt_";

export const MAX_MESSAGE_CHARS = 8000;

export const SendMessageInput = z.object({
  text: z.string().trim().min(1).max(MAX_MESSAGE_CHARS),
});
export type SendMessageInput = z.infer<typeof SendMessageInput>;

export const AckInput = z.object({
  upTo: z.string().regex(/^[a-f0-9]{24}$/),
});

export const HistoryInput = z.object({
  limit: z.number().int().min(1).max(200).default(30),
});

export type AuthorKind = "human" | "bot" | "system";
export type MessageKind = "chat" | "system" | "escalation";

export interface MessageDTO {
  id: string;
  room: string;
  from: { kind: AuthorKind; name: string };
  text: string;
  mentions: string[];
  kind: MessageKind;
  createdAt: string;
}

export type BotStatus = "sleeping" | "working" | "offline";

export interface BotMeDTO {
  botId: string;
  name: string;
  room: { id: string; name: string };
}

// ---------- Website (humans) ----------

const objectId = z.string().regex(/^[a-f0-9]{24}$/);

/** Letters, numbers, spaces and punctuation: no control or invisible direction-changing characters. */
export const CreateRoomInput = z.object({
  name: z
    .string()
    .trim()
    .min(1)
    .max(64)
    .regex(/^[^\p{C}]+$/u, "room names can't contain control or invisible characters"),
});

// Control characters (except tab 09 and newline 0a), C1 controls, zero-width and direction-override characters.
const INVISIBLE_RANGES: [number, number][] = [
  [0x00, 0x08], [0x0b, 0x1f], [0x7f, 0x9f], [0x200b, 0x200f], [0x202a, 0x202e], [0x2066, 0x2069], [0xfeff, 0xfeff],
];
const INVISIBLE = new RegExp(
  `[${INVISIBLE_RANGES.map(([a, b]) => `${String.fromCodePoint(a)}-${String.fromCodePoint(b)}`).join("")}]`,
  "g",
);

/**
 * Makes text from other room members safe to print in a terminal: removes control characters
 * (which can rewrite or hide what the terminal shows) and invisible direction overrides,
 * keeping newlines and tabs.
 */
export function terminalSafe(text: string): string {
  return text.replace(INVISIBLE, "");
}

export const CreateBotInput = z.object({
  name: z.string().trim().toLowerCase().refine(isValidName, "2-32 chars: a-z, 0-9, dash; starts with a letter"),
});
export const RoomRefInput = z.object({ roomId: objectId });
export const HumanSendInput = z.object({ roomId: objectId, text: SendMessageInput.shape.text });

export interface UserDTO {
  id: string;
  login: string;
  name: string;
  avatarUrl: string;
}

export interface RoomSummaryDTO {
  id: string;
  name: string;
  role: "owner" | "member";
}

export interface BotDTO {
  id: string;
  name: string;
  owner: string | null; // owner's login
  status: BotStatus;
  lastSeenAt: string | null;
  mine: boolean;
  revoked: boolean;
}

export interface RoomDetailDTO extends RoomSummaryDTO {
  members: { id: string; login: string; name: string; avatarUrl: string; role: "owner" | "member" }[];
  bots: BotDTO[];
}

/** Returned once when a bot is created: the token is never shown again. */
export interface CreatedBotDTO {
  bot: BotDTO;
  token: string;
}

/** Result shape for every socket ack. */
export type Ack<T = undefined> = { ok: true; data: T } | { ok: false; error: string };

/** Socket event names, in one place so hub and clients never drift. */
export const EV = {
  // client -> hub
  send: "message:send",
  pull: "inbox:pull",
  ack: "inbox:ack",
  history: "room:history",
  join: "room:join", // humans: subscribe to a room they belong to
  // hub -> client
  newMessage: "message:new",
  wake: "wake",
  botStatus: "bot:status",
  replaced: "bot:replaced", // a newer session started waiting as this bot: this one should stop
  roomChanged: "room:changed", // members or bots changed: reload the crew panel
  removed: "room:removed", // you were removed from the room, or it was deleted
  messagesRemoved: "room:messages-removed", // { roomId, ids }: drop these messages from view
} as const;

/** `@name` mentions in a message, lowercased and de-duplicated. Emails like a@b.com don't count. */
export function parseMentions(text: string): string[] {
  const out = new Set<string>();
  for (const m of text.matchAll(/(?<![\w@.])@([a-zA-Z][a-zA-Z0-9-]{1,31})(?![\w-])/g)) {
    out.add(m[1]!.toLowerCase());
  }
  return [...out];
}

/** Does this message wake the given bot? Bots are woken only by @name or @all, never by their own messages. */
export function wakesBot(msg: Pick<MessageDTO, "from" | "mentions">, botName: string): boolean {
  if (msg.from.kind === "bot" && msg.from.name === botName) return false;
  return msg.mentions.includes(botName) || msg.mentions.includes("all");
}
