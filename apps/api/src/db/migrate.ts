import { readdir, readFile } from "node:fs/promises";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
import postgres from "postgres";
import {
  migrationDirectory,
  migrationTable,
} from "../../drizzle.config.js";

export async function runMigrations(databaseUrl: string): Promise<void> {
  const client = postgres(databaseUrl);
  try {
    await client.unsafe(
      `CREATE TABLE IF NOT EXISTS "${migrationTable}" (
        name text PRIMARY KEY,
        applied_at timestamptz NOT NULL DEFAULT now()
      )`,
    );

    const migrationFiles = (await readdir(migrationDirectory))
      .filter((name) => /^\d+_.+\.sql$/.test(name))
      .sort();

    for (const name of migrationFiles) {
      const [existing] = await client`
        SELECT name FROM ${client(migrationTable)} WHERE name = ${name}
      `;
      if (existing) continue;

      const sql = await readFile(new URL(name, migrationDirectory), "utf8");
      const statements = sql
        .split(/--> statement-breakpoint/g)
        .map((statement) => statement.trim())
        .filter(Boolean);

      await client.begin(async (transaction) => {
        for (const statement of statements) await transaction.unsafe(statement);
        await transaction`
          INSERT INTO ${transaction(migrationTable)} (name) VALUES (${name})
        `;
      });
      console.info(`Applied database migration ${name}`);
    }
  } finally {
    await client.end();
  }
}

const isMain = process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href;
if (isMain) {
  const databaseUrl = process.env.DATABASE_URL;
  if (!databaseUrl) throw new Error("DATABASE_URL is required to run database migrations");
  await runMigrations(databaseUrl);
}
