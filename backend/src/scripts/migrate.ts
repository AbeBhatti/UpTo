/**
 * Runs `prisma migrate deploy` or `prisma migrate status` against the session
 * pooler (WO-11):
 *
 *   npm run db:migrate -w backend     # apply pending migrations
 *   npm run db:status -w backend      # read-only check
 *
 * The app's DATABASE_URL is Supabase's transaction pooler (port 6543), which
 * cannot run migrations. They need the session pooler (port 5432), given as
 * DIRECT_URL. Until schema.prisma declares `directUrl = env("DIRECT_URL")`
 * (a shared-file change), this hands DIRECT_URL to Prisma as DATABASE_URL.
 *
 * Only these two subcommands, on purpose. reset, diff, push and dev can wipe
 * the shared database and are not reachable from here.
 */

import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { isTransactionPooler } from "../dbUrl.js";

try {
  process.loadEnvFile(new URL("../../../.env", import.meta.url));
} catch (error) {
  if (typeof error !== "object" || error === null || !("code" in error) || error.code !== "ENOENT") throw error;
}

const ALLOWED = new Set(["deploy", "status"]);
const subcommand = process.argv[2] ?? "";
if (!ALLOWED.has(subcommand)) {
  console.error(`Usage: migrate.ts deploy|status (got "${subcommand}"). Nothing else is allowed from here.`);
  process.exit(2);
}

const direct = process.env.DIRECT_URL?.trim();
const app = process.env.DATABASE_URL?.trim();
let url: string;
if (direct) {
  if (isTransactionPooler(direct)) {
    console.error("DIRECT_URL points at the transaction pooler (port 6543). Migrations need the session pooler, port 5432.");
    process.exit(2);
  }
  url = direct;
} else if (app && !isTransactionPooler(app)) {
  // One URL, already the session pooler (the setup before WO-11): use it.
  url = app;
} else {
  console.error(
    app
      ? "DATABASE_URL is the transaction pooler, which cannot run migrations. Set DIRECT_URL to the session pooler URL (port 5432)."
      : "Set DIRECT_URL (the session pooler URL, port 5432) first.",
  );
  process.exit(2);
}

const schema = fileURLToPath(new URL("../../prisma/schema.prisma", import.meta.url));
const result = spawnSync("npx", ["prisma", "migrate", subcommand, "--schema", schema], {
  stdio: "inherit",
  env: { ...process.env, DATABASE_URL: url },
});
process.exit(result.status ?? 1);
