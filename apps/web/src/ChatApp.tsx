import { useEffect, useRef, useState } from "react";
import type {
  ChatMessage,
  ProviderCatalogEntry,
} from "@bkp-ai/shared";
import {
  createConversation,
  getConversationMessages,
  listProviders,
  streamMessage,
} from "./api";
import "./status.css";

const savedConversationKey = "bkp-ai.last-conversation";

function messageText(content: ChatMessage["content"]): string {
  if (typeof content === "string") {
    return content;
  }
  return content
    .map((part) => (part.type === "text" ? part.text : "[Image]"))
    .join("");
}

function ChatApp() {
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [input, setInput] = useState("");
  const [providers, setProviders] = useState<ProviderCatalogEntry[]>([]);
  const [providerId, setProviderId] = useState("mock");
  const [conversationId, setConversationId] = useState<string | null>(() =>
    window.localStorage.getItem(savedConversationKey),
  );
  const [isSending, setIsSending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const messageEndRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const controller = new AbortController();
    void listProviders()
      .then(({ providers: availableProviders }) => {
        setProviders(availableProviders);
        const selected = availableProviders.find(
          (entry) => entry.provider.id === providerId,
        );
        if (!selected && availableProviders[0]) {
          setProviderId(availableProviders[0].provider.id);
        }
      })
      .catch((cause: unknown) => {
        if (!controller.signal.aborted) {
          setError(cause instanceof Error ? cause.message : "Could not load providers.");
        }
      });

    if (conversationId) {
      void getConversationMessages(conversationId, controller.signal)
        .then(({ messages: history }) => setMessages(history))
        .catch((cause: unknown) => {
          if (!controller.signal.aborted) {
            setError(
              cause instanceof Error
                ? cause.message
                : "Could not load conversation history.",
            );
          }
        });
    }

    return () => controller.abort();
  }, []);

  useEffect(() => {
    messageEndRef.current?.scrollIntoView({ behavior: "smooth" });
  }, [messages]);

  async function sendMessage() {
    const content = input.trim();
    if (!content || isSending || !providers.length) {
      return;
    }

    const selectedProvider = providers.find(
      (entry) => entry.provider.id === providerId,
    );
    if (!selectedProvider) {
      setError("The selected provider is not available.");
      return;
    }

    setInput("");
    setError(null);
    setIsSending(true);

    const userMessageId = crypto.randomUUID();
    const draftAssistantId = crypto.randomUUID();
    setMessages((current) => [
      ...current,
      {
        id: userMessageId,
        conversationId: conversationId ?? "",
        role: "user",
        content,
        providerId: null,
        modelId: null,
        createdAt: new Date().toISOString(),
      },
    ]);

    try {
      let activeConversationId = conversationId;
      if (!activeConversationId) {
        const response = await createConversation();
        activeConversationId = response.conversation.id;
        setConversationId(activeConversationId);
        window.localStorage.setItem(savedConversationKey, activeConversationId);
      }

      const activeId = activeConversationId;
      setMessages((current) =>
        current.map((message) =>
          message.id === userMessageId
            ? { ...message, conversationId: activeId }
            : message,
        ),
      );

      let assistantStarted = false;
      await streamMessage(
        activeId,
        {
          content,
          providerId: selectedProvider.provider.id,
          modelId: selectedProvider.provider.defaultModelId,
        },
        (event) => {
          if (event.type === "delta") {
            setMessages((current) => {
              if (!assistantStarted) {
                assistantStarted = true;
                return [
                  ...current,
                  {
                    id: draftAssistantId,
                    conversationId: activeId,
                    role: "assistant",
                    content: event.text,
                    providerId: selectedProvider.provider.id,
                    modelId: selectedProvider.provider.defaultModelId,
                    createdAt: new Date().toISOString(),
                  },
                ];
              }
              return current.map((message) =>
                message.id === draftAssistantId
                  ? {
                      ...message,
                      content: `${messageText(message.content)}${event.text}`,
                    }
                  : message,
              );
            });
          } else if (event.type === "done") {
            setMessages((current) => {
              if (!assistantStarted) {
                assistantStarted = true;
                return [...current, event.message];
              }
              return current.map((message) =>
                message.id === draftAssistantId ? event.message : message,
              );
            });
          }
        },
      );
    } catch (cause) {
      setError(
        cause instanceof Error ? cause.message : "The message could not be sent.",
      );
    } finally {
      setIsSending(false);
    }
  }

  function startNewChat() {
    if (isSending) {
      return;
    }
    setMessages([]);
    setConversationId(null);
    setError(null);
    window.localStorage.removeItem(savedConversationKey);
  }

  return (
    <main className="app">
      <aside className="sidebar">
        <div className="brand">
          <span className="brand-icon">B</span>
          <span>BKP AI</span>
        </div>

        <button
          className="new-chat"
          onClick={startNewChat}
          disabled={isSending}
          type="button"
        >
          + New Chat
        </button>

        <div className="sidebar-footer">
          Independent AI. One workspace.
        </div>
      </aside>

      <section className="workspace">
        <header className="topbar">
          <div>
            <strong>BKP AI</strong>
            <span className="subtitle"> Intelligent Workspace</span>
          </div>

          <label className="provider-picker">
            <span className="visually-hidden">AI provider</span>
            <select
              aria-label="AI provider"
              value={providerId}
              onChange={(event) => setProviderId(event.target.value)}
              disabled={!providers.length || isSending}
            >
              {providers.length ? (
                providers.map(({ provider }) => (
                  <option key={provider.id} value={provider.id}>
                    {provider.displayName}
                  </option>
                ))
              ) : (
                <option value="mock">Connecting…</option>
              )}
            </select>
          </label>
        </header>

        {error && (
          <div className="error-banner" role="alert">
            {error}
          </div>
        )}

        <div className="chat-area" aria-live="polite">
          {messages.length === 0 ? (
            <div className="welcome">
              <div className="welcome-icon">B</div>
              <h1>Welcome to BKP AI</h1>
              <p>Multiple AI models. One intelligent workspace.</p>
              <span>Ask a question to begin your conversation.</span>
            </div>
          ) : (
            <div className="messages">
              {messages.map((message) => (
                <div
                  key={message.id}
                  className={`message ${message.role}`}
                >
                  <strong>
                    {message.role === "user" ? "You" : "BKP AI"}
                  </strong>
                  <p>{messageText(message.content)}</p>
                </div>
              ))}
              {isSending && <div className="sending-indicator">BKP AI is responding…</div>}
              <div ref={messageEndRef} />
            </div>
          )}
        </div>

        <form
          className="composer"
          onSubmit={(event) => {
            event.preventDefault();
            void sendMessage();
          }}
        >
          <textarea
            aria-label="Message BKP AI"
            value={input}
            onChange={(event) => setInput(event.target.value)}
            placeholder="Message BKP AI..."
            rows={2}
            disabled={isSending}
          />

          <button
            type="submit"
            disabled={!input.trim() || isSending || !providers.length}
          >
            {isSending ? "Sending…" : "Send"}
          </button>
        </form>

        <footer className="disclaimer">
          BKP AI prototype · Mock provider · No API key required
        </footer>
      </section>
    </main>
  );
}

export default ChatApp;
