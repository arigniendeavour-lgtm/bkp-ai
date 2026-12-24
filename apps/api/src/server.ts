import { createDefaultProviderRegistry } from "@bkp-ai/providers";
import { buildServer } from "./app.js";
import { createStoreFromEnvironment } from "./store/create-store.js";

const port = Number(process.env.PORT ?? 3000);
const host = process.env.HOST ?? "127.0.0.1";
const { store, driver, close } = await createStoreFromEnvironment();
const app = await buildServer({
  store,
  providers: createDefaultProviderRegistry(),
});

app.addHook("onClose", close);

if (driver === "memory") {
  app.log.warn(
    "Using in-memory storage; conversations disappear when the API stops. Configure DATABASE_URL for PostgreSQL persistence.",
  );
}

try {
  await app.listen({ host, port });
} catch (error) {
  app.log.error(
    { errorName: error instanceof Error ? error.name : "UnknownError" },
    "API server failed to start",
  );
  await app.close();
  process.exitCode = 1;
}
