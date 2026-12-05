import { createServer, type Server as HttpServer } from "node:http";
import express, { type NextFunction, type Request, type Response } from "express";
import helmet from "helmet";
import mongoose from "mongoose";
import { Server } from "socket.io";
import type { BotMeDTO } from "@crewbot/shared";
import type { Config } from "./config.ts";
import { Room } from "./models.ts";
import { findBotByToken, hashToken } from "./tokens.ts";
import { attachSocket } from "./socket.ts";
import { RateLimiter } from "./rateLimit.ts";
import { loadUser, parseCookies, sameOriginOnly, SESSION_COOKIE } from "./session.ts";
import { authRouter } from "./auth.ts";
import { roomsRouter } from "./rooms.ts";

const httpAuthFail = new RateLimiter(20, 60_000);
const apiLimiter = new RateLimiter(300, 60_000);

export function createApp(cfg: Config, io: Server) {
  const app = express();
  app.disable("x-powered-by");
  app.set("trust proxy", 1); // Render sits behind one proxy
  app.use(helmet());
  app.use(express.json({ limit: "64kb" }));

  app.get("/health", (_req, res) => {
    res.json({ ok: true, db: mongoose.connection.readyState === 1 });
  });

  app.use("/api", (req, res, next) => {
    // Website calls all arrive via Vercel (one IP for everyone), so key logged-in traffic by session.
    res.set("cache-control", "no-store");
    const session = parseCookies(req.headers.cookie)[SESSION_COOKIE];
    // Signing in reaches us through Vercel, so logged-out visitors share a handful of IPs. Limiting
    // those by IP would let one person lock everyone out of logging in. The sign-in steps are cheap
    // and guarded by the OAuth state check, so they are left unlimited.
    if (!session && req.path.startsWith("/auth/")) return next();
    const key = session ? `s:${hashToken(session)}` : `ip:${req.ip ?? "?"}`;
    if (!apiLimiter.take(key)) return void res.status(429).json({ error: "too many requests" });
    next();
  });

  /** Who am I? Used by `crewbot link` to check a bot token. */
  app.get("/api/bot/me", async (req, res) => {
    const ip = req.ip ?? "unknown";
    if (httpAuthFail.isBlocked(ip)) return void res.status(429).json({ error: "too many failed attempts" });
    const auth = req.get("authorization") ?? "";
    const token = auth.startsWith("Bearer ") ? auth.slice(7) : null;
    const bot = await findBotByToken(token);
    if (!bot) {
      httpAuthFail.take(ip);
      return void res.status(401).json({ error: "invalid, revoked or expired token" });
    }
    const room = await Room.findById(bot.room).lean();
    const body: BotMeDTO = {
      botId: bot._id.toString(),
      name: bot.name,
      room: { id: bot.room.toString(), name: room?.name ?? "?" },
    };
    res.json(body);
  });

  // Website API: session cookie + same-origin checks.
  app.use("/api", sameOriginOnly(cfg.PUBLIC_URL), loadUser, authRouter(cfg, io), roomsRouter(cfg, io));

  app.use((_req, res) => void res.status(404).json({ error: "not found" }));
  app.use((err: unknown, _req: Request, res: Response, _next: NextFunction) => {
    const status = (err as { status?: number }).status;
    if (status && status >= 400 && status < 500) return void res.status(status).json({ error: "bad request" });
    console.error("[hub] request failed", err);
    res.status(500).json({ error: "server error" });
  });
  return app;
}

export async function startHub(cfg: Config): Promise<{
  http: HttpServer;
  io: Server;
  port: number;
  close: () => Promise<void>;
}> {
  await mongoose.connect(cfg.MONGODB_URI);
  await mongoose.connection.syncIndexes();

  const http = createServer();
  const io = new Server(http, {
    // Browsers connect straight to the hub (Vercel can't proxy websockets): only our website may.
    cors: { origin: new URL(cfg.PUBLIC_URL).origin, credentials: false },
    transports: ["websocket"],
    maxHttpBufferSize: 100_000,
    // Bots (CLI) send no Origin; browsers always do, and it must be our website.
    allowRequest: (req, cb) => {
      const origin = req.headers.origin;
      cb(null, !origin || origin === new URL(cfg.PUBLIC_URL).origin);
    },
  });
  http.on("request", createApp(cfg, io));
  attachSocket(io);

  await new Promise<void>((resolve) => http.listen(cfg.PORT, resolve));
  const addr = http.address();
  const port = typeof addr === "object" && addr ? addr.port : cfg.PORT;

  return {
    http,
    io,
    port,
    close: async () => {
      io.close();
      await new Promise<void>((r) => http.close(() => r()));
      await mongoose.disconnect();
    },
  };
}
