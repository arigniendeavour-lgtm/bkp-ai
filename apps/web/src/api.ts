import type {
  ChatMessage,
  ChatStreamEvent,
  CouncilRun,
  KnowledgeEntity,
  KnowledgeRelationship,
  ConversationHistoryResponse,
  CreateConversationResponse,
  DecisionStatus,
  ListProvidersResponse,
  ProjectContinuity,
  ProjectContinuitySnapshot,
  ProjectContextPreview,
  ProjectMemory,
  ProjectMemoryStatus,
  ProjectDecision,
  ProjectSummary,
  ProviderUsage,
  SendMessageRequest,
} from "@bkp-ai/shared";

const apiBaseUrl = import.meta.env.VITE_API_BASE_URL ?? "/api/v1";

export interface AuthUser { id: string; email: string; emailVerified: boolean }

export interface CouncilModelSelection { providerId: string; modelId: string }

export interface GraphExtractionProposal {
  source: string;
  providerId: string;
  modelId: string;
  status: "proposed";
  entities: Array<{ name: string; entityType: string; description: string }>;
  relationships: Array<{ fromEntity: number; toEntity: number; relationshipType: string; description: string }>;
  usage?: ProviderUsage;
}

export async function extractProjectGraph(projectId: string, input: { content: string; source: string; providerId: string; modelId: string }): Promise<{ proposals: GraphExtractionProposal }> {
  const response = await fetch(`${apiBaseUrl}/projects/${encodeURIComponent(projectId)}/graph/extract`, {
    method: "POST",
    credentials: "include",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ ...input, externalSharingConsent: true }),
  });
  if (!response.ok) throw await getError(response, true);
  return response.json() as Promise<{ proposals: GraphExtractionProposal }>;
}

export async function listCouncilRuns(): Promise<{ runs: CouncilRun[] }> {
  const response = await fetch(`${apiBaseUrl}/council/runs`, { credentials: "include" });
  if (!response.ok) throw await getError(response, true);
  return response.json() as Promise<{ runs: CouncilRun[] }>;
}

export async function createCouncilRun(input: { question: string; participants: CouncilModelSelection[]; synthesis: CouncilModelSelection }): Promise<{ run: CouncilRun }> {
  const response = await fetch(`${apiBaseUrl}/council/runs`, { method: "POST", credentials: "include", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ ...input, externalSharingConsent: true }) });
  if (!response.ok) throw await getError(response, true);
  return response.json() as Promise<{ run: CouncilRun }>;
}

export async function getProjectKnowledgeGraph(projectId: string): Promise<{ entities: KnowledgeEntity[]; relationships: KnowledgeRelationship[] }> {
  const response = await fetch(`${apiBaseUrl}/projects/${encodeURIComponent(projectId)}/graph`, { credentials: "include" });
  if (!response.ok) throw await getError(response, true);
  return response.json() as Promise<{ entities: KnowledgeEntity[]; relationships: KnowledgeRelationship[] }>;
}

export async function createKnowledgeEntity(projectId: string, input: { name: string; entityType: string; description: string; source: string }): Promise<{ entity: KnowledgeEntity }> {
  const response = await fetch(`${apiBaseUrl}/projects/${encodeURIComponent(projectId)}/graph/entities`, { method: "POST", credentials: "include", headers: { "Content-Type": "application/json" }, body: JSON.stringify(input) });
  if (!response.ok) throw await getError(response, true);
  return response.json() as Promise<{ entity: KnowledgeEntity }>;
}

export async function createKnowledgeRelationship(projectId: string, input: { fromEntityId: string; toEntityId: string; relationshipType: string; description: string; source: string }): Promise<{ relationship: KnowledgeRelationship }> {
  const response = await fetch(`${apiBaseUrl}/projects/${encodeURIComponent(projectId)}/graph/relationships`, { method: "POST", credentials: "include", headers: { "Content-Type": "application/json" }, body: JSON.stringify(input) });
  if (!response.ok) throw await getError(response, true);
  return response.json() as Promise<{ relationship: KnowledgeRelationship }>;
}

export async function setGraphRecordStatus(projectId: string, kind: "entities" | "relationships", id: string, status: "confirmed" | "rejected"): Promise<void> {
  const response = await fetch(`${apiBaseUrl}/projects/${encodeURIComponent(projectId)}/graph/${kind}/${encodeURIComponent(id)}/status`, { method: "PUT", credentials: "include", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ status }) });
  if (!response.ok) throw await getError(response, true);
}

export async function deleteGraphRecord(projectId: string, kind: "entities" | "relationships", id: string): Promise<void> {
  const response = await fetch(`${apiBaseUrl}/projects/${encodeURIComponent(projectId)}/graph/${kind}/${encodeURIComponent(id)}`, { method: "DELETE", credentials: "include" });
  if (!response.ok) throw await getError(response, true);
}

export async function getCurrentUser(): Promise<{ user: AuthUser | null }> {
  const response = await fetch(`${apiBaseUrl}/auth/me`, { credentials: "include" });
  if (response.status === 401) return { user: null };
  if (!response.ok) throw await getError(response);
  return response.json() as Promise<{ user: AuthUser | null }>;
}

export async function authenticate(path: "login" | "register", email: string, password: string): Promise<{ user: AuthUser; message?: string }> {
  const response = await fetch(`${apiBaseUrl}/auth/${path}`, {
    method: "POST",
    credentials: "include",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ email, password }),
  });
  if (!response.ok) throw await getError(response);
  return response.json() as Promise<{ user: AuthUser; message?: string }>;
}

async function authPost<T>(path: string, body: unknown): Promise<T> {
  const response = await fetch(`${apiBaseUrl}/auth/${path}`, { method: "POST", credentials: "include", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
  if (!response.ok) throw await getError(response);
  return response.json() as Promise<T>;
}

export async function resendVerification(email: string): Promise<{ message: string }> { return authPost("verification/resend", { email }); }
export async function requestPasswordReset(email: string): Promise<{ message: string }> { return authPost("password/forgot", { email }); }
export async function resetPassword(token: string, password: string): Promise<{ message: string }> { return authPost("password/reset", { token, password }); }
export async function verifyEmail(token: string): Promise<{ verified: boolean; message: string }> { return authPost("verify-email", { token }); }

export async function logout(): Promise<void> {
  const response = await fetch(`${apiBaseUrl}/auth/logout`, { method: "POST", credentials: "include" });
  if (!response.ok) throw await getError(response);
}

async function getError(response: Response, protectedRequest = false): Promise<Error> {
  if (protectedRequest && response.status === 401) {
    window.dispatchEvent(new Event("bkp-session-expired"));
    return new Error("Your session expired. Sign in again to continue.");
  }
  try {
    const body: { error?: string } = await response.json();
    return new Error(body.error ?? `Request failed (${response.status})`);
  } catch {
    return new Error(`Request failed (${response.status})`);
  }
}

export async function listProviders(): Promise<ListProvidersResponse> {
  const response = await fetch(`${apiBaseUrl}/providers`, { credentials: "include" });
  if (!response.ok) {
    throw await getError(response, true);
  }
  return response.json() as Promise<ListProvidersResponse>;
}

export async function listProjects(): Promise<{ projects: ProjectSummary[] }> {
  const response = await fetch(`${apiBaseUrl}/projects`, { credentials: "include" });
  if (!response.ok) throw await getError(response, true);
  return response.json() as Promise<{ projects: ProjectSummary[] }>;
}

export async function createProject(name: string, description = ""): Promise<{ project: ProjectSummary }> {
  const response = await fetch(`${apiBaseUrl}/projects`, { method: "POST", credentials: "include", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ name, description }) });
  if (!response.ok) throw await getError(response, true);
  return response.json() as Promise<{ project: ProjectSummary }>;
}

export async function listProjectMemories(projectId: string, filters: { status?: ProjectMemoryStatus; query?: string } = {}): Promise<{ memories: ProjectMemory[] }> {
  const query = new URLSearchParams();
  if (filters.status) query.set("status", filters.status);
  if (filters.query?.trim()) query.set("q", filters.query.trim());
  const suffix = query.size ? `?${query.toString()}` : "";
  const response = await fetch(`${apiBaseUrl}/projects/${encodeURIComponent(projectId)}/memories${suffix}`, { credentials: "include" });
  if (!response.ok) throw await getError(response, true);
  return response.json() as Promise<{ memories: ProjectMemory[] }>;
}

export async function createProjectMemory(projectId: string, content: string, source: string, sourceConversationId?: string, status: "proposed" | "confirmed" = "confirmed", sensitivity: "general" | "sensitive" = "general"): Promise<{ memory: ProjectMemory }> {
  const response = await fetch(`${apiBaseUrl}/projects/${encodeURIComponent(projectId)}/memories`, { method: "POST", credentials: "include", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ content, source, sourceConversationId, status, sensitivity }) });
  if (!response.ok) throw await getError(response, true);
  return response.json() as Promise<{ memory: ProjectMemory }>;
}

export async function updateProjectMemory(projectId: string, memoryId: string, content: string): Promise<{ memory: ProjectMemory }> {
  const response = await fetch(`${apiBaseUrl}/projects/${encodeURIComponent(projectId)}/memories/${encodeURIComponent(memoryId)}`, { method: "PATCH", credentials: "include", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ content }) });
  if (!response.ok) throw await getError(response, true);
  return response.json() as Promise<{ memory: ProjectMemory }>;
}

export async function setProjectMemoryStatus(projectId: string, memoryId: string, status: ProjectMemoryStatus): Promise<{ memory: ProjectMemory }> {
  const response = await fetch(`${apiBaseUrl}/projects/${encodeURIComponent(projectId)}/memories/${encodeURIComponent(memoryId)}/status`, { method: "PUT", credentials: "include", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ status }) });
  if (!response.ok) throw await getError(response, true);
  return response.json() as Promise<{ memory: ProjectMemory }>;
}

export async function exportProjectMemories(projectId: string): Promise<void> {
  const response = await fetch(`${apiBaseUrl}/projects/${encodeURIComponent(projectId)}/memories/export`, { credentials: "include" });
  if (!response.ok) throw await getError(response, true);
  const blob = await response.blob();
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = `bkp-ai-project-memories-${projectId}.json`;
  link.click();
  URL.revokeObjectURL(url);
}

export interface NewDecisionRequest {
  statement: string;
  context: string;
  options: string[];
  selectedOption: string | null;
  reasoning: string;
  assumptions: string;
  risks: string;
  expectedConsequences: string;
  expectedReviewAt: string | null;
  sourceConversationId?: string;
  evidenceMemoryIds: string[];
  supersedesDecisionId?: string;
  sensitivity?: "general" | "sensitive";
}

export type DecisionUpdateRequest = Partial<Omit<NewDecisionRequest, "options" | "sourceConversationId" | "evidenceMemoryIds">>;

export async function listProjectDecisions(projectId: string): Promise<{ decisions: ProjectDecision[] }> {
  const response = await fetch(`${apiBaseUrl}/projects/${encodeURIComponent(projectId)}/decisions`, { credentials: "include" });
  if (!response.ok) throw await getError(response, true);
  return response.json() as Promise<{ decisions: ProjectDecision[] }>;
}

export async function createProjectDecision(projectId: string, decision: NewDecisionRequest): Promise<{ decision: ProjectDecision }> {
  const response = await fetch(`${apiBaseUrl}/projects/${encodeURIComponent(projectId)}/decisions`, { method: "POST", credentials: "include", headers: { "Content-Type": "application/json" }, body: JSON.stringify(decision) });
  if (!response.ok) throw await getError(response, true);
  return response.json() as Promise<{ decision: ProjectDecision }>;
}

export async function updateProjectDecision(projectId: string, decisionId: string, update: DecisionUpdateRequest): Promise<{ decision: ProjectDecision }> {
  const response = await fetch(`${apiBaseUrl}/projects/${encodeURIComponent(projectId)}/decisions/${encodeURIComponent(decisionId)}`, { method: "PATCH", credentials: "include", headers: { "Content-Type": "application/json" }, body: JSON.stringify(update) });
  if (!response.ok) throw await getError(response, true);
  return response.json() as Promise<{ decision: ProjectDecision }>;
}

export async function setProjectDecisionStatus(projectId: string, decisionId: string, status: DecisionStatus): Promise<{ decision: ProjectDecision }> {
  const response = await fetch(`${apiBaseUrl}/projects/${encodeURIComponent(projectId)}/decisions/${encodeURIComponent(decisionId)}/status`, { method: "PUT", credentials: "include", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ status }) });
  if (!response.ok) throw await getError(response, true);
  return response.json() as Promise<{ decision: ProjectDecision }>;
}

export async function addProjectDecisionOutcome(projectId: string, decisionId: string, result: string, reviewNotes: string): Promise<{ outcome: ProjectDecision["outcomes"][number] }> {
  const response = await fetch(`${apiBaseUrl}/projects/${encodeURIComponent(projectId)}/decisions/${encodeURIComponent(decisionId)}/outcomes`, { method: "POST", credentials: "include", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ result, reviewNotes }) });
  if (!response.ok) throw await getError(response, true);
  return response.json() as Promise<{ outcome: ProjectDecision["outcomes"][number] }>;
}

export async function deleteProjectMemory(projectId: string, memoryId: string): Promise<void> {
  const response = await fetch(`${apiBaseUrl}/projects/${encodeURIComponent(projectId)}/memories/${encodeURIComponent(memoryId)}`, { method: "DELETE", credentials: "include" });
  if (!response.ok) throw await getError(response, true);
}

export async function getProjectContinuity(projectId: string): Promise<{ continuity: ProjectContinuity }> {
  const response = await fetch(`${apiBaseUrl}/projects/${encodeURIComponent(projectId)}/continuity`, { credentials: "include" });
  if (!response.ok) throw await getError(response, true);
  return response.json() as Promise<{ continuity: ProjectContinuity }>;
}

export async function listProjectContinuitySnapshots(projectId: string): Promise<{ snapshots: ProjectContinuitySnapshot[] }> {
  const response = await fetch(`${apiBaseUrl}/projects/${encodeURIComponent(projectId)}/continuity/snapshots`, { credentials: "include" });
  if (!response.ok) throw await getError(response, true);
  return response.json() as Promise<{ snapshots: ProjectContinuitySnapshot[] }>;
}

export async function saveProjectContinuity(projectId: string, content: string, sourceConversationId?: string): Promise<{ continuity: ProjectContinuity }> {
  const response = await fetch(`${apiBaseUrl}/projects/${encodeURIComponent(projectId)}/continuity`, { method: "PUT", credentials: "include", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ content, sourceConversationId }) });
  if (!response.ok) throw await getError(response, true);
  return response.json() as Promise<{ continuity: ProjectContinuity }>;
}

export async function createConversation(projectId?: string): Promise<CreateConversationResponse> {
  const response = await fetch(`${apiBaseUrl}/conversations`, {
    method: "POST",
    credentials: "include",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(projectId ? { projectId } : {}),
  });
  if (!response.ok) {
    throw await getError(response, true);
  }
  return response.json() as Promise<CreateConversationResponse>;
}

export async function previewConversationContext(conversationId: string, input: { content: string; providerId: string; modelId?: string; excludedItemIds?: string[]; includedSensitiveItemIds?: string[] }): Promise<{ contextPreview: ProjectContextPreview }> {
  const response = await fetch(`${apiBaseUrl}/conversations/${encodeURIComponent(conversationId)}/context-preview`, { method: "POST", credentials: "include", headers: { "Content-Type": "application/json" }, body: JSON.stringify(input) });
  if (!response.ok) throw await getError(response, true);
  return response.json() as Promise<{ contextPreview: ProjectContextPreview }>;
}

export async function exportProjectHandover(projectId: string): Promise<void> {
  const response = await fetch(`${apiBaseUrl}/projects/${encodeURIComponent(projectId)}/handover`, { credentials: "include" });
  if (!response.ok) throw await getError(response, true);
  const { markdown } = await response.json() as { markdown: string };
  const blob = new Blob([markdown], { type: "text/markdown;charset=utf-8" });
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = `bkp-ai-handover-${projectId}.md`;
  link.click();
  URL.revokeObjectURL(url);
}

export async function getConversationMessages(
  conversationId: string,
  signal?: AbortSignal,
): Promise<ConversationHistoryResponse> {
  const response = await fetch(
    `${apiBaseUrl}/conversations/${encodeURIComponent(conversationId)}/messages`,
    { signal, credentials: "include" },
  );
  if (!response.ok) {
    throw await getError(response, true);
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
      credentials: "include",
      headers: {
        "Content-Type": "application/json",
        Accept: "text/event-stream",
      },
      body: JSON.stringify(message),
      signal,
    },
  );
  if (!response.ok) {
    throw await getError(response, true);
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
