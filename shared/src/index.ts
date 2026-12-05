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

/** Result shape for every socket ack. */
export type Ack<T = undefined> = { ok: true; data: T } | { ok: false; error: string };

/** Socket event names, in one place so hub and clients never drift. */
export const EV = {
  // client -> hub
  send: "message:send",
  pull: "inbox:pull",
  ack: "inbox:ack",
  history: "room:history",
  // hub -> client
  newMessage: "message:new",
  wake: "wake",
  botStatus: "bot:status",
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
