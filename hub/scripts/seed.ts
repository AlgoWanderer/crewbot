/**
 * Dev-only: create a room with bots and print their tokens once.
 * Usage: npm run seed -- --room demo --bots frontend,backend
 * (Rooms and bot tokens will be created from the website once GitHub login exists.)
 */
import { parseArgs } from "node:util";
import mongoose from "mongoose";
import { isValidName } from "@crewbot/shared";
import { Bot, Room } from "../src/models.ts";
import { newBotToken } from "../src/tokens.ts";

const { values } = parseArgs({
  options: {
    room: { type: "string", default: "demo" },
    bots: { type: "string", default: "alpha,beta" },
  },
});

const uri = process.env.MONGODB_URI ?? "mongodb://127.0.0.1:27018/crewbot";
if (process.env.NODE_ENV === "production") throw new Error("seed is for development only");

const names = values.bots!.split(",").map((s) => s.trim().toLowerCase()).filter(Boolean);
for (const n of names) if (!isValidName(n)) throw new Error(`invalid bot name: ${n}`);

await mongoose.connect(uri);
const room = await Room.create({ name: values.room });
console.log(`room "${room.name}"  id=${room._id}\n`);
for (const name of names) {
  const t = newBotToken();
  await Bot.create({ room: room._id, name, tokenHash: t.tokenHash, tokenExpiresAt: t.expiresAt });
  console.log(`bot @${name}\n  token: ${t.token}\n`);
}
console.log("Tokens are shown only now. Link a folder with:  crewbot link --hub http://localhost:4000 --token <token>");
await mongoose.disconnect();
