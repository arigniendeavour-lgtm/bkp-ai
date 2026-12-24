import { ProviderRegistry } from "@bkp-ai/ai-core";
import { MockProvider } from "./mock-provider.js";

export { MockProvider };

export function createDefaultProviderRegistry(): ProviderRegistry {
  return new ProviderRegistry().register(new MockProvider());
}
