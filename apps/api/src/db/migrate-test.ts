import postgres from "postgres";
import { runMigrations } from "./migrate.js";
import { requireIsolatedTestDatabaseUrl } from "./test-database-url.js";

const rawUrl = process.env.TEST_DATABASE_URL;
if (!rawUrl) {
  throw new Error("TEST_DATABASE_URL is required; expected the dedicated local postgres-test service");
}
const databaseUrl = requireIsolatedTestDatabaseUrl(rawUrl);
const verifier = postgres(databaseUrl, { max: 1, connect_timeout: 5 });
try {
  const [identity] = await verifier<{ database: string; role: string }[]>`
    SELECT current_database() AS database, current_user AS role
  `;
  if (identity?.database !== "bkp_ai_test" || identity.role !== "bkp_test") {
    throw new Error("Connected PostgreSQL identity does not match the dedicated BKP test database and role");
  }
  console.info("Verified isolated PostgreSQL target: database=bkp_ai_test, role=bkp_test, loopback port=55432");
} finally {
  await verifier.end();
}

await runMigrations(databaseUrl);
