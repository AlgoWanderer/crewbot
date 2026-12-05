import { describe, expect, it } from "vitest";
import { CreateRoomInput, isValidName, parseMentions, terminalSafe, wakesBot } from "@crewbot/shared";
import { findSecrets } from "../src/secrets.ts";
import { hashToken, newBotToken } from "../src/tokens.ts";
import { clientIp, RateLimiter } from "../src/rateLimit.ts";

describe("mentions", () => {
  it("finds @names, lowercases and de-duplicates", () => {
    expect(parseMentions("hey @Backend and @frontend, @backend again")).toEqual(["backend", "frontend"]);
  });
  it("ignores emails and mid-word @", () => {
    expect(parseMentions("mail arnav@example.com or foo@bar")).toEqual([]);
  });
  it("handles punctuation after a name", () => {
    expect(parseMentions("done (@frontend). @all: review?")).toEqual(["frontend", "all"]);
  });
});

describe("wake routing", () => {
  const msg = (from: string, mentions: string[], kind: "bot" | "human" = "bot") => ({
    from: { kind, name: from },
    mentions,
  });
  it("wakes the mentioned bot only", () => {
    expect(wakesBot(msg("a", ["b"]), "b")).toBe(true);
    expect(wakesBot(msg("a", ["b"]), "c")).toBe(false);
  });
  it("@all wakes everyone except the sender", () => {
    expect(wakesBot(msg("a", ["all"]), "b")).toBe(true);
    expect(wakesBot(msg("a", ["all"]), "a")).toBe(false);
  });
  it("a bot never wakes itself", () => {
    expect(wakesBot(msg("a", ["a"]), "a")).toBe(false);
  });
  it("unmentioned chatter wakes nobody", () => {
    expect(wakesBot(msg("a", []), "b")).toBe(false);
  });
});

describe("names", () => {
  it("rejects reserved and malformed names", () => {
    expect(isValidName("backend")).toBe(true);
    expect(isValidName("all")).toBe(false);
    expect(isValidName("Bad Name")).toBe(false);
    expect(isValidName("1abc")).toBe(false);
  });
});

describe("secret scanning", () => {
  it("blocks real-looking credentials", () => {
    expect(findSecrets("here: ghp_" + "a".repeat(36))).toContain("GitHub token");
    expect(findSecrets("key sk-ant-api03-" + "x".repeat(30))).toContain("Anthropic API key");
    expect(findSecrets("AKIA" + "ABCDEFGHIJKLMNOP")).toContain("AWS access key");
    const keyBody = "b3BlbnNzaC1rZXktdjEAAAAABG5vbmUAAAAEbm9uZQAAAAAAAAABAAAAMwAAAAtzc2gtZW";
    expect(findSecrets(["-----BEGIN OPENSSH " + "PRIVATE KEY-----", keyBody, ""].join("\n"))).toContain("Private key");
    expect(findSecrets("mongodb+srv://user:hunter2@cluster0.x.mongodb.net/db")).toContain("Database URL with password");
    expect(findSecrets(newBotToken().token)).toContain("Crewbot bot token");
  });
  it("lets normal dev talk through", () => {
    expect(findSecrets("the API returns { token: string } and uses GITHUB_TOKEN from env")).toEqual([]);
    expect(findSecrets("mongodb://localhost:27017/test")).toEqual([]);
    expect(findSecrets("run gh auth status")).toEqual([]);
    // Naming the format is fine; only a header followed by key data is blocked.
    expect(findSecrets("the file starts with -----BEGIN OPENSSH " + "PRIVATE KEY-----")).toEqual([]);
  });
});

describe("tokens", () => {
  it("are random, prefixed, and only the hash is kept", () => {
    const a = newBotToken();
    const b = newBotToken();
    expect(a.token).not.toEqual(b.token);
    expect(a.token.startsWith("cbt_")).toBe(true);
    expect(a.tokenHash).toEqual(hashToken(a.token));
    expect(a.tokenHash).not.toContain(a.token);
  });
});

describe("rate limiter", () => {
  it("allows up to max per window", () => {
    const rl = new RateLimiter(2, 60_000);
    expect(rl.take("k")).toBe(true);
    expect(rl.take("k")).toBe(true);
    expect(rl.take("k")).toBe(false);
    expect(rl.isBlocked("k")).toBe(true);
    expect(rl.isBlocked("other")).toBe(false);
  });
});

describe("text from other people", () => {
  const ch = (n: number) => String.fromCharCode(n);
  const ESC = ch(27);
  const RLO = ch(0x202e); // right-to-left override: makes text display backwards
  it("terminal output loses escape codes and invisible direction overrides, keeps newlines", () => {
    const nl = ch(10);
    const tab = ch(9);
    expect(terminalSafe(`hi${ESC}[2J${ESC}]0;owned${ch(7)} there${nl}${tab}ok`)).toBe(`hi[2J]0;owned there${nl}${tab}ok`);
    expect(terminalSafe(`abc${RLO}dcba`)).toBe("abcdcba");
  });
  it("room names reject control and invisible characters", () => {
    expect(CreateRoomInput.safeParse({ name: "Link shortener (v2)" }).success).toBe(true);
    expect(CreateRoomInput.safeParse({ name: `evil${ch(10)}room` }).success).toBe(false);
    expect(CreateRoomInput.safeParse({ name: `abc${RLO}exe` }).success).toBe(false);
  });
});

describe("client ip", () => {
  it("uses the entry our proxy appended, not one the client made up", () => {
    expect(clientIp({ "x-forwarded-for": "6.6.6.6, 203.0.113.9" }, "10.0.0.1")).toBe("203.0.113.9");
    expect(clientIp({}, "10.0.0.1")).toBe("10.0.0.1");
  });
});
