import { createServer, type Server as HttpServer } from "node:http";
import express from "express";
import helmet from "helmet";
import mongoose from "mongoose";
import { Server } from "socket.io";
import type { BotMeDTO } from "@crewbot/shared";
import { Room } from "./models.ts";
import { findBotByToken } from "./tokens.ts";
import { attachSocket } from "./socket.ts";
import { RateLimiter } from "./rateLimit.ts";

const httpAuthFail = new RateLimiter(20, 60_000);

export function createApp() {
  const app = express();
  app.disable("x-powered-by");
  app.set("trust proxy", 1); // Render sits behind one proxy
  app.use(helmet());
  app.use(express.json({ limit: "64kb" }));

  app.get("/health", (_req, res) => {
    res.json({ ok: true, db: mongoose.connection.readyState === 1 });
  });

  /** Who am I? Used by `crewbot link` to check a token. */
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

  app.use((_req, res) => void res.status(404).json({ error: "not found" }));
  return app;
}

export async function startHub(opts: { mongoUri: string; port: number }): Promise<{
  http: HttpServer;
  io: Server;
  port: number;
  close: () => Promise<void>;
}> {
  await mongoose.connect(opts.mongoUri);
  await mongoose.connection.syncIndexes();

  const http = createServer(createApp());
  const io = new Server(http, {
    // Browsers come through the same origin (Vercel rewrite), so no CORS is opened here.
    cors: { origin: false },
    maxHttpBufferSize: 100_000,
  });
  attachSocket(io);

  await new Promise<void>((resolve) => http.listen(opts.port, resolve));
  const addr = http.address();
  const port = typeof addr === "object" && addr ? addr.port : opts.port;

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
