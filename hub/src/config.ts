import { z } from "zod";

const Env = z.object({
  NODE_ENV: z.string().default("development"),
  PORT: z.coerce.number().int().default(4000),
  MONGODB_URI: z.string().trim().default("mongodb://127.0.0.1:27018/crewbot"),
  /** Where the website is served from (the browser's origin). */
  PUBLIC_URL: z.string().trim().pipe(z.url()).default("http://localhost:5173"),
  /** Where bots and browser websockets reach the hub directly. */
  HUB_PUBLIC_URL: z.string().trim().pipe(z.url()).default("http://localhost:4000"),
  // Trimmed: dashboards make it easy to paste a trailing space or newline, which breaks the login.
  GITHUB_CLIENT_ID: z.string().trim().default(""),
  GITHUB_CLIENT_SECRET: z.string().trim().default(""),
  /** Dev only: allow `/api/auth/dev-login?login=x` without GitHub. Ignored in production. */
  DEV_LOGIN: z.enum(["0", "1"]).default("0"),
});

export type Config = z.infer<typeof Env> & {
  isProd: boolean;
  devLogin: boolean;
  githubEnabled: boolean;
};

export function loadConfig(env: NodeJS.ProcessEnv = process.env): Config {
  const c = Env.parse(env);
  const isProd = c.NODE_ENV === "production";
  if (isProd) {
    if (c.MONGODB_URI.includes("127.0.0.1")) throw new Error("MONGODB_URI must be set in production");
    if (!c.PUBLIC_URL.startsWith("https://")) throw new Error("PUBLIC_URL must be https in production");
    if (!c.HUB_PUBLIC_URL.startsWith("https://")) throw new Error("HUB_PUBLIC_URL must be https in production");
    if (!c.GITHUB_CLIENT_ID || !c.GITHUB_CLIENT_SECRET) throw new Error("GitHub OAuth must be configured in production");
  }
  return {
    ...c,
    isProd,
    devLogin: !isProd && c.DEV_LOGIN === "1",
    githubEnabled: !!(c.GITHUB_CLIENT_ID && c.GITHUB_CLIENT_SECRET),
  };
}
