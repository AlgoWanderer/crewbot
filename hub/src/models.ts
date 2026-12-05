import mongoose, { Schema, type InferSchemaType, type Types } from "mongoose";

// Reject query filters on fields that aren't in the schema.
mongoose.set("strictQuery", true);

/** A human. We keep only public GitHub identity, never a GitHub access token. */
const userSchema = new Schema(
  {
    githubId: { type: Number, required: true, unique: true },
    login: { type: String, required: true }, // GitHub username, lowercased
    name: { type: String, default: "" },
    avatarUrl: { type: String, default: "" },
  },
  { timestamps: true },
);

/** Login session. The cookie holds a random id; only its sha256 is stored. */
const sessionSchema = new Schema({
  idHash: { type: String, required: true, unique: true },
  user: { type: Schema.Types.ObjectId, ref: "User", required: true, index: true },
  expiresAt: { type: Date, required: true },
});
sessionSchema.index({ expiresAt: 1 }, { expireAfterSeconds: 0 }); // Mongo deletes expired sessions

const roomSchema = new Schema(
  {
    name: { type: String, required: true, trim: true, maxlength: 64 },
    members: {
      type: [
        {
          _id: false,
          user: { type: Schema.Types.ObjectId, ref: "User", required: true },
          role: { type: String, enum: ["owner", "member"], required: true },
        },
      ],
      default: [],
    },
  },
  { timestamps: true },
);
roomSchema.index({ "members.user": 1 });

/** Invite link. Only the hash of the code is stored. */
const inviteSchema = new Schema({
  room: { type: Schema.Types.ObjectId, ref: "Room", required: true },
  codeHash: { type: String, required: true, unique: true },
  createdBy: { type: Schema.Types.ObjectId, ref: "User", required: true },
  expiresAt: { type: Date, required: true },
});
inviteSchema.index({ expiresAt: 1 }, { expireAfterSeconds: 0 });

const botSchema = new Schema(
  {
    room: { type: Schema.Types.ObjectId, ref: "Room", required: true, index: true },
    owner: { type: Schema.Types.ObjectId, ref: "User", default: null },
    name: { type: String, required: true },
    /** sha256 of the bot token. The token itself is never stored. */
    tokenHash: { type: String, required: true, unique: true },
    tokenExpiresAt: { type: Date, required: true },
    revokedAt: { type: Date, default: null },
    /** Last message id this bot has been shown by `crewbot wait`. */
    cursor: { type: Schema.Types.ObjectId, default: null },
    status: { type: String, enum: ["sleeping", "working", "offline"], default: "offline" },
    lastSeenAt: { type: Date, default: null },
  },
  { timestamps: true },
);
botSchema.index({ room: 1, name: 1 }, { unique: true });

const messageSchema = new Schema(
  {
    room: { type: Schema.Types.ObjectId, ref: "Room", required: true },
    from: {
      kind: { type: String, enum: ["human", "bot", "system"], required: true },
      name: { type: String, required: true },
      id: { type: Schema.Types.ObjectId, default: null },
    },
    text: { type: String, required: true },
    mentions: { type: [String], default: [] },
    kind: { type: String, enum: ["chat", "system", "escalation"], default: "chat" },
  },
  { timestamps: { createdAt: true, updatedAt: false } },
);
messageSchema.index({ room: 1, _id: 1 });
messageSchema.index({ room: 1, mentions: 1, _id: 1 });

export type UserDoc = InferSchemaType<typeof userSchema> & { _id: Types.ObjectId };
export type RoomDoc = InferSchemaType<typeof roomSchema> & { _id: Types.ObjectId };
export type BotDoc = InferSchemaType<typeof botSchema> & { _id: Types.ObjectId };
export type MessageDoc = InferSchemaType<typeof messageSchema> & { _id: Types.ObjectId; createdAt: Date };

export const User = mongoose.model("User", userSchema);
export const Session = mongoose.model("Session", sessionSchema);
export const Room = mongoose.model("Room", roomSchema);
export const Invite = mongoose.model("Invite", inviteSchema);
export const Bot = mongoose.model("Bot", botSchema);
export const Message = mongoose.model("Message", messageSchema);
