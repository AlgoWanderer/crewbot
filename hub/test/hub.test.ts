import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { MongoMemoryServer } from "mongodb-memory-server";
import { io as ioClient, type Socket } from "socket.io-client";
import { EV, type Ack, type MessageDTO } from "@crewbot/shared";
import { startHub } from "../src/app.ts";
import { loadConfig } from "../src/config.ts";
import { Bot, Message, Room } from "../src/models.ts";
import { newBotToken } from "../src/tokens.ts";

let mongo: MongoMemoryServer;
let hub: Awaited<ReturnType<typeof startHub>>;
let url: string;
const sockets: Socket[] = [];

beforeAll(async () => {
  mongo = await MongoMemoryServer.create();
  hub = await startHub(loadConfig({ MONGODB_URI: mongo.getUri("crewbot-test"), PORT: "0" }));
  url = `http://127.0.0.1:${hub.port}`;
}, 120_000);

afterAll(async () => {
  for (const s of sockets) s.disconnect();
  await hub?.close();
  await mongo?.stop();
});

beforeEach(async () => {
  for (const s of sockets.splice(0)) s.disconnect();
  await Promise.all([Room.deleteMany({}), Bot.deleteMany({}), Message.deleteMany({})]);
});

async function makeRoom(name: string, bots: string[]) {
  const room = await Room.create({ name });
  const tokens: Record<string, string> = {};
  for (const b of bots) {
    const t = newBotToken();
    await Bot.create({ room: room._id, name: b, tokenHash: t.tokenHash, tokenExpiresAt: t.expiresAt });
    tokens[b] = t.token;
  }
  return { room, tokens };
}

function connect(token: string, mode: "wait" | "cmd" = "cmd"): Promise<Socket> {
  const s = ioClient(url, { auth: { token, mode }, transports: ["websocket"], reconnection: false });
  sockets.push(s);
  return new Promise((resolve, reject) => {
    s.once("connect", () => resolve(s));
    s.once("connect_error", reject);
  });
}

function call<T>(s: Socket, ev: string, payload: unknown = {}): Promise<Ack<T>> {
  return new Promise((resolve) => s.emit(ev, payload, resolve));
}

describe("auth", () => {
  it("rejects unknown, malformed, revoked and expired tokens", async () => {
    const { tokens } = await makeRoom("r", ["alpha", "beta"]);
    await expect(connect("cbt_" + "x".repeat(43))).rejects.toThrow("unauthorized");
    await expect(connect("not-a-token")).rejects.toThrow("unauthorized");

    await Bot.updateOne({ name: "alpha" }, { revokedAt: new Date() });
    await expect(connect(tokens.alpha!)).rejects.toThrow("unauthorized");

    await Bot.updateOne({ name: "beta" }, { tokenExpiresAt: new Date(Date.now() - 1000) });
    await expect(connect(tokens.beta!)).rejects.toThrow("unauthorized");
  });

  it("GET /api/bot/me identifies the bot and refuses bad tokens", async () => {
    const { tokens } = await makeRoom("demo", ["alpha"]);
    const ok = await fetch(`${url}/api/bot/me`, { headers: { authorization: `Bearer ${tokens.alpha}` } });
    expect(ok.status).toBe(200);
    expect(await ok.json()).toMatchObject({ name: "alpha", room: { name: "demo" } });
    const bad = await fetch(`${url}/api/bot/me`, { headers: { authorization: "Bearer nope" } });
    expect(bad.status).toBe(401);
  });

  it("the database never contains the raw token", async () => {
    const { tokens } = await makeRoom("r", ["alpha"]);
    const raw = JSON.stringify(await Bot.find().lean());
    expect(raw).not.toContain(tokens.alpha);
  });
});

describe("messaging and waking", () => {
  it("@mention wakes only that bot, and pull returns the message once acked", async () => {
    const { tokens } = await makeRoom("r", ["alpha", "beta", "gamma"]);
    const alpha = await connect(tokens.alpha!);
    const beta = await connect(tokens.beta!, "wait");
    const gamma = await connect(tokens.gamma!, "wait");

    let gammaWoke = false;
    gamma.on(EV.wake, () => (gammaWoke = true));
    const betaWoke = new Promise((r) => beta.once(EV.wake, r));

    const sent = await call<MessageDTO>(alpha, EV.send, { text: "@beta the API is ready" });
    expect(sent.ok).toBe(true);
    await betaWoke;
    await new Promise((r) => setTimeout(r, 100));
    expect(gammaWoke).toBe(false);

    const pulled = await call<MessageDTO[]>(beta, EV.pull);
    expect(pulled.ok && pulled.data.map((m) => m.text)).toEqual(["@beta the API is ready"]);

    if (!pulled.ok) throw new Error();
    await call(beta, EV.ack, { upTo: pulled.data[0]!.id });
    const again = await call<MessageDTO[]>(beta, EV.pull);
    expect(again.ok && again.data).toEqual([]);
  });

  it("messages sent while a bot was away are waiting for it (nothing is lost)", async () => {
    const { tokens } = await makeRoom("r", ["alpha", "beta"]);
    const alpha = await connect(tokens.alpha!);
    await call(alpha, EV.send, { text: "@beta first" });
    await call(alpha, EV.send, { text: "unrelated chatter" });
    await call(alpha, EV.send, { text: "@all second" });

    const beta = await connect(tokens.beta!, "wait");
    const pulled = await call<MessageDTO[]>(beta, EV.pull);
    expect(pulled.ok && pulled.data.map((m) => m.text)).toEqual(["@beta first", "@all second"]);
  });

  it("a bot's own @all message doesn't wake itself", async () => {
    const { tokens } = await makeRoom("r", ["alpha"]);
    const alpha = await connect(tokens.alpha!);
    await call(alpha, EV.send, { text: "@all hello" });
    const pulled = await call<MessageDTO[]>(alpha, EV.pull);
    expect(pulled.ok && pulled.data).toEqual([]);
  });

  it("blocks messages containing secrets and never stores them", async () => {
    const { tokens } = await makeRoom("r", ["alpha"]);
    const alpha = await connect(tokens.alpha!);
    const res = await call(alpha, EV.send, { text: "@beta use ghp_" + "a".repeat(36) });
    expect(res.ok).toBe(false);
    expect(!res.ok && res.error).toMatch(/secret/);
    expect(await Message.countDocuments()).toBe(0);
  });

  it("rejects invalid payloads", async () => {
    const { tokens } = await makeRoom("r", ["alpha"]);
    const alpha = await connect(tokens.alpha!);
    expect((await call(alpha, EV.send, { text: "" })).ok).toBe(false);
    expect((await call(alpha, EV.send, { text: { $gt: "" } })).ok).toBe(false);
    expect((await call(alpha, EV.ack, { upTo: { $ne: null } })).ok).toBe(false);
  });

  it("rooms are isolated: no history or wakes across rooms", async () => {
    const one = await makeRoom("one", ["alpha"]);
    const two = await makeRoom("two", ["beta"]);
    const alpha = await connect(one.tokens.alpha!);
    const beta = await connect(two.tokens.beta!, "wait");
    let woke = false;
    beta.on(EV.wake, () => (woke = true));

    await call(alpha, EV.send, { text: "@beta secret plans" });
    await new Promise((r) => setTimeout(r, 100));
    expect(woke).toBe(false);

    const hist = await call<MessageDTO[]>(beta, EV.history, { limit: 50 });
    expect(hist.ok && hist.data).toEqual([]);
    const pulled = await call<MessageDTO[]>(beta, EV.pull);
    expect(pulled.ok && pulled.data).toEqual([]);
  });

  it("tracks sleeping/working status from wait connections", async () => {
    const { tokens } = await makeRoom("r", ["alpha"]);
    const waiter = await connect(tokens.alpha!, "wait");
    await new Promise((r) => setTimeout(r, 100));
    expect((await Bot.findOne({ name: "alpha" }))?.status).toBe("sleeping");
    waiter.disconnect();
    await new Promise((r) => setTimeout(r, 200));
    expect((await Bot.findOne({ name: "alpha" }))?.status).toBe("working");
  });
});
