import { z } from "zod";
import { startHub } from "./app.ts";

const env = z
  .object({
    PORT: z.coerce.number().int().default(4000),
    MONGODB_URI: z.string().default("mongodb://127.0.0.1:27018/crewbot"),
    NODE_ENV: z.string().default("development"),
  })
  .parse(process.env);

if (env.NODE_ENV === "production" && env.MONGODB_URI.includes("127.0.0.1")) {
  throw new Error("MONGODB_URI must be set in production");
}

const hub = await startHub({ mongoUri: env.MONGODB_URI, port: env.PORT });
console.log(`[hub] listening on http://localhost:${hub.port}`);

for (const sig of ["SIGINT", "SIGTERM"] as const) {
  process.on(sig, async () => {
    await hub.close();
    process.exit(0);
  });
}
