/**
 * Fail closed unless PostgreSQL integration work targets the dedicated local
 * test service defined by docker-compose.yml. Do not loosen this for shared or
 * remote databases; update the isolated service and this check together.
 */
export function requireIsolatedTestDatabaseUrl(value: string): string {
  let parsed: URL;
  try {
    parsed = new URL(value);
  } catch {
    throw new Error("TEST_DATABASE_URL must be a valid PostgreSQL URL for the isolated local test service");
  }
  const isPostgres = parsed.protocol === "postgres:" || parsed.protocol === "postgresql:";
  const isLoopback = parsed.hostname === "127.0.0.1" || parsed.hostname === "localhost" || parsed.hostname === "[::1]";
  const database = decodeURIComponent(parsed.pathname.slice(1));
  if (!isPostgres || !isLoopback || parsed.port !== "55432" || parsed.username !== "bkp_test" || database !== "bkp_ai_test") {
    throw new Error("TEST_DATABASE_URL must target bkp_test@127.0.0.1:55432/bkp_ai_test from the isolated postgres-test service");
  }
  return value;
}
