import { createHash, randomBytes, timingSafeEqual } from "node:crypto";
import { Router, type Request, type Response } from "express";
import { isValidName } from "@crewbot/shared";
import type { Server } from "socket.io";
import type { Config } from "./config.ts";
import { User } from "./models.ts";
import { cookieOptions, createSession, destroyAllSessions, destroySession, parseCookies, requireUser } from "./session.ts";
import { disconnectUser } from "./socket.ts";

const OAUTH_COOKIE = "cb_oauth";

/** Only same-site relative paths, so `next` can't be used to redirect people elsewhere. */
function safeNext(next: unknown): string {
  return typeof next === "string" && /^\/(?![/\\])[\w\-/.?=&%]*$/.test(next) ? next : "/";
}

function sameString(a: string, b: string): boolean {
  const x = Buffer.from(a);
  const y = Buffer.from(b);
  return x.length === y.length && timingSafeEqual(x, y);
}

export function authRouter(cfg: Config, io: Server) {
  const r = Router();
  const callbackUrl = new URL("/api/auth/github/callback", cfg.PUBLIC_URL).toString();
  const fail = (res: Response, code: string) => res.redirect(new URL(`/login?error=${code}`, cfg.PUBLIC_URL).toString());

  r.get("/auth/config", (_req, res) => {
    res.json({ github: cfg.githubEnabled, devLogin: cfg.devLogin, hubUrl: cfg.HUB_PUBLIC_URL });
  });

  /**
   * Step 1: send the browser to GitHub. No `scope` is requested, so GitHub only lets us
   * read the public profile. We can never touch anyone's repos.
   */
  r.get("/auth/github/start", (req: Request, res: Response) => {
    if (!cfg.githubEnabled) return void fail(res, "github_not_configured");
    const state = randomBytes(32).toString("base64url");
    const verifier = randomBytes(32).toString("base64url");
    const challenge = createHash("sha256").update(verifier).digest("base64url");
    const next = safeNext(req.query.next);
    res.cookie(OAUTH_COOKIE, JSON.stringify({ state, verifier, next }), {
      ...cookieOptions(cfg.isProd, 10 * 60_000),
      path: "/api/auth/github",
    });
    const url = new URL("https://github.com/login/oauth/authorize");
    url.search = new URLSearchParams({
      client_id: cfg.GITHUB_CLIENT_ID,
      redirect_uri: callbackUrl,
      state,
      code_challenge: challenge,
      code_challenge_method: "S256",
      allow_signup: "true",
    }).toString();
    res.redirect(url.toString());
  });

  /** Step 2: GitHub sends the browser back here with a one-time code. */
  r.get("/auth/github/callback", async (req: Request, res: Response) => {
    const raw = parseCookies(req.headers.cookie)[OAUTH_COOKIE];
    res.clearCookie(OAUTH_COOKIE, { ...cookieOptions(cfg.isProd, 0), maxAge: undefined, path: "/api/auth/github" });
    let saved: { state: string; verifier: string; next: string };
    try {
      saved = JSON.parse(raw ?? "");
    } catch {
      return void fail(res, "expired");
    }
    const { code, state } = req.query;
    if (typeof code !== "string" || typeof state !== "string" || !sameString(state, saved.state)) {
      return void fail(res, "bad_state");
    }

    let ghToken: string | undefined;
    try {
      const tokenRes = await fetch("https://github.com/login/oauth/access_token", {
        method: "POST",
        headers: { accept: "application/json", "content-type": "application/json" },
        body: JSON.stringify({
          client_id: cfg.GITHUB_CLIENT_ID,
          client_secret: cfg.GITHUB_CLIENT_SECRET,
          code,
          redirect_uri: callbackUrl,
          code_verifier: saved.verifier,
        }),
      });
      const tokenJson = (await tokenRes.json()) as { access_token?: string; error?: string; error_description?: string };
      ghToken = tokenJson.access_token;
      if (!ghToken) {
        // GitHub's reason (e.g. incorrect_client_credentials, redirect_uri_mismatch). Never contains secrets.
        console.warn(`[auth] GitHub refused the login: ${tokenJson.error ?? `HTTP ${tokenRes.status}`} ${tokenJson.error_description ?? ""}`);
        return void fail(res, "github_denied");
      }

      const userRes = await fetch("https://api.github.com/user", {
        headers: { authorization: `Bearer ${ghToken}`, accept: "application/vnd.github+json", "user-agent": "crewbot" },
      });
      if (!userRes.ok) {
        console.warn(`[auth] GitHub /user failed: HTTP ${userRes.status}`);
        return void fail(res, "github_error");
      }
      const gh = (await userRes.json()) as { id: number; login: string; name: string | null; avatar_url: string };

      const user = await User.findOneAndUpdate(
        { githubId: gh.id },
        { githubId: gh.id, login: gh.login.toLowerCase(), name: gh.name ?? "", avatarUrl: gh.avatar_url },
        { upsert: true, new: true },
      );
      await createSession(res, user._id, cfg.isProd);
      res.redirect(new URL(safeNext(saved.next), cfg.PUBLIC_URL).toString());
    } catch (err) {
      console.error("[auth] github login failed", err);
      fail(res, "github_error");
    } finally {
      // We only needed the token to read who you are. Revoke it so it can't be used again.
      if (ghToken) void revokeGithubToken(cfg, ghToken);
    }
  });

  /** Dev only, from this machine only: log in as any name without GitHub (for testing two humans). */
  r.get("/auth/dev-login", async (req: Request, res: Response) => {
    const local = ["127.0.0.1", "::1", "::ffff:127.0.0.1"].includes(req.socket.remoteAddress ?? "");
    const login = String(req.query.login ?? "").toLowerCase();
    if (!cfg.devLogin || !local) return void res.status(404).json({ error: "not found" });
    if (!isValidName(login)) return void res.status(400).json({ error: "invalid login" });
    // Negative ids can never collide with real GitHub accounts.
    const fakeId = -Math.abs([...login].reduce((h, c) => (h * 31 + c.charCodeAt(0)) | 0, 7)) - 1;
    const user = await User.findOneAndUpdate(
      { githubId: fakeId },
      { githubId: fakeId, login, name: `${login} (dev)`, avatarUrl: "" },
      { upsert: true, new: true },
    );
    await createSession(res, user._id, cfg.isProd);
    res.redirect(new URL(safeNext(req.query.next), cfg.PUBLIC_URL).toString());
  });

  r.post("/auth/logout", async (req, res) => {
    await destroySession(req, res, cfg.isProd);
    res.json({ ok: true });
  });

  r.post("/auth/logout-all", requireUser, async (req, res) => {
    await destroyAllSessions(req.user!._id);
    await destroySession(req, res, cfg.isProd);
    disconnectUser(io, req.user!._id);
    res.json({ ok: true });
  });

  return r;
}

async function revokeGithubToken(cfg: Config, token: string) {
  try {
    const basic = Buffer.from(`${cfg.GITHUB_CLIENT_ID}:${cfg.GITHUB_CLIENT_SECRET}`).toString("base64");
    await fetch(`https://api.github.com/applications/${cfg.GITHUB_CLIENT_ID}/token`, {
      method: "DELETE",
      headers: {
        authorization: `Basic ${basic}`,
        accept: "application/vnd.github+json",
        "content-type": "application/json",
        "user-agent": "crewbot",
      },
      body: JSON.stringify({ access_token: token }),
    });
  } catch {
    /* best effort: the token has no scopes anyway */
  }
}
