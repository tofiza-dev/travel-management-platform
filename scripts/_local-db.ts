/**
 * Env loader for DB test scripts. Import it FIRST (`import "./_local-db";`).
 *
 * Loads env in Next's "test" mode — `.env.test.local`, `.env.test`, `.env`
 * (never `.env.local`) — and then refuses to run unless MONGODB_URI points at
 * a MongoDB on this machine. `.env` holds the PRODUCTION cluster; tests must
 * never reach it. Put the local URI in `.env.test.local` (git-ignored):
 *
 *   MONGODB_URI=mongodb://127.0.0.1:27017/?replicaSet=rs0
 *   MONGODB_DB_NAME=tofiza_test
 *
 * Escape hatch for a deliberately remote, disposable database:
 * ALLOW_REMOTE_TEST_DB=1.
 */
import { loadEnvConfig } from "@next/env";

(process.env as Record<string, string>).NODE_ENV = "test";
loadEnvConfig(process.cwd(), false, { info: () => {}, error: console.error });

const LOCAL_HOSTS = new Set(["localhost", "127.0.0.1", "[::1]", "::1"]);

export function isLocalMongoUri(uri: string): boolean {
  const m = /^mongodb:\/\/(?:[^@/]*@)?([^/?]+)/.exec(uri.trim());
  if (!m) return false; // mongodb+srv:// is always remote
  return m[1].split(",").every((hostPort) => {
    const host = hostPort.startsWith("[") ? hostPort.slice(0, hostPort.indexOf("]") + 1) : hostPort.split(":")[0];
    return LOCAL_HOSTS.has(host.toLowerCase());
  });
}

const uri = process.env.MONGODB_URI ?? "";
if (!isLocalMongoUri(uri) && process.env.ALLOW_REMOTE_TEST_DB !== "1") {
  console.error(
    "\n  Refusing to run: MONGODB_URI is not a local MongoDB.\n" +
      "  Test scripts write and delete data. Create .env.test.local with\n" +
      "    MONGODB_URI=mongodb://127.0.0.1:27017/?replicaSet=rs0\n" +
      "    MONGODB_DB_NAME=tofiza_test\n" +
      "  (see scripts/_local-db.ts).\n",
  );
  process.exit(1);
}
