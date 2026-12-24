import type {
  ChatMessage,
  ChatStreamEvent,
  ConversationHistoryResponse,
  CreateConversationResponse,
  ListProvidersResponse,
  SendMessageRequest,
} from "@bkp-ai/shared";

const apiBaseUrl = import.meta.env.VITE_API_BASE_URL ?? "/api/v1";

async function getError(response: Response): Promise<Error> {
  try {
    const body: { error?: string } = await response.json();
    return new Error(body.error ?? `Request failed (${response.status})`);
  } catch {
    return new Error(`Request failed (${response.status})`);
  }
}

export async function listProviders(): Promise<ListProvidersResponse> {
  const response = await fetch(`${apiBaseUrl}/providers`);
  if (!response.ok) {
    throw await getError(response);
  }
  return response.json() as Promise<ListProvidersResponse>;
}

export async function createConversation(): Promise<CreateConversationResponse> {
  const response = await fetch(`${apiBaseUrl}/conversations`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({}),
  });
  if (!response.ok) {
    throw await getError(response);
  }
  return response.json() as Promise<CreateConversationResponse>;
}

export async function getConversationMessages(
  conversationId: string,
  signal?: AbortSignal,
): Promise<ConversationHistoryResponse> {
  const response = await fetch(
    `${apiBaseUrl}/conversations/${encodeURIComponent(conversationId)}/messages`,
    { signal },
  );
  if (!response.ok) {
    throw await getError(response);
  }
  return response.json() as Promise<ConversationHistoryResponse>;
}

export async function streamMessage(
  conversationId: string,
  message: SendMessageRequest,
  onEvent: (event: ChatStreamEvent) => void,
  signal?: AbortSignal,
): Promise<void> {
  const response = await fetch(
    `${apiBaseUrl}/conversations/${encodeURIComponent(conversationId)}/messages`,
    {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Accept: "text/event-stream",
      },
      body: JSON.stringify(message),
      signal,
    },
  );
  if (!response.ok) {
    throw await getError(response);
  }
  if (!response.body) {
    throw new Error("Streaming is not supported by this browser.");
  }

  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";
  let completed = false;

  const dispatchFrame = (frame: string) => {
    const data = frame
      .split(/\r?\n/)
      .find((line) => line.startsWith("data: "))
      ?.slice("data: ".length);
    if (!data) {
      return;
    }

    const event = JSON.parse(data) as ChatStreamEvent;
    if (event.type === "error") {
      throw new Error(event.message);
    }
    if (event.type === "done") {
      completed = true;
    }
    onEvent(event);
  };

  try {
    while (true) {
      const { done, value } = await reader.read();
      buffer += decoder.decode(value, { stream: !done });
      const frames = buffer.split(/\r?\n\r?\n/);
      buffer = frames.pop() ?? "";
      for (const frame of frames) {
        dispatchFrame(frame);
      }
      if (done) {
        break;
      }
    }
    if (buffer.trim()) {
      dispatchFrame(buffer);
    }
  } finally {
    reader.releaseLock();
  }

  if (!completed) {
    throw new Error("The AI response stream ended unexpectedly.");
  }
}

export type { ChatMessage };
