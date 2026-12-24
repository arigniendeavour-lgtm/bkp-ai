import type {
  ModelDescriptor,
  NormalizedMessage,
  ProviderDescriptor,
} from "@bkp-ai/shared";
import type {
  NormalizedChatRequest,
  ProviderAdapter,
  ProviderStreamEvent,
} from "@bkp-ai/ai-core";

function getMessageText(message: NormalizedMessage): string {
  if (typeof message.content === "string") {
    return message.content;
  }

  return message.content
    .filter((part) => part.type === "text")
    .map((part) => part.text)
    .join("");
}

const model: ModelDescriptor = {
  id: "mock-echo",
  providerId: "mock",
  displayName: "Mock Echo",
  capabilities: { streaming: true },
};

const descriptor: ProviderDescriptor = {
  id: "mock",
  displayName: "BKP Auto · Mock",
  kind: "mock",
  description: "Deterministic local mock provider; no API key or external request required.",
  defaultModelId: model.id,
  capabilities: { streaming: true },
};

export class MockProvider implements ProviderAdapter {
  readonly descriptor = descriptor;

  constructor(private readonly chunkDelayMs = 12) {}

  async listModels(): Promise<readonly ModelDescriptor[]> {
    return [model];
  }

  async *streamChat(
    request: NormalizedChatRequest,
    signal?: AbortSignal,
  ): AsyncIterable<ProviderStreamEvent> {
    const lastUserMessage = [...request.messages]
      .reverse()
      .find((message) => message.role === "user");
    const response = lastUserMessage
      ? `Mock AI response: ${getMessageText(lastUserMessage)}`
      : "Send a message to begin.";

    for (const text of response.match(/\S+\s*/g) ?? []) {
      signal?.throwIfAborted();
      if (this.chunkDelayMs > 0) {
        await new Promise((resolve) => setTimeout(resolve, this.chunkDelayMs));
      }
      yield { type: "text_delta", text };
    }

    yield { type: "finish", reason: "stop" };
  }
}
