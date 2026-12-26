import { describe, expect, it } from "vitest";
import { requireIsolatedTestDatabaseUrl } from "../src/db/test-database-url.js";

describe("isolated PostgreSQL test target guard", () => {
  it("accepts only the dedicated loopback test database contract", () => {
    const url = "postgres://bkp_test:local-test-only@127.0.0.1:55432/bkp_ai_test";
    expect(requireIsolatedTestDatabaseUrl(url)).toBe(url);
    expect(requireIsolatedTestDatabaseUrl("postgresql://bkp_test:local-test-only@localhost:55432/bkp_ai_test")).toContain("bkp_ai_test");
  });

  it.each([
    "postgres://user:pass@db.example.com:5432/production",
    "postgres://user:pass@127.0.0.1:5432/bkp_ai_test",
    "postgres://other:pass@127.0.0.1:55432/bkp_ai_test",
    "postgres://bkp_test:pass@127.0.0.1:55432/bkp_ai",
    "not a database URL",
  ])("rejects a URL outside the isolated test contract", (url) => {
    expect(() => requireIsolatedTestDatabaseUrl(url)).toThrow("TEST_DATABASE_URL must");
  });
});
