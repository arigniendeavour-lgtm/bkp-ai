import type { ConversationStore } from "./conversation-store.js";
import { MemoryConversationStore } from "./memory-store.js";
import { connectPostgresStore } from "./postgres-store.js";

export interface StoreConfiguration {
  store: ConversationStore;
  driver: "memory" | "postgres";
  close: () => Promise<void>;
}

export async function createStoreFromEnvironment(): Promise<StoreConfiguration> {
  const driver =
    process.env.STORAGE_DRIVER ??
    (process.env.DATABASE_URL ? "postgres" : "memory");

  if (driver === "postgres") {
    if (!process.env.DATABASE_URL) {
      throw new Error("DATABASE_URL is required when STORAGE_DRIVER=postgres");
    }
    const connection = await connectPostgresStore(process.env.DATABASE_URL);
    return {
      store: connection.store,
      driver,
      close: connection.close,
    };
  }

  if (driver !== "memory") {
    throw new Error(`Unsupported STORAGE_DRIVER "${driver}"`);
  }

  if (process.env.NODE_ENV === "production") {
    throw new Error("Production requires STORAGE_DRIVER=postgres");
  }

  return {
    store: new MemoryConversationStore(),
    driver,
    close: async () => {},
  };
}
