/**
 * Local MongoDB for development (no install needed). Data persists in hub/.data/db.
 * Production uses MongoDB Atlas via MONGODB_URI.
 */
import { mkdirSync } from "node:fs";
import { MongoMemoryServer } from "mongodb-memory-server";

const dbPath = new URL("../.data/db", import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, "$1");
mkdirSync(dbPath, { recursive: true });

const server = await MongoMemoryServer.create({
  instance: { port: 27018, dbPath, storageEngine: "wiredTiger", ip: "127.0.0.1" },
});
console.log(`[db] MongoDB running at ${server.getUri()}crewbot  (data: ${dbPath})`);
console.log("[db] Ctrl+C to stop");

for (const sig of ["SIGINT", "SIGTERM"] as const) {
  process.on(sig, async () => {
    await server.stop({ doCleanup: false });
    process.exit(0);
  });
}
