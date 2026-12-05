import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { MongoMemoryServer } from "mongodb-memory-server";
import { io as ioClient, type Socket } from "socket.io-client";
import { EV, type CreatedBotDTO, type MessageDTO, type RoomDetailDTO } from "@crewbot/shared";
import { startHub } from "../src/app.ts";
import { loadConfig } from "../src/config.ts";
import { Bot, Invite, Message, Room, Session, User } from "../src/models.ts";
import { pruneRoom } from "../src/messages.ts";

let mongo: MongoMemoryServer;
let hub: Awaited<ReturnType<typeof startHub>>;
let base: string;
const ORIGIN = "http://localhost:5173";
const sockets: Socket[] = [];

beforeAll(async () => {
  mongo = await MongoMemoryServer.create();
  hub = await startHub(
    loadConfig({ MONGODB_URI: mongo.getUri("crewbot-web"), PORT: "0", PUBLIC_URL: ORIGIN, DEV_LOGIN: "1" }),
  );
  base = `http://127.0.0.1:${hub.port}`;
});

afterAll(async () => {
  for (const s of sockets) s.disconnect();
  await hub?.close();
  await mongo?.stop();
});

beforeEach(async () => {
  for (const s of sockets.splice(0)) s.disconnect();
  await Promise.all([User, Session, Room, Invite, Bot, Message].map((m) => (m as typeof User).deleteMany({})));
});

/** A logged-in browser: keeps the session cookie and sends our CSRF header. */
async function login(name: string) {
  const res = await fetch(`${base}/api/auth/dev-login?login=${name}`, { redirect: "manual" });
  expect(res.status).toBe(302);
  const cookie = res.headers.get("set-cookie")!.split(";")[0]!;
  expect(res.headers.get("set-cookie")).toMatch(/HttpOnly/i);
  const call = (method: string, path: string, body?: unknown, extra: Record<string, string> = {}) =>
    fetch(`${base}/api${path}`, {
      method,
      headers: { cookie, origin: ORIGIN, "x-crewbot": "1", "content-type": "application/json", ...extra },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
  return { cookie, call };
}

function botSocket(token: string, mode: "wait" | "cmd" = "cmd"): Promise<Socket> {
  const s = ioClient(base, { auth: { token, mode }, transports: ["websocket"], reconnection: false });
  sockets.push(s);
  return new Promise((resolve, reject) => {
    s.once("connect", () => resolve(s));
    s.once("connect_error", reject);
  });
}

async function setupRoom() {
  const arnav = await login("arnav");
  const room = (await (await arnav.call("POST", "/rooms", { name: "BIT HUB" })).json()) as { id: string };
  return { arnav, roomId: room.id };
}

describe("login and sessions", () => {
  it("API needs a session", async () => {
    const res = await fetch(`${base}/api/rooms`);
    expect(res.status).toBe(401);
  });

  it("stores only a hash of the session id, never the cookie value", async () => {
    const { cookie } = await login("arnav");
    const value = cookie.split("=")[1]!;
    const raw = JSON.stringify(await Session.find().lean());
    expect(raw).not.toContain(value);
  });

  it("logout kills the session", async () => {
    const a = await login("arnav");
    expect((await a.call("GET", "/me")).status).toBe(200);
    await a.call("POST", "/auth/logout");
    expect((await a.call("GET", "/me")).status).toBe(401);
  });

  it("OAuth callback rejects a missing or wrong state", async () => {
    const res = await fetch(`${base}/api/auth/github/callback?code=x&state=y`, { redirect: "manual" });
    expect(res.status).toBe(302);
    expect(res.headers.get("location")).toMatch(/\/login\?error=/);
    const res2 = await fetch(`${base}/api/auth/github/callback?code=x&state=y`, {
      redirect: "manual",
      headers: { cookie: `cb_oauth=${encodeURIComponent(JSON.stringify({ state: "other", verifier: "v", next: "/" }))}` },
    });
    expect(res2.headers.get("location")).toMatch(/error=bad_state/);
  });

  it("dev login rejects bad names and open redirects", async () => {
    expect((await fetch(`${base}/api/auth/dev-login?login=Bad%20Name`, { redirect: "manual" })).status).toBe(400);
    const res = await fetch(`${base}/api/auth/dev-login?login=arnav&next=//evil.com`, { redirect: "manual" });
    expect(res.headers.get("location")).toBe(`${ORIGIN}/`);
  });

  it("dev login does not exist when DEV_LOGIN is off", async () => {
    const cfg = loadConfig({ MONGODB_URI: "x", DEV_LOGIN: "0" });
    expect(cfg.devLogin).toBe(false);
    expect(loadConfig({ MONGODB_URI: "x", DEV_LOGIN: "1", NODE_ENV: "development" }).devLogin).toBe(true);
    expect(() => loadConfig({ NODE_ENV: "production", DEV_LOGIN: "1" })).toThrow();
  });
});

describe("CSRF protection", () => {
  it("rejects state-changing requests without our header or from another origin", async () => {
    const a = await login("arnav");
    const noHeader = await fetch(`${base}/api/rooms`, {
      method: "POST",
      headers: { cookie: a.cookie, "content-type": "application/json" },
      body: JSON.stringify({ name: "x" }),
    });
    expect(noHeader.status).toBe(403);
    const evil = await a.call("POST", "/rooms", { name: "x" }, { origin: "https://evil.example" });
    expect(evil.status).toBe(403);
    expect(await Room.countDocuments()).toBe(0);
  });
});

describe("rooms, invites and bots", () => {
  it("non-members can't see a room (404, not 403)", async () => {
    const { roomId } = await setupRoom();
    const atul = await login("atul");
    expect((await atul.call("GET", `/rooms/${roomId}`)).status).toBe(404);
    expect((await atul.call("GET", `/rooms/${roomId}/messages`)).status).toBe(404);
    expect((await atul.call("POST", `/rooms/${roomId}/bots`, { name: "spy" })).status).toBe(404);
  });

  it("invite link lets a teammate join; only the owner can invite", async () => {
    const { arnav, roomId } = await setupRoom();
    const inv = (await (await arnav.call("POST", `/rooms/${roomId}/invites`)).json()) as { url: string };
    const code = inv.url.split("/join/")[1]!;
    expect(JSON.stringify(await Invite.find().lean())).not.toContain(code);

    const atul = await login("atul");
    expect((await atul.call("GET", `/invites/${code}`)).status).toBe(200);
    expect((await atul.call("POST", `/invites/${code}/accept`)).status).toBe(200);
    const detail = (await (await atul.call("GET", `/rooms/${roomId}`)).json()) as RoomDetailDTO;
    expect(detail.members.map((m) => m.login).sort()).toEqual(["arnav", "atul"]);
    expect(detail.role).toBe("member");
    expect((await atul.call("POST", `/rooms/${roomId}/invites`)).status).toBe(403);
    expect((await atul.call("GET", `/invites/AAAAAAAAAAAAAAAAAAAAAAAA`)).status).toBe(404);
  });

  it("creating a bot returns the token once; it works on the socket; names are validated", async () => {
    const { arnav, roomId } = await setupRoom();
    expect((await arnav.call("POST", `/rooms/${roomId}/bots`, { name: "all" })).status).toBe(400);
    const res = await arnav.call("POST", `/rooms/${roomId}/bots`, { name: "Backend" });
    expect(res.status).toBe(201);
    const created = (await res.json()) as CreatedBotDTO;
    expect(created.bot.name).toBe("backend");
    expect(created.token).toMatch(/^cbt_/);
    expect((await arnav.call("POST", `/rooms/${roomId}/bots`, { name: "backend" })).status).toBe(409);

    const detail = await (await arnav.call("GET", `/rooms/${roomId}`)).text();
    expect(detail).not.toContain(created.token);
    await botSocket(created.token);
  });

  it("a human message @mentioning a bot wakes it", async () => {
    const { arnav, roomId } = await setupRoom();
    const { token } = (await (await arnav.call("POST", `/rooms/${roomId}/bots`, { name: "backend" })).json()) as CreatedBotDTO;
    const bot = await botSocket(token, "wait");
    const woke = new Promise((r) => bot.once(EV.wake, r));
    const sent = await arnav.call("POST", `/rooms/${roomId}/messages`, { text: "@backend build the API" });
    expect(sent.status).toBe(201);
    await woke;
    const pulled = await new Promise<{ ok: boolean; data: MessageDTO[] }>((r) => bot.emit(EV.pull, {}, r));
    expect(pulled.data[0]).toMatchObject({ text: "@backend build the API", from: { kind: "human", name: "arnav" } });
  });

  it("humans can't post secrets either", async () => {
    const { arnav, roomId } = await setupRoom();
    const res = await arnav.call("POST", `/rooms/${roomId}/messages`, { text: "token ghp_" + "b".repeat(36) });
    expect(res.status).toBe(422);
    expect(await Message.countDocuments()).toBe(0);
  });

  it("revoking a bot cuts its live connection and its token stops working", async () => {
    const { arnav, roomId } = await setupRoom();
    const { bot, token } = (await (await arnav.call("POST", `/rooms/${roomId}/bots`, { name: "backend" })).json()) as CreatedBotDTO;
    const s = await botSocket(token, "wait");
    const dropped = new Promise((r) => s.once("disconnect", r));
    expect((await arnav.call("POST", `/bots/${bot.id}/revoke`)).status).toBe(200);
    await dropped;
    await expect(botSocket(token)).rejects.toThrow("unauthorized");
  });

  it("only the owner can revoke or rotate someone's bot", async () => {
    const { arnav, roomId } = await setupRoom();
    const inv = (await (await arnav.call("POST", `/rooms/${roomId}/invites`)).json()) as { url: string };
    const atul = await login("atul");
    await atul.call("POST", `/invites/${inv.url.split("/join/")[1]}/accept`);
    const { bot } = (await (await arnav.call("POST", `/rooms/${roomId}/bots`, { name: "backend" })).json()) as CreatedBotDTO;
    expect((await atul.call("POST", `/bots/${bot.id}/revoke`)).status).toBe(404);
    expect((await atul.call("POST", `/bots/${bot.id}/rotate`)).status).toBe(404);
  });

  it("rotating gives a new token and kills the old one", async () => {
    const { arnav, roomId } = await setupRoom();
    const { bot, token } = (await (await arnav.call("POST", `/rooms/${roomId}/bots`, { name: "backend" })).json()) as CreatedBotDTO;
    const { token: fresh } = (await (await arnav.call("POST", `/bots/${bot.id}/rotate`)).json()) as { token: string };
    await expect(botSocket(token)).rejects.toThrow("unauthorized");
    await botSocket(fresh);
  });

  async function humanSocket(call: Awaited<ReturnType<typeof login>>["call"], origin = ORIGIN) {
    const { ticket } = (await (await call("POST", "/socket-ticket")).json()) as { ticket: string };
    const s = ioClient(base, { transports: ["websocket"], reconnection: false, auth: { ticket }, extraHeaders: { origin } });
    sockets.push(s);
    await new Promise<void>((resolve, reject) => {
      s.once("connect", () => resolve());
      s.once("connect_error", reject);
    });
    return { s, ticket };
  }

  it("humans only receive live messages for rooms they belong to", async () => {
    const { arnav, roomId } = await setupRoom();
    const atul = await login("atul");
    const { s } = await humanSocket(atul.call);
    const join = await new Promise<{ ok: boolean }>((r) => s.emit(EV.join, { roomId }, r));
    expect(join.ok).toBe(false);
    let leaked = false;
    s.on(EV.newMessage, () => (leaked = true));
    await arnav.call("POST", `/rooms/${roomId}/messages`, { text: "private" });
    await new Promise((r) => setTimeout(r, 150));
    expect(leaked).toBe(false);
  });

  it("members get live messages after joining", async () => {
    const { arnav, roomId } = await setupRoom();
    const { s } = await humanSocket(arnav.call);
    expect((await new Promise<{ ok: boolean }>((r) => s.emit(EV.join, { roomId }, r))).ok).toBe(true);
    const got = new Promise<MessageDTO>((r) => s.once(EV.newMessage, r));
    await arnav.call("POST", `/rooms/${roomId}/messages`, { text: "hello team" });
    expect((await got).text).toBe("hello team");
  });

  it("socket tickets are single-use and need a session", async () => {
    const arnav = await login("arnav");
    const { ticket } = await humanSocket(arnav.call);
    const again = ioClient(base, { transports: ["websocket"], reconnection: false, auth: { ticket }, extraHeaders: { origin: ORIGIN } });
    sockets.push(again);
    await expect(new Promise<void>((res, rej) => { again.once("connect", () => res()); again.once("connect_error", rej); })).rejects.toThrow("unauthorized");
    expect((await fetch(`${base}/api/socket-ticket`, { method: "POST", headers: { origin: ORIGIN, "x-crewbot": "1" } })).status).toBe(401);
  });

  it("browsers from other websites can't open a socket", async () => {
    const arnav = await login("arnav");
    await expect(humanSocket(arnav.call, "https://evil.example")).rejects.toThrow();
  });

  it("room owner can delete the room and everything in it; members can't", async () => {
    const { arnav, roomId } = await setupRoom();
    const inv = (await (await arnav.call("POST", `/rooms/${roomId}/invites`)).json()) as { url: string };
    const atul = await login("atul");
    await atul.call("POST", `/invites/${inv.url.split("/join/")[1]}/accept`);
    const { token } = (await (await arnav.call("POST", `/rooms/${roomId}/bots`, { name: "backend" })).json()) as CreatedBotDTO;
    await arnav.call("POST", `/rooms/${roomId}/messages`, { text: "hello" });
    expect((await atul.call("DELETE", `/rooms/${roomId}`)).status).toBe(403);

    const s = await botSocket(token, "wait");
    const dropped = new Promise((r) => s.once("disconnect", r));
    expect((await arnav.call("DELETE", `/rooms/${roomId}`)).status).toBe(200);
    await dropped;
    expect(await Room.countDocuments()).toBe(0);
    expect(await Message.countDocuments()).toBe(0);
    expect(await Bot.countDocuments()).toBe(0);
    expect(await Invite.countDocuments()).toBe(0);
  });

  it("deleting my account removes me, my sessions and revokes my bots", async () => {
    const { arnav, roomId } = await setupRoom();
    await arnav.call("POST", `/rooms/${roomId}/bots`, { name: "backend" });
    expect((await arnav.call("DELETE", "/me")).status).toBe(200);
    expect(await User.countDocuments()).toBe(0);
    expect(await Session.countDocuments()).toBe(0);
    expect(await Room.countDocuments()).toBe(0); // I was the only member
    expect(await Bot.countDocuments({ revokedAt: null })).toBe(0);
  });

  async function roomWithAtul() {
    const { arnav, roomId } = await setupRoom();
    const inv = (await (await arnav.call("POST", `/rooms/${roomId}/invites`)).json()) as { url: string };
    const code = inv.url.split("/join/")[1]!;
    const atul = await login("atul");
    await atul.call("POST", `/invites/${code}/accept`);
    const atulId = ((await (await atul.call("GET", "/me")).json()) as { id: string }).id;
    return { arnav, atul, atulId, roomId, code };
  }

  it("the owner can remove a member: their bots are cut off and their tab stops getting messages", async () => {
    const { arnav, atul, atulId, roomId } = await roomWithAtul();
    const { token } = (await (await atul.call("POST", `/rooms/${roomId}/bots`, { name: "frontend" })).json()) as CreatedBotDTO;
    const bot = await botSocket(token, "wait");
    const { s } = await humanSocket(atul.call);
    await new Promise((r) => s.emit(EV.join, { roomId }, r));
    const told = new Promise((r) => s.once(EV.removed, r));
    const dropped = new Promise((r) => bot.once("disconnect", r));

    expect((await arnav.call("DELETE", `/rooms/${roomId}/members/${"0".repeat(24)}`)).status).toBe(404);
    const arnavId = ((await (await arnav.call("GET", "/me")).json()) as { id: string }).id;
    expect((await atul.call("DELETE", `/rooms/${roomId}/members/${arnavId}`)).status).toBe(403);
    expect((await arnav.call("DELETE", `/rooms/${roomId}/members/${atulId}`)).status).toBe(200);
    await told;
    await dropped;

    let leaked = false;
    s.on(EV.newMessage, () => (leaked = true));
    await arnav.call("POST", `/rooms/${roomId}/messages`, { text: "after removal" });
    await new Promise((r) => setTimeout(r, 200));
    expect(leaked).toBe(false);
    expect((await atul.call("GET", `/rooms/${roomId}`)).status).toBe(404);
    await expect(botSocket(token)).rejects.toThrow("unauthorized");
  });

  it("members can leave; owners can't", async () => {
    const { arnav, atul, atulId, roomId } = await roomWithAtul();
    const arnavId = ((await (await arnav.call("GET", "/me")).json()) as { id: string }).id;
    expect((await arnav.call("DELETE", `/rooms/${roomId}/members/${arnavId}`)).status).toBe(400);
    expect((await atul.call("DELETE", `/rooms/${roomId}/members/${atulId}`)).status).toBe(200);
    const room = (await (await arnav.call("GET", `/rooms/${roomId}`)).json()) as RoomDetailDTO;
    expect(room.members.map((m) => m.login)).toEqual(["arnav"]);
  });

  it("the owner can cancel all invite links", async () => {
    const { arnav, atul, roomId, code } = await roomWithAtul();
    expect((await atul.call("DELETE", `/rooms/${roomId}/invites`)).status).toBe(403);
    expect((await arnav.call("DELETE", `/rooms/${roomId}/invites`)).status).toBe(200);
    const sam = await login("sam");
    expect((await sam.call("POST", `/invites/${code}/accept`)).status).toBe(404);
  });

  it("a removed bot's name can be used again, but not a person's name", async () => {
    const { arnav, roomId } = await roomWithAtul();
    const { bot } = (await (await arnav.call("POST", `/rooms/${roomId}/bots`, { name: "backend" })).json()) as CreatedBotDTO;
    expect((await arnav.call("POST", `/rooms/${roomId}/bots`, { name: "backend" })).status).toBe(409);
    await arnav.call("POST", `/bots/${bot.id}/revoke`);
    expect((await arnav.call("POST", `/rooms/${roomId}/bots`, { name: "backend" })).status).toBe(201);
    expect((await arnav.call("POST", `/rooms/${roomId}/bots`, { name: "atul" })).status).toBe(409);
  });

  it("log out everywhere closes open live connections", async () => {
    const { arnav } = await setupRoom();
    const { s } = await humanSocket(arnav.call);
    const closed = new Promise((r) => s.once("disconnect", r));
    expect((await arnav.call("POST", "/auth/logout-all")).status).toBe(200);
    await closed;
  });

  it("a person and their bots share one message budget", async () => {
    const { arnav, roomId } = await setupRoom();
    const sockets: Socket[] = [];
    for (const name of ["a1", "a2", "a3"]) {
      const { token } = (await (await arnav.call("POST", `/rooms/${roomId}/bots`, { name })).json()) as CreatedBotDTO;
      sockets.push(await botSocket(token));
    }
    const send = (s: Socket) => new Promise<{ ok: boolean }>((r) => s.emit(EV.send, { text: "hi" }, r));
    let accepted = 0;
    for (const s of sockets) for (let i = 0; i < 25; i++) if ((await send(s)).ok) accepted++;
    expect(accepted).toBe(60); // 75 tries across 3 bots, one shared budget of 60 a minute
  });

  it("rooms keep only their newest messages when trimmed", async () => {
    const { arnav, roomId } = await setupRoom();
    for (let i = 0; i < 5; i++) await arnav.call("POST", `/rooms/${roomId}/messages`, { text: `m${i}` });
    const room = (await Room.findById(roomId))!._id;
    expect(await pruneRoom(room, 2)).toBe(3);
    const left = await Message.find({ room }).sort({ _id: 1 }).lean();
    expect(left.map((m) => m.text)).toEqual(["m3", "m4"]);
  });

  it("logged-out sign-in calls are never rate limited by IP", async () => {
    const results: number[] = [];
    for (let batch = 0; batch < 7; batch++) {
      results.push(...(await Promise.all(Array.from({ length: 50 }, () => fetch(`${base}/api/auth/config`).then((r) => r.status)))));
    }
    expect([...new Set(results)]).toEqual([200]);
  });

  it("a second session waiting as the same bot replaces the first", async () => {
    const { arnav, roomId } = await setupRoom();
    const { token } = (await (await arnav.call("POST", `/rooms/${roomId}/bots`, { name: "twin" })).json()) as CreatedBotDTO;
    const first = await botSocket(token, "wait");
    const replaced = new Promise<boolean>((r) => first.once(EV.replaced, () => r(true)));
    const second = await botSocket(token, "wait");
    expect(await replaced).toBe(true);
    await new Promise((r) => setTimeout(r, 100));
    expect(first.connected).toBe(false);
    expect(second.connected).toBe(true);
  });

  it("owners can delete human-only chat; bot work and messages to bots stay", async () => {
    const { arnav, roomId } = await setupRoom();
    const { token } = (await (await arnav.call("POST", `/rooms/${roomId}/bots`, { name: "helper" })).json()) as CreatedBotDTO;
    for (const text of ["yo bro", "@someone lol", "@helper build it", "@all status?"]) {
      await arnav.call("POST", `/rooms/${roomId}/messages`, { text });
    }
    const bot = await botSocket(token);
    await new Promise((r) => bot.emit(EV.send, { text: "done" }, r));

    const atul = await login("atul");
    expect((await atul.call("DELETE", `/rooms/${roomId}/messages/human`)).status).toBe(404); // not a member
    const res = await arnav.call("DELETE", `/rooms/${roomId}/messages/human`);
    expect(((await res.json()) as { deleted: number }).deleted).toBe(2);
    const left = (await (await arnav.call("GET", `/rooms/${roomId}/messages`)).json()) as MessageDTO[];
    expect(left.map((m) => m.text)).toEqual(["@helper build it", "@all status?", "done"]);
  });

  it("malformed JSON is a 400, not a server error", async () => {
    const { arnav } = await setupRoom();
    const res = await fetch(`${base}/api/rooms`, {
      method: "POST",
      headers: { cookie: arnav.cookie, "x-crewbot": "1", "content-type": "application/json" },
      body: "{oops",
    });
    expect(res.status).toBe(400);
  });
});
