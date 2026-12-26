import { ProviderRegistry } from "@bkp-ai/ai-core";
import { MockProvider } from "./mock-provider.js";
import { AnthropicProvider, CloudflareWorkersAIProvider, GeminiProvider, GroqProvider, OpenAIProvider, OpenRouterProvider } from "./http-providers.js";

export { AnthropicProvider, CloudflareWorkersAIProvider, GeminiProvider, GroqProvider, MockProvider, OpenAIProvider, OpenRouterProvider };

export function createDefaultProviderRegistry(environment: NodeJS.ProcessEnv = process.env): ProviderRegistry {
  const registry = new ProviderRegistry();
  if (environment.NODE_ENV !== "production") {
    registry.register(new MockProvider());
  }
  return registry
    .register(new OpenAIProvider(environment.OPENAI_API_KEY))
    .register(new AnthropicProvider(environment.ANTHROPIC_API_KEY))
    .register(new GeminiProvider(environment.GEMINI_API_KEY, environment.GEMINI_MODEL))
    .register(new GroqProvider(environment.GROQ_API_KEY, environment.GROQ_MODEL))
    .register(new CloudflareWorkersAIProvider(environment.CLOUDFLARE_API_TOKEN, environment.CLOUDFLARE_ACCOUNT_ID, environment.CLOUDFLARE_WORKERS_AI_MODELS ?? environment.CLOUDFLARE_WORKERS_AI_MODEL))
    .register(new OpenRouterProvider(environment.OPENROUTER_API_KEY, environment.OPENROUTER_MODEL));
}
