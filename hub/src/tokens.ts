import { createHash, randomBytes } from "node:crypto";
import { TOKEN_PREFIX } from "@crewbot/shared";
import { Bot, type BotDoc } from "./models.ts";

export const TOKEN_TTL_DAYS = 30;

export function hashToken(token: string): string {
  return createHash("sha256").update(token, "utf8").digest("hex");
}

/** A fresh bot token: 32 random bytes. Only the hash is stored; show the token to the human once. */
export function newBotToken(): { token: string; tokenHash: string; expiresAt: Date } {
  const token = TOKEN_PREFIX + randomBytes(32).toString("base64url");
  return {
    token,
    tokenHash: hashToken(token),
    expiresAt: new Date(Date.now() + TOKEN_TTL_DAYS * 24 * 3600 * 1000),
  };
}

const TOKEN_SHAPE = new RegExp(`^${TOKEN_PREFIX}[A-Za-z0-9_-]{43}$`);

/** The bot for a token, or null if the token is malformed, unknown, revoked or expired. */
export async function findBotByToken(token: unknown): Promise<BotDoc | null> {
  if (typeof token !== "string" || !TOKEN_SHAPE.test(token)) return null;
  const bot = await Bot.findOne({ tokenHash: hashToken(token) }).lean<BotDoc>();
  if (!bot || bot.revokedAt || bot.tokenExpiresAt.getTime() <= Date.now()) return null;
  return bot;
}
