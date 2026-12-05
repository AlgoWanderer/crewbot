import { randomBytes } from "node:crypto";
import type { Types } from "mongoose";
import { hashToken } from "./tokens.ts";

/**
 * One-time tickets that let a logged-in browser open a websocket straight to the hub.
 * (The website's session cookie lives on the website's domain, and Vercel can't proxy websockets.)
 * 60 seconds, single use, only the hash is kept, in memory (one hub instance).
 */
const TTL_MS = 60_000;
const tickets = new Map<string, { user: Types.ObjectId; expiresAt: number }>();

export function issueTicket(user: Types.ObjectId): string {
  const now = Date.now();
  for (const [k, v] of tickets) if (v.expiresAt <= now) tickets.delete(k);
  const ticket = randomBytes(32).toString("base64url");
  tickets.set(hashToken(ticket), { user, expiresAt: now + TTL_MS });
  return ticket;
}

export function redeemTicket(ticket: unknown): Types.ObjectId | null {
  if (typeof ticket !== "string" || ticket.length > 100) return null;
  const key = hashToken(ticket);
  const entry = tickets.get(key);
  tickets.delete(key); // single use, even if expired
  if (!entry || entry.expiresAt <= Date.now()) return null;
  return entry.user;
}
