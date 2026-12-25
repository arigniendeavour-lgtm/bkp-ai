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

export interface ModelSelection {
  providerId: string;
  modelId: string;
  reason: string;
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
    Array<{ provider: ProviderDescriptor; models: ModelDescriptor[]; availability: { available: boolean; reason?: string } }>
  > {
    return Promise.all([...this.adapters.values()].map(async (adapter) => {
      try {
        const models = [...(await adapter.listModels())].map((model) => ({
          ...model,
          availability: model.availability ?? { available: true },
        }));
        const available = models.some((model) => model.availability?.available !== false);
        return {
          provider: { ...adapter.descriptor, availability: { available } },
          models,
          availability: { available, ...(!available ? { reason: "No available models" } : {}) },
        };
      } catch {
        const reason = "Provider catalog could not be loaded";
        return {
          provider: { ...adapter.descriptor, availability: { available: false, reason } },
          models: [],
          availability: { available: false, reason },
        };
      }
    }));
  }

  async selectAutoModel(messages: readonly NormalizedMessage[]): Promise<ModelSelection> {
    const catalog = await this.listCatalog();
    const available = catalog.flatMap(({ provider, models }) => models
      .filter((model) => model.availability?.available !== false)
      .map((model) => ({ provider, model })));
    if (available.length === 0) throw new Error("No models are currently available");

    const needsImages = messages.some((message) => Array.isArray(message.content)
      && message.content.some((part) => part.type === "image_url"));
    const selected = available.find(({ model, provider }) =>
      !needsImages || model.capabilities?.images || provider.capabilities.images,
    ) ?? available[0];
    const reason = needsImages
      ? (selected.model.capabilities?.images || selected.provider.capabilities.images
          ? "Selected an available model with image input support."
          : "No available model supports image input; selected the first available model.")
      : "Selected the first available model for this text conversation.";
    return { providerId: selected.provider.id, modelId: selected.model.id, reason };
  }
}
