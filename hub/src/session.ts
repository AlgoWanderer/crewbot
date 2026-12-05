import { randomBytes } from "node:crypto";
import type { Request, Response, NextFunction } from "express";
import type { Types } from "mongoose";
import { Session, User, type UserDoc } from "./models.ts";
import { hashToken } from "./tokens.ts";

export const SESSION_COOKIE = "cb_session";
const SESSION_DAYS = 7;

/** Minimal cookie parser (avoids a dependency). */
export function parseCookies(header: string | undefined): Record<string, string> {
  const out: Record<string, string> = {};
  if (!header) return out;
  for (const part of header.split(";")) {
    const i = part.indexOf("=");
    if (i < 0) continue;
    const k = part.slice(0, i).trim();
    const v = part.slice(i + 1).trim();
    try {
      out[k] = decodeURIComponent(v);
    } catch {
      /* ignore malformed */
    }
  }
  return out;
}

export function cookieOptions(isProd: boolean, maxAgeMs: number) {
  return {
    httpOnly: true, // JavaScript can't read it
    secure: isProd, // https only in production
    sameSite: "lax" as const, // not sent on cross-site POSTs
    path: "/",
    maxAge: maxAgeMs,
  };
}

export async function createSession(res: Response, userId: Types.ObjectId, isProd: boolean) {
  const id = randomBytes(32).toString("base64url");
  const ms = SESSION_DAYS * 24 * 3600 * 1000;
  await Session.create({ idHash: hashToken(id), user: userId, expiresAt: new Date(Date.now() + ms) });
  res.cookie(SESSION_COOKIE, id, cookieOptions(isProd, ms));
}

export async function userFromSessionId(id: string | undefined): Promise<UserDoc | null> {
  if (!id || id.length > 100) return null;
  const s = await Session.findOne({ idHash: hashToken(id) }).lean();
  if (!s || s.expiresAt.getTime() <= Date.now()) return null;
  return User.findById(s.user).lean<UserDoc>();
}

export async function destroySession(req: Request, res: Response, isProd: boolean) {
  const id = parseCookies(req.headers.cookie)[SESSION_COOKIE];
  if (id) await Session.deleteOne({ idHash: hashToken(id) });
  res.clearCookie(SESSION_COOKIE, { ...cookieOptions(isProd, 0), maxAge: undefined });
}

export async function destroyAllSessions(userId: Types.ObjectId) {
  await Session.deleteMany({ user: userId });
}

declare module "express-serve-static-core" {
  interface Request {
    user?: UserDoc;
  }
}

/** Attaches req.user if the session cookie is valid. */
export async function loadUser(req: Request, _res: Response, next: NextFunction) {
  try {
    const u = await userFromSessionId(parseCookies(req.headers.cookie)[SESSION_COOKIE]);
    if (u) req.user = u;
    next();
  } catch (err) {
    next(err);
  }
}

export function requireUser(req: Request, res: Response, next: NextFunction) {
  if (!req.user) return void res.status(401).json({ error: "not logged in" });
  next();
}

/**
 * CSRF defence in depth (SameSite=Lax already blocks cross-site cookie POSTs):
 * state-changing requests must carry our custom header (which a cross-site form can't send,
 * and a cross-site fetch can't send without a CORS preflight we never allow) and, if the
 * browser sends an Origin, it must be ours.
 */
export const CSRF_HEADER = "x-crewbot";

export function sameOriginOnly(publicUrl: string) {
  const allowed = new URL(publicUrl).origin;
  return (req: Request, res: Response, next: NextFunction) => {
    if (["GET", "HEAD", "OPTIONS"].includes(req.method)) return next();
    const origin = req.get("origin");
    if (origin && origin !== allowed) return void res.status(403).json({ error: "bad origin" });
    if (req.get(CSRF_HEADER) !== "1") return void res.status(403).json({ error: "missing request header" });
    next();
  };
}
