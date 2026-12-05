import { existsSync } from "node:fs";
import { loadConfig } from "./config.ts";
import { startHub } from "./app.ts";

// Local secrets live in hub/.env (gitignored). In production they come from Render env vars.
if (existsSync(".env")) process.loadEnvFile(".env");
const cfg = loadConfig();
const hub = await startHub(cfg);
console.log(`[hub] listening on http://localhost:${hub.port}  (website: ${cfg.PUBLIC_URL})`);
if (!cfg.githubEnabled) console.log("[hub] GitHub login is not configured (set GITHUB_CLIENT_ID / GITHUB_CLIENT_SECRET)");
if (cfg.devLogin) console.log("[hub] DEV_LOGIN is on: /api/auth/dev-login works from this machine only");

for (const sig of ["SIGINT", "SIGTERM"] as const) {
  process.on(sig, async () => {
    await hub.close();
    process.exit(0);
  });
}
