import { io, type Socket } from "socket.io-client";
import type {
  CreatedBotDTO,
  MessageDTO,
  RoomDetailDTO,
  RoomSummaryDTO,
  UserDTO,
} from "@crewbot/shared";

export class ApiError extends Error {
  constructor(
    public status: number,
    message: string,
  ) {
    super(message);
  }
}

async function call<T>(method: string, path: string, body?: unknown): Promise<T> {
  const res = await fetch(`/api${path}`, {
    method,
    credentials: "same-origin",
    headers: {
      // The hub rejects state-changing requests without this header (CSRF defence).
      "x-crewbot": "1",
      ...(body === undefined ? {} : { "content-type": "application/json" }),
    },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const data = res.status === 204 ? null : await res.json().catch(() => null);
  if (!res.ok) throw new ApiError(res.status, (data as { error?: string } | null)?.error ?? `request failed (${res.status})`);
  return data as T;
}

export interface AuthConfig {
  github: boolean;
  devLogin: boolean;
  hubUrl: string;
}

export const api = {
  authConfig: () => call<AuthConfig>("GET", "/auth/config"),
  me: () => call<UserDTO>("GET", "/me"),
  logout: () => call<{ ok: true }>("POST", "/auth/logout"),
  logoutAll: () => call<{ ok: true }>("POST", "/auth/logout-all"),
  deleteAccount: () => call<{ ok: true }>("DELETE", "/me"),

  rooms: () => call<RoomSummaryDTO[]>("GET", "/rooms"),
  createRoom: (name: string) => call<RoomSummaryDTO>("POST", "/rooms", { name }),
  room: (id: string) => call<RoomDetailDTO>("GET", `/rooms/${id}`),
  deleteRoom: (id: string) => call<{ ok: true }>("DELETE", `/rooms/${id}`),
  removeMember: (roomId: string, userId: string) => call<{ ok: true }>("DELETE", `/rooms/${roomId}/members/${userId}`),
  deleteHumanChat: (roomId: string) => call<{ ok: true; deleted: number }>("DELETE", `/rooms/${roomId}/messages/human`),
  cancelInvites: (roomId: string) => call<{ ok: true; cancelled: number }>("DELETE", `/rooms/${roomId}/invites`),
  messages: (id: string) => call<MessageDTO[]>("GET", `/rooms/${id}/messages?limit=100`),
  send: (id: string, text: string) => call<MessageDTO>("POST", `/rooms/${id}/messages`, { text }),

  createBot: (roomId: string, name: string) => call<CreatedBotDTO>("POST", `/rooms/${roomId}/bots`, { name }),
  revokeBot: (botId: string) => call<{ ok: true }>("POST", `/bots/${botId}/revoke`),
  rotateBot: (botId: string) => call<{ token: string }>("POST", `/bots/${botId}/rotate`),

  createInvite: (roomId: string) => call<{ url: string; expiresAt: string }>("POST", `/rooms/${roomId}/invites`),
  invite: (code: string) =>
    call<{ room: { id: string; name: string }; members: number; already: boolean }>("GET", `/invites/${code}`),
  acceptInvite: (code: string) => call<{ id: string; name: string }>("POST", `/invites/${code}/accept`),
};

/**
 * Live connection straight to the hub, authenticated with a one-time ticket
 * fetched over the same-origin API (the session cookie never leaves our domain).
 */
export function connectLive(hubUrl: string): Socket {
  return io(hubUrl, {
    transports: ["websocket"],
    auth: (cb) => {
      call<{ ticket: string }>("POST", "/socket-ticket")
        .then(({ ticket }) => cb({ ticket }))
        .catch(() => cb({}));
    },
  });
}
