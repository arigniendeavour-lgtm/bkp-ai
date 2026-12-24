import type {
  ModelDescriptor,
  NormalizedMessage,
  ProviderDescriptor,
} from "@bkp-ai/shared";

export interface NormalizedChatRequest {
  modelId: string;
  messages: NormalizedMessage[];
  options?: {
    temperature?: number;
    maxOutputTokens?: number;
  };
  providerOptions?: Readonly<Record<string, unknown>>;
}

export type ProviderStreamEvent =
  | { type: "text_delta"; text: string }
  | {
      type: "usage";
      inputTokens?: number;
      outputTokens?: number;
      totalTokens?: number;
    }
  | { type: "finish"; reason: "stop" | "length" | "tool_calls" | "other" };

export interface ProviderAdapter {
  readonly descriptor: ProviderDescriptor;
  listModels(): Promise<readonly ModelDescriptor[]>;
  streamChat(
    request: NormalizedChatRequest,
    signal?: AbortSignal,
  ): AsyncIterable<ProviderStreamEvent>;
}

export class ProviderRegistry {
  private readonly adapters = new Map<string, ProviderAdapter>();

  register(adapter: ProviderAdapter): this {
    if (this.adapters.has(adapter.descriptor.id)) {
      throw new Error(`Provider "${adapter.descriptor.id}" is already registered`);
    }

    this.adapters.set(adapter.descriptor.id, adapter);
    return this;
  }

  get(providerId: string): ProviderAdapter | undefined {
    return this.adapters.get(providerId);
  }

  async listCatalog(): Promise<
    Array<{ provider: ProviderDescriptor; models: ModelDescriptor[] }>
  > {
    return Promise.all(
      [...this.adapters.values()].map(async (adapter) => ({
        provider: adapter.descriptor,
        models: [...(await adapter.listModels())],
      })),
    );
  }
}
