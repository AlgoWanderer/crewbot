import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join, parse } from "node:path";

/** Per-folder link file. Holds NO secrets: safe to commit or share. */
export const PROJECT_FILE = ".crewbot.json";

export interface ProjectLink {
  hub: string;
  botId: string;
  bot: string;
  room: { id: string; name: string };
}

function configDir(): string {
  if (process.env.CREWBOT_CONFIG_DIR) return process.env.CREWBOT_CONFIG_DIR;
  if (process.platform === "win32" && process.env.APPDATA) return join(process.env.APPDATA, "crewbot");
  return join(process.env.XDG_CONFIG_HOME ?? join(homedir(), ".config"), "crewbot");
}

/** Tokens live in the user's config folder, never inside a repo. */
const credentialsPath = () => join(configDir(), "credentials.json");

type Credentials = Record<string, { token: string; hub: string }>;

function readCredentials(): Credentials {
  try {
    return JSON.parse(readFileSync(credentialsPath(), "utf8")) as Credentials;
  } catch {
    return {};
  }
}

export function saveToken(botId: string, hub: string, token: string) {
  const creds = readCredentials();
  creds[botId] = { token, hub };
  mkdirSync(configDir(), { recursive: true, mode: 0o700 });
  writeFileSync(credentialsPath(), JSON.stringify(creds, null, 2), { mode: 0o600 });
}

/** The saved token and the hub it was issued for. */
export function loadCredential(botId: string): { token: string; hub: string } | null {
  return readCredentials()[botId] ?? null;
}

/** Find .crewbot.json in the current folder or any parent. */
export function findProject(start = process.cwd()): { link: ProjectLink; path: string } | null {
  let dir = start;
  const root = parse(dir).root;
  for (;;) {
    const p = join(dir, PROJECT_FILE);
    if (existsSync(p)) return { link: JSON.parse(readFileSync(p, "utf8")) as ProjectLink, path: p };
    if (dir === root) return null;
    dir = dirname(dir);
  }
}

export function writeProject(link: ProjectLink, dir = process.cwd()) {
  writeFileSync(join(dir, PROJECT_FILE), JSON.stringify(link, null, 2) + "\n");
}
