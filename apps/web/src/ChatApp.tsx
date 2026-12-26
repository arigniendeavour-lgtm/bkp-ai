import { useCallback, useEffect, useRef, useState } from "react";
import type { FormEvent } from "react";
import type {
  ChatMessage,
  CouncilRun,
  KnowledgeEntity,
  KnowledgeRelationship,
  DecisionStatus,
  ProjectDecision,
  ProjectContextPreview,
  ProviderCatalogEntry,
  ProjectMemory,
  ProjectMemoryStatus,
  ProjectContinuitySnapshot,
  ProjectSummary,
} from "@bkp-ai/shared";
import {
  authenticate,
  resendVerification,
  requestPasswordReset,
  resetPassword as submitPasswordReset,
  verifyEmail,
  createCouncilRun,
  createProject,
  createProjectMemory,
  createConversation,
  createProjectDecision,
  createKnowledgeEntity,
  createKnowledgeRelationship,
  deleteGraphRecord,
  deleteProjectMemory,
  exportProjectMemories,
  exportProjectHandover,
  extractProjectGraph,
  previewConversationContext,
  addProjectDecisionOutcome,
  getCurrentUser,
  getConversationMessages,
  getProjectContinuity,
  listProjectContinuitySnapshots,
  getProjectKnowledgeGraph,
  listProjectMemories,
  listCouncilRuns,
  listProjectDecisions,
  listProjects,
  listProviders,
  logout,
  saveProjectContinuity,
  streamMessage,
  setProjectMemoryStatus,
  setProjectDecisionStatus,
  setGraphRecordStatus,
  updateProjectMemory,
  updateProjectDecision,
  type GraphExtractionProposal,
  type AuthUser,
} from "./api";
import "./status.css";

const savedConversationKey = "bkp-ai.last-conversation";

function clearUserLocalState(userId: string): void {
  const projectPrefix = `bkp-ai.project.${userId}`;
  const conversationPrefix = `${savedConversationKey}.${userId}`;
  for (let index = window.localStorage.length - 1; index >= 0; index -= 1) {
    const key = window.localStorage.key(index);
    if (key && (key === projectPrefix || key.startsWith(`${projectPrefix}.`) || key === conversationPrefix || key.startsWith(`${conversationPrefix}.`))) {
      window.localStorage.removeItem(key);
    }
  }
}

interface DecisionEditDraft {
  statement: string;
  context: string;
  selectedOption: string | null;
  reasoning: string;
  assumptions: string;
  risks: string;
  expectedConsequences: string;
  expectedReviewAt: string | null;
}

const decisionStatuses: DecisionStatus[] = ["proposed", "approved", "superseded", "reversed", "completed"];
const memoryStatuses: ProjectMemoryStatus[] = ["proposed", "confirmed", "disputed", "superseded", "expired", "archived", "rejected"];
const memoryTransitionOptions: Record<ProjectMemoryStatus, ProjectMemoryStatus[]> = {
  proposed: ["confirmed", "disputed", "archived", "rejected"],
  confirmed: ["disputed", "superseded", "expired", "archived", "rejected"],
  disputed: ["confirmed", "superseded", "expired", "archived", "rejected"],
  superseded: ["archived"],
  expired: ["confirmed", "archived"],
  archived: ["confirmed"],
  rejected: ["confirmed", "archived"],
};

function messageText(content: ChatMessage["content"]): string {
  if (typeof content === "string") {
    return content;
  }
  return content
    .map((part) => (part.type === "text" ? part.text : "[Image]"))
    .join("");
}

function decisionToDraft(decision: ProjectDecision): DecisionEditDraft {
  const reviewDate = decision.expectedReviewAt ? new Date(decision.expectedReviewAt) : null;
  const localReviewDate = reviewDate ? new Date(reviewDate.getTime() - reviewDate.getTimezoneOffset() * 60_000).toISOString().slice(0, 16) : null;
  return {
    statement: decision.statement,
    context: decision.context,
    selectedOption: decision.selectedOption,
    reasoning: decision.reasoning,
    assumptions: decision.assumptions,
    risks: decision.risks,
    expectedConsequences: decision.expectedConsequences,
    expectedReviewAt: localReviewDate,
  };
}

function ChatApp() {
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [input, setInput] = useState("");
  const [providers, setProviders] = useState<ProviderCatalogEntry[]>([]);
  const [projects, setProjects] = useState<ProjectSummary[]>([]);
  const [projectsLoaded, setProjectsLoaded] = useState(false);
  const [projectContextLoading, setProjectContextLoading] = useState(false);
  const [projectContextError, setProjectContextError] = useState<string | null>(null);
  const [projectActionInProgress, setProjectActionInProgress] = useState(false);
  const [success, setSuccess] = useState<string | null>(null);
  const [selectedProjectId, setSelectedProjectId] = useState("");
  const [projectMemories, setProjectMemories] = useState<ProjectMemory[]>([]);
  const [decisions, setDecisions] = useState<ProjectDecision[]>([]);
  const [graphEntities, setGraphEntities] = useState<KnowledgeEntity[]>([]);
  const [graphRelationships, setGraphRelationships] = useState<KnowledgeRelationship[]>([]);
  const [graphDraft, setGraphDraft] = useState({ name: "", entityType: "", description: "", source: "" });
  const [relationshipDraft, setRelationshipDraft] = useState({ fromEntityId: "", toEntityId: "", relationshipType: "", description: "", source: "" });
  const [graphError, setGraphError] = useState<string | null>(null);
  const [graphExtractionContent, setGraphExtractionContent] = useState("");
  const [graphExtractionSource, setGraphExtractionSource] = useState("User supplied source");
  const [graphExtractionSelection, setGraphExtractionSelection] = useState("");
  const [graphExtractionConsent, setGraphExtractionConsent] = useState(false);
  const [graphExtractionBusy, setGraphExtractionBusy] = useState(false);
  const [graphProposals, setGraphProposals] = useState<GraphExtractionProposal | null>(null);
  const [selectedGraphEntityIndexes, setSelectedGraphEntityIndexes] = useState<number[]>([]);
  const [selectedGraphRelationshipIndexes, setSelectedGraphRelationshipIndexes] = useState<number[]>([]);
  const [councilRuns, setCouncilRuns] = useState<CouncilRun[]>([]);
  const [councilQuestion, setCouncilQuestion] = useState("");
  const [councilParticipants, setCouncilParticipants] = useState<string[]>([]);
  const [councilSynthesis, setCouncilSynthesis] = useState("");
  const [councilConsent, setCouncilConsent] = useState(false);
  const [councilBusy, setCouncilBusy] = useState(false);
  const [councilError, setCouncilError] = useState<string | null>(null);
  const [decisionsLoading, setDecisionsLoading] = useState(false);
  const [decisionsError, setDecisionsError] = useState<string | null>(null);
  const [decisionDraft, setDecisionDraft] = useState({ statement: "", context: "", options: "", selectedOption: "", reasoning: "", assumptions: "", risks: "", expectedConsequences: "", expectedReviewAt: "", evidenceMemoryIds: [] as string[], supersedesDecisionId: "", sensitivity: "general" as "general" | "sensitive" });
  const [decisionEdits, setDecisionEdits] = useState<Record<string, DecisionEditDraft>>({});
  const [decisionOutcomeDrafts, setDecisionOutcomeDrafts] = useState<Record<string, { result: string; reviewNotes: string }>>({});
  const [memoryDraft, setMemoryDraft] = useState("");
  const [memorySource, setMemorySource] = useState("User supplied note");
  const [memoryInitialStatus, setMemoryInitialStatus] = useState<"proposed" | "confirmed">("proposed");
  const [memorySensitivity, setMemorySensitivity] = useState<"general" | "sensitive">("general");
  const [memorySearch, setMemorySearch] = useState("");
  const [memoryStatusFilter, setMemoryStatusFilter] = useState<"all" | ProjectMemoryStatus>("all");
  const [memoryEdits, setMemoryEdits] = useState<Record<string, string>>({});
  const [continuityDraft, setContinuityDraft] = useState("");
  const [continuityVersion, setContinuityVersion] = useState(1);
  const [continuitySnapshots, setContinuitySnapshots] = useState<ProjectContinuitySnapshot[]>([]);
  const [projectName, setProjectName] = useState("");
  const [projectObjective, setProjectObjective] = useState("");
  const [modelSelection, setModelSelection] = useState("auto");
  const [routingExplanation, setRoutingExplanation] = useState<string | null>(null);
  const [conversationId, setConversationId] = useState<string | null>(null);
  const [user, setUser] = useState<AuthUser | null>(null);
  const [authLoading, setAuthLoading] = useState(true);
  const [authMode, setAuthMode] = useState<"login" | "register" | "forgot" | "reset">("login");
  const [signedOut, setSignedOut] = useState(false);
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [resetToken, setResetToken] = useState("");
  const [authNotice, setAuthNotice] = useState<string | null>(null);
  const [isSending, setIsSending] = useState(false);
  const [contextPreviewBusy, setContextPreviewBusy] = useState(false);
  const [pendingContextPreview, setPendingContextPreview] = useState<{ content: string; preview: ProjectContextPreview; excludedItemIds: string[]; includedSensitiveItemIds: string[]; dirty: boolean; reviewed: boolean; selectionKey: string } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const messageEndRef = useRef<HTMLDivElement>(null);
  const visibleMemories = projectMemories.filter((memory) =>
    (memoryStatusFilter === "all" || memory.status === memoryStatusFilter)
    && (!memorySearch.trim() || `${memory.content} ${memory.source} ${memory.sources.map((source) => source.label).join(" ")}`.toLowerCase().includes(memorySearch.trim().toLowerCase())),
  );

  const processAuthHash = useCallback(() => {
    const hash = window.location.hash;
    const queryIndex = hash.indexOf("?");
    const params = new URLSearchParams(queryIndex >= 0 ? hash.slice(queryIndex + 1) : "");
    const token = params.get("token");
    if (hash.startsWith("#/reset-password") && token) {
      setAuthMode("reset");
      setResetToken(token);
      window.history.replaceState(null, "", window.location.pathname + window.location.search);
    } else if (hash.startsWith("#/verify-email") && token) {
      void verifyEmail(token)
        .then(({ message }) => setAuthNotice(message))
        .catch((cause: unknown) => setError(cause instanceof Error ? cause.message : "Verification link is invalid or expired."))
        .finally(() => window.history.replaceState(null, "", window.location.pathname + window.location.search));
    }
  }, []);

  useEffect(() => {
    processAuthHash();
    void getCurrentUser()
      .then(({ user: currentUser }) => setUser(currentUser))
      .catch((cause: unknown) => {
        setUser(null);
        setError(cause instanceof Error ? cause.message : "Could not connect to BKP AI.");
      })
      .finally(() => setAuthLoading(false));
  }, [processAuthHash]);

  useEffect(() => {
    window.addEventListener("hashchange", processAuthHash);
    return () => window.removeEventListener("hashchange", processAuthHash);
  }, [processAuthHash]);

  useEffect(() => {
    const onSessionExpired = () => {
      if (user) clearUserLocalState(user.id);
      setUser(null);
      setMessages([]);
      setConversationId(null);
      setProviders([]);
      setProjects([]);
      setCouncilRuns([]);
      setProjectsLoaded(false);
      setSelectedProjectId("");
      setProjectMemories([]);
      setDecisions([]);
      setGraphEntities([]);
      setGraphRelationships([]);
      setDecisionEdits({});
      setProjectContextError(null);
      setPendingContextPreview(null);
      setError("Your session expired. Sign in again to continue.");
    };
    window.addEventListener("bkp-session-expired", onSessionExpired);
    return () => window.removeEventListener("bkp-session-expired", onSessionExpired);
  }, [user]);

  useEffect(() => {
    if (!user) return;
    const controller = new AbortController();
    void listProviders()
      .then(({ providers: availableProviders }) => setProviders(availableProviders))
      .catch((cause: unknown) => {
        if (!controller.signal.aborted) {
          setError(cause instanceof Error ? cause.message : "Could not load providers.");
        }
      });
    void listProjects()
      .then(({ projects: availableProjects }) => {
        if (controller.signal.aborted) return;
        setProjects(availableProjects);
        setProjectsLoaded(true);
        const savedProjectId = window.localStorage.getItem(`bkp-ai.project.${user.id}`) ?? "";
        setSelectedProjectId(availableProjects.some((project) => project.id === savedProjectId) ? savedProjectId : "");
      })
      .catch((cause: unknown) => {
        if (!controller.signal.aborted) {
          setProjectsLoaded(true);
          setError(cause instanceof Error ? cause.message : "Could not load projects.");
        }
      });
    void listCouncilRuns()
      .then(({ runs }) => { if (!controller.signal.aborted) setCouncilRuns(runs); })
      .catch((cause: unknown) => { if (!controller.signal.aborted) setCouncilError(cause instanceof Error ? cause.message : "Could not load Council runs."); });

    return () => controller.abort();
  }, [user]);

  const councilModels = providers.flatMap(({ provider, models }) => models
    .filter((model) => model.availability?.available !== false)
    .map((model) => ({ key: `${provider.id}|${model.id}`, providerId: provider.id, providerName: provider.displayName, modelId: model.id, modelName: model.displayName })));

  async function submitCouncilRun(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!councilConsent || !councilQuestion.trim() || councilParticipants.length < 2 || !councilSynthesis) return;
    setCouncilBusy(true);
    setCouncilError(null);
    try {
      const selection = (key: string) => {
        const [providerId, ...rest] = key.split("|");
        return { providerId, modelId: rest.join("|") };
      };
      const { run } = await createCouncilRun({ question: councilQuestion.trim(), participants: councilParticipants.map(selection), synthesis: selection(councilSynthesis) });
      setCouncilRuns((current) => [run, ...current]);
      setCouncilQuestion("");
      setCouncilParticipants([]);
      setCouncilConsent(false);
      setSuccess("Council run saved with inspectable provider contributions.");
    } catch (cause) {
      setCouncilError(cause instanceof Error ? cause.message : "Council run failed.");
    } finally {
      setCouncilBusy(false);
    }
  }

  useEffect(() => {
    if (!user || !projectsLoaded || (selectedProjectId && !projects.some((project) => project.id === selectedProjectId))) return;
    const controller = new AbortController();
    const conversationKey = selectedProjectId
      ? `${savedConversationKey}.${user.id}.project.${selectedProjectId}`
      : `${savedConversationKey}.${user.id}`;
    const savedConversationId = window.localStorage.getItem(conversationKey);
    setConversationId(savedConversationId);
    setMessages([]);
    setProjectMemories([]);
    setDecisions([]);
    setGraphEntities([]);
    setGraphRelationships([]);
    setGraphError(null);
    setGraphProposals(null);
    setSelectedGraphEntityIndexes([]);
    setSelectedGraphRelationshipIndexes([]);
    setGraphExtractionConsent(false);
    setDecisionsLoading(Boolean(selectedProjectId));
    setDecisionsError(null);
    setMemoryEdits({});
    setContinuityDraft("");
    setContinuitySnapshots([]);
    setProjectContextError(null);
    setPendingContextPreview(null);
    setProjectContextLoading(Boolean(selectedProjectId));
    setSuccess(null);
    setRoutingExplanation(null);
    if (savedConversationId) {
      void getConversationMessages(savedConversationId, controller.signal)
        .then(({ messages: history }) => setMessages(history))
        .catch((cause: unknown) => {
          if (!controller.signal.aborted) setError(cause instanceof Error ? cause.message : "Could not load conversation history.");
        });
    }
    if (selectedProjectId) {
      void Promise.all([listProjectMemories(selectedProjectId), getProjectContinuity(selectedProjectId), listProjectContinuitySnapshots(selectedProjectId)])
        .then(([{ memories }, { continuity }, { snapshots }]) => {
          setProjectMemories(memories);
          setMemoryEdits(Object.fromEntries(memories.map((memory) => [memory.id, memory.content])));
          setContinuityDraft(continuity.content);
          setContinuityVersion(continuity.version);
          setContinuitySnapshots(snapshots);
        })
        .catch((cause: unknown) => {
          if (!controller.signal.aborted) setProjectContextError(cause instanceof Error ? cause.message : "Could not load project context.");
        })
        .finally(() => {
          if (!controller.signal.aborted) setProjectContextLoading(false);
        });
      void listProjectDecisions(selectedProjectId)
        .then(({ decisions: projectDecisions }) => {
          if (controller.signal.aborted) return;
          setDecisions(projectDecisions);
          setDecisionEdits(Object.fromEntries(projectDecisions.map((decision) => [decision.id, decisionToDraft(decision)])));
        })
        .catch((cause: unknown) => {
          if (!controller.signal.aborted) setDecisionsError(cause instanceof Error ? cause.message : "Could not load project decisions.");
        })
        .finally(() => {
          if (!controller.signal.aborted) setDecisionsLoading(false);
        });
      void getProjectKnowledgeGraph(selectedProjectId)
        .then((graph) => {
          if (controller.signal.aborted) return;
          setGraphEntities(graph.entities);
          setGraphRelationships(graph.relationships);
        })
        .catch((cause: unknown) => { if (!controller.signal.aborted) setGraphError(cause instanceof Error ? cause.message : "Could not load the project graph."); });
    }
    return () => controller.abort();
  }, [user, projectsLoaded, projects, selectedProjectId]);

  async function addGraphEntity(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!selectedProjectId) return;
    setProjectActionInProgress(true);
    try {
      const { entity } = await createKnowledgeEntity(selectedProjectId, graphDraft);
      setGraphEntities((current) => [...current, entity]);
      setGraphDraft({ name: "", entityType: "", description: "", source: "" });
      setSuccess("Sourced graph entity added.");
    } catch (cause) { setGraphError(cause instanceof Error ? cause.message : "Could not add graph entity."); }
    finally { setProjectActionInProgress(false); }
  }

  async function addGraphRelationship(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!selectedProjectId) return;
    setProjectActionInProgress(true);
    try {
      const { relationship } = await createKnowledgeRelationship(selectedProjectId, relationshipDraft);
      setGraphRelationships((current) => [...current, relationship]);
      setRelationshipDraft({ fromEntityId: "", toEntityId: "", relationshipType: "", description: "", source: "" });
      setSuccess("Sourced graph relationship added.");
    } catch (cause) { setGraphError(cause instanceof Error ? cause.message : "Could not add graph relationship."); }
    finally { setProjectActionInProgress(false); }
  }

  async function extractGraphProposals(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!selectedProjectId || !graphExtractionConsent || !graphExtractionContent.trim() || !graphExtractionSource.trim() || !graphExtractionSelection) return;
    const [providerId, ...modelParts] = graphExtractionSelection.split("|");
    const modelId = modelParts.join("|");
    if (!providerId || !modelId) return;
    setGraphExtractionBusy(true);
    setGraphError(null);
    setGraphProposals(null);
    setSelectedGraphEntityIndexes([]);
    setSelectedGraphRelationshipIndexes([]);
    try {
      const { proposals } = await extractProjectGraph(selectedProjectId, {
        content: graphExtractionContent.trim(),
        source: graphExtractionSource.trim(),
        providerId,
        modelId,
      });
      setGraphProposals(proposals);
      setGraphExtractionConsent(false);
      setSuccess("Extraction returned owner-review proposals only. No project graph records were saved.");
    } catch (cause) {
      setGraphError(cause instanceof Error ? cause.message : "Could not extract graph proposals.");
    } finally {
      setGraphExtractionBusy(false);
    }
  }

  async function acceptSelectedGraphProposals() {
    if (!selectedProjectId || !graphProposals || selectedGraphEntityIndexes.length === 0) return;
    const selectedEntities = new Set(selectedGraphEntityIndexes);
    const selectedRelationships = selectedGraphRelationshipIndexes.filter((index) => {
      const relationship = graphProposals.relationships[index];
      return relationship && selectedEntities.has(relationship.fromEntity) && selectedEntities.has(relationship.toEntity);
    });
    setProjectActionInProgress(true);
    setGraphError(null);
    const entityIds = new Map<number, string>();
    try {
      for (const index of selectedGraphEntityIndexes) {
        const proposal = graphProposals.entities[index];
        if (!proposal) continue;
        const duplicate = graphEntities.find((entity) => entity.status === "confirmed"
          && entity.name.trim().toLocaleLowerCase() === proposal.name.trim().toLocaleLowerCase()
          && entity.entityType.trim().toLocaleLowerCase() === proposal.entityType.trim().toLocaleLowerCase());
        if (duplicate) {
          entityIds.set(index, duplicate.id);
          continue;
        }
        const { entity } = await createKnowledgeEntity(selectedProjectId, {
          ...proposal,
          source: graphProposals.source,
        });
        entityIds.set(index, entity.id);
        setGraphEntities((current) => current.some((entry) => entry.id === entity.id) ? current : [...current, entity]);
      }

      for (const index of selectedRelationships) {
        const proposal = graphProposals.relationships[index];
        if (!proposal) continue;
        const fromEntityId = entityIds.get(proposal.fromEntity);
        const toEntityId = entityIds.get(proposal.toEntity);
        if (!fromEntityId || !toEntityId) continue;
        const duplicate = graphRelationships.find((relationship) => relationship.status === "confirmed"
          && relationship.fromEntityId === fromEntityId
          && relationship.toEntityId === toEntityId
          && relationship.relationshipType.trim().toLocaleLowerCase() === proposal.relationshipType.trim().toLocaleLowerCase());
        if (duplicate) continue;
        const { relationship } = await createKnowledgeRelationship(selectedProjectId, {
          fromEntityId,
          toEntityId,
          relationshipType: proposal.relationshipType,
          description: proposal.description,
          source: graphProposals.source,
        });
        setGraphRelationships((current) => current.some((entry) => entry.id === relationship.id) ? current : [...current, relationship]);
      }
      setGraphProposals(null);
      setSelectedGraphEntityIndexes([]);
      setSelectedGraphRelationshipIndexes([]);
      setSuccess(`Accepted ${selectedGraphEntityIndexes.length} graph entities and ${selectedRelationships.length} relationships as confirmed project records.`);
    } catch (cause) {
      setGraphError(cause instanceof Error ? cause.message : "Could not save the selected graph proposals.");
    } finally {
      setProjectActionInProgress(false);
    }
  }

  async function changeGraphStatus(kind: "entities" | "relationships", id: string, status: "confirmed" | "rejected") {
    if (!selectedProjectId) return;
    setProjectActionInProgress(true);
    try {
      await setGraphRecordStatus(selectedProjectId, kind, id, status);
      if (kind === "entities") setGraphEntities((current) => current.map((entry) => entry.id === id ? { ...entry, status } : entry));
      else setGraphRelationships((current) => current.map((entry) => entry.id === id ? { ...entry, status } : entry));
    } catch (cause) { setGraphError(cause instanceof Error ? cause.message : "Could not update graph status."); }
    finally { setProjectActionInProgress(false); }
  }

  async function removeGraphRecord(kind: "entities" | "relationships", id: string) {
    if (!selectedProjectId) return;
    setProjectActionInProgress(true);
    try {
      await deleteGraphRecord(selectedProjectId, kind, id);
      if (kind === "entities") {
        setGraphEntities((current) => current.filter((entry) => entry.id !== id));
        setGraphRelationships((current) => current.filter((entry) => entry.fromEntityId !== id && entry.toEntityId !== id));
      } else setGraphRelationships((current) => current.filter((entry) => entry.id !== id));
    } catch (cause) { setGraphError(cause instanceof Error ? cause.message : "Could not delete graph record."); }
    finally { setProjectActionInProgress(false); }
  }

  useEffect(() => {
    messageEndRef.current?.scrollIntoView({ behavior: "smooth" });
  }, [messages]);

  async function sendMessage(prepared?: NonNullable<typeof pendingContextPreview>) {
    const content = prepared?.content ?? input.trim();
    if (!content || isSending || contextPreviewBusy) {
      return;
    }

    const selected = modelSelection === "auto" ? undefined : providers.flatMap((entry) =>
      entry.models.map((model) => ({ entry, model })),
    ).find(({ entry, model }) => `${entry.provider.id}|${model.id}` === modelSelection);
    if (modelSelection !== "auto" && (!selected || selected.model.availability?.available === false)) {
      setError("The selected model is not available. Choose another model.");
      return;
    }

    if (prepared && (prepared.dirty || prepared.selectionKey !== modelSelection || !prepared.reviewed)) {
      setError("Review the context and refresh it after changing context or provider selection.");
      return;
    }

    if (selectedProjectId && !prepared) {
      setContextPreviewBusy(true);
      setError(null);
      try {
        let previewConversationId = conversationId;
        if (!previewConversationId) {
          const response = await createConversation(selectedProjectId);
          previewConversationId = response.conversation.id;
          setConversationId(previewConversationId);
          window.localStorage.setItem(`${savedConversationKey}.${user!.id}.project.${selectedProjectId}`, previewConversationId);
        }
        const { contextPreview } = await previewConversationContext(previewConversationId, {
          content,
          providerId: selected?.entry.provider.id ?? "auto",
          modelId: selected?.model.id,
        });
        setPendingContextPreview({ content, preview: contextPreview, excludedItemIds: [], includedSensitiveItemIds: [], dirty: false, reviewed: false, selectionKey: modelSelection });
      } catch (cause) {
        setError(cause instanceof Error ? cause.message : "Could not preview project context.");
      } finally {
        setContextPreviewBusy(false);
      }
      return;
    }

    setInput("");
    setError(null);
    setRoutingExplanation(null);
    setIsSending(true);
    setPendingContextPreview(null);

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
        contextItemIds: [],
        createdAt: new Date().toISOString(),
      },
    ]);

    try {
      let activeConversationId = conversationId;
      if (!activeConversationId) {
        const response = await createConversation(selectedProjectId || undefined);
        activeConversationId = response.conversation.id;
        setConversationId(activeConversationId);
        const conversationKey = selectedProjectId
          ? `${savedConversationKey}.${user!.id}.project.${selectedProjectId}`
          : `${savedConversationKey}.${user!.id}`;
        window.localStorage.setItem(conversationKey, activeConversationId);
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
          providerId: prepared?.preview.providerId ?? selected?.entry.provider.id ?? "auto",
          modelId: prepared?.preview.modelId ?? selected?.model.id,
          contextHash: prepared?.preview.contextHash,
          excludedItemIds: prepared?.excludedItemIds,
          includedSensitiveItemIds: prepared?.includedSensitiveItemIds,
        },
        (event) => {
          if (event.type === "routing") {
            setRoutingExplanation(`BKP Auto chose ${event.modelId} (${event.providerId}): ${event.reason}`);
          } else if (event.type === "delta") {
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
                    providerId: selected?.entry.provider.id ?? "auto",
                    modelId: selected?.model.id ?? null,
                    contextItemIds: [],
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

  async function refreshContextPreview() {
    if (!pendingContextPreview || !conversationId) return;
    setContextPreviewBusy(true);
    try {
      const { contextPreview } = await previewConversationContext(conversationId, {
        content: pendingContextPreview.content,
        providerId: pendingContextPreview.preview.providerId,
        modelId: pendingContextPreview.preview.modelId,
        excludedItemIds: pendingContextPreview.excludedItemIds,
        includedSensitiveItemIds: pendingContextPreview.includedSensitiveItemIds,
      });
      setPendingContextPreview((current) => current ? { ...current, preview: contextPreview, dirty: false } : current);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not refresh context preview.");
    } finally {
      setContextPreviewBusy(false);
    }
  }

  function startNewChat() {
    if (isSending) {
      return;
    }
    setMessages([]);
    setPendingContextPreview(null);
    setConversationId(null);
    setError(null);
    if (user) {
      const key = selectedProjectId ? `${savedConversationKey}.${user.id}.project.${selectedProjectId}` : `${savedConversationKey}.${user.id}`;
      window.localStorage.removeItem(key);
    }
  }

  async function submitProject(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setProjectActionInProgress(true);
    try {
      const { project } = await createProject(projectName.trim(), projectObjective.trim());
      setProjects((current) => [project, ...current]);
      setSelectedProjectId(project.id);
      window.localStorage.setItem(`bkp-ai.project.${user!.id}`, project.id);
      setProjectName("");
      setProjectObjective("");
      setError(null);
      setSuccess("Project created.");
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not create project.");
    } finally {
      setProjectActionInProgress(false);
    }
  }

  async function addMemory(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!selectedProjectId || !memoryDraft.trim()) return;
    setProjectActionInProgress(true);
    try {
      const { memory } = await createProjectMemory(selectedProjectId, memoryDraft.trim(), memorySource.trim(), conversationId ?? undefined, memoryInitialStatus, memorySensitivity);
      setProjectMemories((current) => [...current, memory]);
      setMemoryEdits((current) => ({ ...current, [memory.id]: memory.content }));
      setMemoryDraft("");
      setMemorySensitivity("general");
      setError(null);
      setSuccess(memoryInitialStatus === "confirmed" ? "Confirmed memory saved for current project context." : "Proposal saved for review; it is excluded from provider context until confirmed.");
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not save project memory.");
    } finally {
      setProjectActionInProgress(false);
    }
  }

  async function changeMemoryStatus(memory: ProjectMemory, status: ProjectMemoryStatus) {
    if (!selectedProjectId) return;
    setProjectActionInProgress(true);
    try {
      const { memory: updated } = await setProjectMemoryStatus(selectedProjectId, memory.id, status);
      setProjectMemories((current) => current.map((entry) => entry.id === updated.id ? updated : entry));
      setError(null);
      setSuccess(status === "confirmed" ? "Memory confirmed and included in project chats." : "Memory rejected and excluded from project chats.");
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not update memory status.");
    } finally {
      setProjectActionInProgress(false);
    }
  }

  async function exportMemories() {
    if (!selectedProjectId) return;
    setProjectActionInProgress(true);
    try {
      await exportProjectMemories(selectedProjectId);
      setError(null);
      setSuccess("Project memory ledger exported.");
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not export project memories.");
    } finally {
      setProjectActionInProgress(false);
    }
  }

  async function openMemorySource(conversationIdToOpen: string) {
    if (!user || !selectedProjectId) return;
    setProjectActionInProgress(true);
    try {
      const { messages: sourceMessages } = await getConversationMessages(conversationIdToOpen);
      setMessages(sourceMessages);
      setConversationId(conversationIdToOpen);
      window.localStorage.setItem(`${savedConversationKey}.${user.id}.project.${selectedProjectId}`, conversationIdToOpen);
      setError(null);
      setSuccess("Opened the conversation linked to this memory source.");
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not open the source conversation.");
    } finally {
      setProjectActionInProgress(false);
    }
  }

  async function createDecision(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!selectedProjectId || !decisionDraft.statement.trim()) return;
    const options = decisionDraft.options.split("\n").map((option) => option.trim()).filter(Boolean);
    setProjectActionInProgress(true);
    try {
      const { decision } = await createProjectDecision(selectedProjectId, {
        statement: decisionDraft.statement.trim(),
        context: decisionDraft.context.trim(),
        options,
        selectedOption: decisionDraft.selectedOption.trim() || null,
        reasoning: decisionDraft.reasoning.trim(),
        assumptions: decisionDraft.assumptions.trim(),
        risks: decisionDraft.risks.trim(),
        expectedConsequences: decisionDraft.expectedConsequences.trim(),
        expectedReviewAt: decisionDraft.expectedReviewAt ? new Date(decisionDraft.expectedReviewAt).toISOString() : null,
        sourceConversationId: conversationId ?? undefined,
        evidenceMemoryIds: decisionDraft.evidenceMemoryIds,
        supersedesDecisionId: decisionDraft.supersedesDecisionId || undefined,
        sensitivity: decisionDraft.sensitivity,
      });
      setDecisions((current) => [decision, ...current]);
      setDecisionEdits((current) => ({ ...current, [decision.id]: decisionToDraft(decision) }));
      setDecisionDraft({ statement: "", context: "", options: "", selectedOption: "", reasoning: "", assumptions: "", risks: "", expectedConsequences: "", expectedReviewAt: "", evidenceMemoryIds: [], supersedesDecisionId: "", sensitivity: "general" });
      setError(null);
      setSuccess(decisionDraft.supersedesDecisionId ? "Replacement decision saved as proposed; the prior approved decision is superseded. Approve the replacement to make it current." : "Decision saved as proposed. It has not been approved.");
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not save this decision.");
    } finally {
      setProjectActionInProgress(false);
    }
  }

  async function saveDecision(decisionId: string) {
    if (!selectedProjectId) return;
    const draft = decisionEdits[decisionId];
    if (!draft?.statement.trim()) return;
    setProjectActionInProgress(true);
    try {
      const { decision } = await updateProjectDecision(selectedProjectId, decisionId, {
        statement: draft.statement.trim(), context: draft.context.trim(), selectedOption: draft.selectedOption,
        reasoning: draft.reasoning.trim(), assumptions: draft.assumptions.trim(), risks: draft.risks.trim(),
        expectedConsequences: draft.expectedConsequences.trim(), expectedReviewAt: draft.expectedReviewAt ? new Date(draft.expectedReviewAt).toISOString() : null,
      });
      setDecisions((current) => current.map((entry) => entry.id === decision.id ? decision : entry));
      setDecisionEdits((current) => ({ ...current, [decision.id]: decisionToDraft(decision) }));
      setSuccess("Decision details updated.");
      setError(null);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not update this decision.");
    } finally {
      setProjectActionInProgress(false);
    }
  }

  async function changeDecisionStatus(decisionId: string, status: DecisionStatus) {
    if (!selectedProjectId) return;
    setProjectActionInProgress(true);
    try {
      const { decision } = await setProjectDecisionStatus(selectedProjectId, decisionId, status);
      setDecisions((current) => current.map((entry) => entry.id === decision.id ? decision : entry));
      setDecisionEdits((current) => ({ ...current, [decision.id]: decisionToDraft(decision) }));
      setSuccess(`Decision status changed to ${status}.`);
      setError(null);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not update decision status.");
    } finally {
      setProjectActionInProgress(false);
    }
  }

  async function addDecisionOutcome(decisionId: string) {
    if (!selectedProjectId) return;
    const draft = decisionOutcomeDrafts[decisionId];
    if (!draft?.result.trim()) return;
    setProjectActionInProgress(true);
    try {
      await addProjectDecisionOutcome(selectedProjectId, decisionId, draft.result.trim(), draft.reviewNotes.trim());
      const { decisions: projectDecisions } = await listProjectDecisions(selectedProjectId);
      setDecisions(projectDecisions);
      setDecisionEdits(Object.fromEntries(projectDecisions.map((decision) => [decision.id, decisionToDraft(decision)])));
      setDecisionOutcomeDrafts((current) => ({ ...current, [decisionId]: { result: "", reviewNotes: "" } }));
      setSuccess("Decision outcome recorded.");
      setError(null);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not record the decision outcome.");
    } finally {
      setProjectActionInProgress(false);
    }
  }

  async function saveMemory(memoryId: string) {
    if (!selectedProjectId) return;
    setProjectActionInProgress(true);
    try {
      const { memory } = await updateProjectMemory(selectedProjectId, memoryId, memoryEdits[memoryId] ?? "");
      setProjectMemories((current) => current.map((entry) => entry.id === memoryId ? memory : entry));
      setSuccess("Memory updated.");
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not update project memory.");
    } finally {
      setProjectActionInProgress(false);
    }
  }

  async function removeMemory(memoryId: string) {
    if (!selectedProjectId) return;
    setProjectActionInProgress(true);
    try {
      await deleteProjectMemory(selectedProjectId, memoryId);
      setProjectMemories((current) => current.filter((entry) => entry.id !== memoryId));
      setSuccess("Memory deleted.");
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not delete project memory.");
    } finally {
      setProjectActionInProgress(false);
    }
  }

  async function saveContinuity() {
    if (!selectedProjectId) return;
    setProjectActionInProgress(true);
    try {
      const { continuity } = await saveProjectContinuity(selectedProjectId, continuityDraft, conversationId ?? undefined);
      setContinuityVersion(continuity.version);
      const { snapshots } = await listProjectContinuitySnapshots(selectedProjectId);
      setContinuitySnapshots(snapshots);
      setError(null);
      setSuccess("Continuity saved.");
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not save continuity.");
    } finally {
      setProjectActionInProgress(false);
    }
  }

  async function submitAuth(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError(null);
    setAuthNotice(null);
    try {
      if (authMode === "forgot") {
        const result = await requestPasswordReset(email);
        setAuthNotice(result.message);
        return;
      }
      if (authMode === "reset") {
        const result = await submitPasswordReset(resetToken, password);
        setAuthNotice(result.message);
        setPassword("");
        setAuthMode("login");
        return;
      }
      const result = await authenticate(authMode, email, password);
      if (authMode === "register") {
        setAuthNotice(result.message ?? "Check your email for a verification link.");
        setPassword("");
        setAuthMode("login");
        return;
      }
      setSignedOut(false);
      setMessages([]);
      setConversationId(null);
      setUser(result.user);
      setPassword("");
    } catch (cause) {
      const message = cause instanceof Error ? cause.message : "Authentication failed.";
      setError(message);
      if (message.toLowerCase().includes("verify your email")) setAuthNotice("Check your email for a verification link.");
    }
  }

  async function requestVerificationAgain() {
    setError(null);
    try {
      const result = await resendVerification(email);
      setAuthNotice(result.message);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not resend verification email.");
    }
  }

  async function signOut() {
    try {
      await logout();
      setUser(null);
      setSignedOut(true);
      setMessages([]);
      setConversationId(null);
      setProviders([]);
      setProjects([]);
      setDecisions([]);
      setDecisionEdits({});
      setProjectsLoaded(false);
      setSelectedProjectId("");
      setProjectMemories([]);
      setGraphEntities([]);
      setGraphRelationships([]);
      setContinuitySnapshots([]);
      setPendingContextPreview(null);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not sign out.");
    }
  }

  if (authLoading) {
    return <main className="auth-screen"><p>Loading BKP AI…</p></main>;
  }

  if (!user) {
    const isPasswordEntry = authMode === "login" || authMode === "register" || authMode === "reset";
    return (
      <main className="auth-screen">
        <form className="auth-card" onSubmit={(event) => void submitAuth(event)}>
          <div className="brand"><span className="brand-icon">B</span><span>BKP AI</span></div>
          <h1>{authMode === "login" ? "Welcome back" : authMode === "register" ? "Create your account" : authMode === "forgot" ? "Reset your password" : "Choose a new password"}</h1>
          {error && <div className="error-banner" role="alert">{error}</div>}
          {authNotice && <div className="success-banner" role="status">{authNotice}</div>}
          {authMode !== "reset" && <label>Email<input type="email" autoComplete="email" required value={email} onChange={(event) => setEmail(event.target.value)} /></label>}
          {isPasswordEntry && <label>Password<input type="password" autoComplete={authMode === "login" ? "current-password" : "new-password"} minLength={12} required value={password} onChange={(event) => setPassword(event.target.value)} /></label>}
          <button type="submit">{authMode === "login" ? "Sign in" : authMode === "register" ? "Create account" : authMode === "forgot" ? "Send reset link" : "Save new password"}</button>
          {authMode === "login" && <>
            <button className="auth-switch" type="button" onClick={() => { setAuthMode("forgot"); setError(null); setAuthNotice(null); }}>Forgot password?</button>
            <button className="auth-switch" type="button" onClick={() => { setAuthMode("register"); setSignedOut(false); setError(null); setAuthNotice(null); }}>Need an account? Register</button>
            {signedOut && <button className="auth-switch" type="button" onClick={() => { setAuthMode("login"); setError(null); setAuthNotice(null); }}>Already have an account? Sign in</button>}
            {authNotice?.startsWith("Check your email") && <button className="auth-switch" type="button" onClick={() => void requestVerificationAgain()}>Resend verification email</button>}
          </>}
          {authMode === "register" && authNotice?.startsWith("Check your email") && <button className="auth-switch" type="button" onClick={() => void requestVerificationAgain()}>Resend verification email</button>}
          {authMode !== "login" && <button className="auth-switch" type="button" onClick={() => { setAuthMode("login"); setError(null); }}>Back to sign in</button>}
        </form>
      </main>
    );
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

          <label className="project-picker">
            <span className="visually-hidden">Project</span>
            <select
              aria-label="Project"
              value={selectedProjectId}
              onChange={(event) => {
                const nextProjectId = event.target.value;
                setSelectedProjectId(nextProjectId);
                window.localStorage.setItem(`bkp-ai.project.${user.id}`, nextProjectId);
              }}
              disabled={!projectsLoaded || isSending}
            >
              <option value="">General chat</option>
              {projects.map((project) => <option key={project.id} value={project.id}>{project.name}</option>)}
            </select>
          </label>

          <label className="provider-picker">
            <span className="visually-hidden">AI provider</span>
            <select
              aria-label="AI model"
              value={modelSelection}
              onChange={(event) => setModelSelection(event.target.value)}
              disabled={!providers.length || isSending}
            >
              <option value="auto">BKP Auto</option>
              {providers.flatMap(({ provider, models }) => models.map((model) => (
                <option key={`${provider.id}|${model.id}`} value={`${provider.id}|${model.id}`} disabled={model.availability?.available === false}>
                  {model.displayName} · {provider.displayName}{model.availability?.available === false ? " (unavailable)" : ""}
                </option>
              )))}
              {!providers.length && <option value="auto">No providers configured</option>}
            </select>
          </label>
          <details className="settings-panel">
            <summary>Settings</summary>
            <section aria-label="Privacy, providers, session and usage">
              <strong>Providers</strong>
              {providers.map(({ provider, models }) => {
                const availableModel = models.find((model) => model.availability?.available !== false);
                const status = provider.kind === "mock"
                  ? "simulated mock; not a connected AI service"
                  : availableModel
                    ? "configured; live access has not been validated"
                    : `unavailable${models[0]?.availability?.reason ? `: ${models[0].availability.reason}` : ""}`;
                return <p key={provider.id}>{provider.displayName} ({provider.kind}): {status}. Credentials stay on the server.</p>;
              })}
              <strong>Privacy</strong>
              <p>Project messages show a context preview before sending. Sensitive records are excluded unless you select them and authorize the preview.</p>
              <strong>Usage</strong>
              <p>Current conversation: {messages.reduce((sum, message) => sum + (message.usage?.inputTokens ?? 0) + (message.usage?.outputTokens ?? 0), 0)} provider-reported input/output tokens. Cost is not estimated.</p>
              <strong>Session</strong>
              <p>Signed in as {user.email}. Account deletion is not available in this MVP.</p>
              <button type="button" onClick={() => void signOut()}>Sign out</button>
            </section>
          </details>
          <div className="account-controls"><span>{user.email}</span><button type="button" onClick={() => void signOut()}>Sign out</button></div>
        </header>

        {error && (
          <div className="error-banner" role="alert">
            {error}
          </div>
        )}
        {success && <div className="success-banner" role="status">{success}</div>}
        {routingExplanation && <div className="routing-note" role="status">{routingExplanation}</div>}

        <section className="project-panel" aria-label="Project memory and continuity">
          {!selectedProjectId ? (
            !projectsLoaded ? <p role="status">Loading your projects…</p> : (
              <form className="project-create" onSubmit={(event) => void submitProject(event)}>
                <label htmlFor="new-project-name">Create a project to keep memory and continuity across chats</label>
                <input id="new-project-name" value={projectName} onChange={(event) => { setProjectName(event.target.value); setSuccess(null); }} placeholder="Project name" maxLength={160} required />
                <textarea aria-label="Project objective" value={projectObjective} onChange={(event) => { setProjectObjective(event.target.value); setSuccess(null); }} placeholder="Objective (optional, included in reviewed context)" maxLength={2000} rows={2} />
                <button type="submit" disabled={!projectName.trim() || projectActionInProgress}>{projectActionInProgress ? "Creating…" : "Create project"}</button>
              </form>
            )
          ) : (
            <>
              <div className="project-context-heading">
                <strong>{projects.find((project) => project.id === selectedProjectId)?.name} · Project context</strong>
                <button type="button" onClick={() => void exportProjectHandover(selectedProjectId).catch((cause: unknown) => setError(cause instanceof Error ? cause.message : "Could not export project handover."))}>Export portable handover</button>
              </div>
              <p className="memory-disclosure">Review the exact project and conversation context before each project chat is sent. Proposed and superseded decisions, rejected memories, and deleted records are excluded.</p>
              <details className="project-dna">
                <summary>Current Project DNA · derived from reviewed records</summary>
                <p><strong>Objective:</strong> {projects.find((project) => project.id === selectedProjectId)?.description || "Not recorded."}</p>
                <p><strong>Owner-maintained progress and next actions:</strong> {continuityDraft || "Not recorded. This field is owner-authored and is not independently verified."}</p>
                <strong>Current approved decisions</strong>
                {decisions.filter((decision) => decision.status === "approved").length ? <ul>{decisions.filter((decision) => decision.status === "approved").map((decision) => <li key={decision.id}>{decision.statement}{decision.selectedOption ? ` · selected: ${decision.selectedOption}` : ""} · updated {new Date(decision.updatedAt).toLocaleDateString()} · evidence {decision.evidence.length ? decision.evidence.map((source) => source.sourceId ?? "deleted source").join(", ") : "owner-recorded"}</li>)}</ul> : <p>No approved decisions are recorded.</p>}
                <strong>Confirmed project facts</strong>
                {projectMemories.filter((memory) => memory.status === "confirmed").length ? <ul>{projectMemories.filter((memory) => memory.status === "confirmed").map((memory) => <li key={memory.id}>{memory.content} · source {memory.source} · updated {new Date(memory.updatedAt).toLocaleDateString()}</li>)}</ul> : <p>No confirmed project facts are recorded.</p>}
                <small>Proposed, disputed, expired, superseded, archived, rejected, and deleted records do not appear here as current truth.</small>
              </details>
              {projectContextLoading ? <p role="status">Loading saved project context…</p> : projectContextError ? <p className="error-banner" role="alert">{projectContextError}</p> : <>
              <label className="continuity-editor">
                <span>Persistent continuity</span>
                <textarea aria-label="Persistent project continuity" rows={3} maxLength={8000} value={continuityDraft} onChange={(event) => { setContinuityDraft(event.target.value); setSuccess(null); }} placeholder="Current goals, constraints, progress and next actions to carry into future sessions." />
              </label>
              <div className="project-panel-actions">
                <small>Version {continuityVersion}</small>
                <button type="button" onClick={() => void saveContinuity()} disabled={projectActionInProgress}>{projectActionInProgress ? "Saving…" : "Save continuity"}</button>
              </div>
              <details className="memory-history continuity-history"><summary>Continuity snapshots ({continuitySnapshots.length})</summary>
                {continuitySnapshots.length ? <ol>{continuitySnapshots.map((snapshot) => <li key={snapshot.id}><strong>Version {snapshot.version}</strong> · {new Date(snapshot.createdAt).toLocaleString()}<p>{snapshot.content || "Empty snapshot"}</p>{snapshot.sourceConversationId && <button type="button" onClick={() => void openMemorySource(snapshot.sourceConversationId!)} disabled={projectActionInProgress}>Open source conversation</button>}</li>)}</ol> : <p>No saved snapshots yet.</p>}
              </details>
              <div className="ledger-heading"><h2>Transparent memory ledger</h2><button type="button" onClick={() => void exportMemories()} disabled={projectActionInProgress}>{projectActionInProgress ? "Working…" : "Export JSON"}</button></div>
              <p className="memory-disclosure">These are user-saved project memories. Chat history and the continuity note above are stored separately.</p>
              <form className="memory-create" onSubmit={(event) => void addMemory(event)}>
                <textarea aria-label="New project memory" rows={2} maxLength={4000} value={memoryDraft} onChange={(event) => { setMemoryDraft(event.target.value); setSuccess(null); }} placeholder="Add an important fact, preference or constraint for this project." />
                <div className="memory-source-row"><label>Source label<input aria-label="Memory source label" maxLength={200} value={memorySource} onChange={(event) => setMemorySource(event.target.value)} /></label><label>Review status<select aria-label="Initial memory status" value={memoryInitialStatus} onChange={(event) => setMemoryInitialStatus(event.target.value as "proposed" | "confirmed")}><option value="proposed">Proposed · excluded from context</option><option value="confirmed">Confirmed · included in context</option></select></label><label>Sensitivity<select aria-label="Memory sensitivity" value={memorySensitivity} onChange={(event) => setMemorySensitivity(event.target.value as "general" | "sensitive")}><option value="general">General</option><option value="sensitive">Sensitive · excluded by default</option></select></label><button type="submit" disabled={!memoryDraft.trim() || !memorySource.trim() || projectActionInProgress}>{projectActionInProgress ? "Saving…" : memoryInitialStatus === "confirmed" ? "Save confirmed memory" : "Save proposal"}</button></div>
              </form>
              <div className="memory-filters"><input aria-label="Search project memories" placeholder="Search saved memories" value={memorySearch} onChange={(event) => setMemorySearch(event.target.value)} /><select aria-label="Filter memories by status" value={memoryStatusFilter} onChange={(event) => setMemoryStatusFilter(event.target.value as "all" | ProjectMemoryStatus)}><option value="all">All statuses</option>{memoryStatuses.map((status) => <option key={status} value={status}>{status}</option>)}</select></div>
              <div className="memory-list">
                {visibleMemories.length ? visibleMemories.map((memory) => (
                  <article className="memory-card" key={memory.id}>
                    <div className="memory-card-heading"><strong>{memory.status}</strong><small>Saved {new Date(memory.createdAt).toLocaleDateString()} · Updated {new Date(memory.updatedAt).toLocaleDateString()}</small></div>
                    <textarea aria-label="Edit project memory" rows={2} maxLength={4000} value={memoryEdits[memory.id] ?? memory.content} onChange={(event) => { setMemoryEdits((current) => ({ ...current, [memory.id]: event.target.value })); setSuccess(null); }} />
                    <div className="memory-card-actions"><span><button type="button" onClick={() => void saveMemory(memory.id)} disabled={!memoryEdits[memory.id]?.trim() || projectActionInProgress}>Save edit</button><label>Change lifecycle<select aria-label={`Lifecycle for memory ${memory.id}`} value="" disabled={projectActionInProgress} onChange={(event) => { if (event.target.value) void changeMemoryStatus(memory, event.target.value as ProjectMemoryStatus); }}><option value="">Choose status</option>{memoryTransitionOptions[memory.status].map((status) => <option key={status} value={status}>{status}</option>)}</select></label><button className="quiet-danger" type="button" onClick={() => void removeMemory(memory.id)} disabled={projectActionInProgress}>Delete</button></span></div>
                    <div className="memory-sources"><strong>Sources</strong>{memory.sources.map((source) => <div key={`${source.type}-${source.conversationId ?? "entry"}`}><small>{source.type === "user_entry" ? "User entry" : "Conversation"}: {source.label}</small>{source.conversationId && <button type="button" onClick={() => void openMemorySource(source.conversationId!)} disabled={projectActionInProgress}>Open source conversation</button>}</div>)}</div>
                    <details className="memory-history"><summary>Ledger history ({memory.events.length})</summary><ul>{memory.events.map((entry) => <li key={entry.id}>{entry.type} · status {entry.status} · {new Date(entry.createdAt).toLocaleString()}</li>)}</ul></details>
                  </article>
                )) : <p className="empty-memory">{projectMemories.length ? "No memories match this search or status filter." : "No saved project memories yet."}</p>}
              </div>
              <section className="decision-ledger" aria-label="Decision memory">
                <div className="ledger-heading"><h2>Decision memory</h2></div>
                <p className="memory-disclosure">Decisions are explicit records, separate from chat and memory. New records stay proposed until you change their status. They are not added to provider prompts.</p>
                {decisionsError && <p className="error-banner" role="alert">{decisionsError}</p>}
                {decisionsLoading ? <p role="status">Loading project decisions…</p> : <>
                  <details className="decision-create">
                    <summary>Record a decision</summary>
                    <form onSubmit={(event) => void createDecision(event)}>
                      <label>Decision statement<textarea required maxLength={1000} value={decisionDraft.statement} onChange={(event) => setDecisionDraft((current) => ({ ...current, statement: event.target.value }))} /></label>
                      <label>Problem and context<textarea maxLength={4000} value={decisionDraft.context} onChange={(event) => setDecisionDraft((current) => ({ ...current, context: event.target.value }))} /></label>
                      <label>Options considered, one per line<textarea value={decisionDraft.options} onChange={(event) => setDecisionDraft((current) => ({ ...current, options: event.target.value }))} /></label>
                      <label>Selected option<select value={decisionDraft.selectedOption} onChange={(event) => setDecisionDraft((current) => ({ ...current, selectedOption: event.target.value }))}><option value="">No option selected</option>{decisionDraft.options.split("\n").map((option) => option.trim()).filter(Boolean).map((option) => <option key={option} value={option}>{option}</option>)}</select></label>
                      <label>Supersedes approved decision<select value={decisionDraft.supersedesDecisionId} onChange={(event) => setDecisionDraft((current) => ({ ...current, supersedesDecisionId: event.target.value }))}><option value="">No prior decision</option>{decisions.filter((entry) => entry.status === "approved").map((entry) => <option key={entry.id} value={entry.id}>{entry.statement}</option>)}</select></label>
                      <label>Sensitivity<select value={decisionDraft.sensitivity} onChange={(event) => setDecisionDraft((current) => ({ ...current, sensitivity: event.target.value as "general" | "sensitive" }))}><option value="general">General</option><option value="sensitive">Sensitive · excluded by default</option></select></label>
                      {decisionDraft.supersedesDecisionId && <small>Saving this replacement marks the selected decision superseded. Review and approve the new record separately.</small>}
                      <label>Reasoning<textarea maxLength={4000} value={decisionDraft.reasoning} onChange={(event) => setDecisionDraft((current) => ({ ...current, reasoning: event.target.value }))} /></label>
                      <label>Assumptions<textarea maxLength={3000} value={decisionDraft.assumptions} onChange={(event) => setDecisionDraft((current) => ({ ...current, assumptions: event.target.value }))} /></label>
                      <label>Risks<textarea maxLength={3000} value={decisionDraft.risks} onChange={(event) => setDecisionDraft((current) => ({ ...current, risks: event.target.value }))} /></label>
                      <label>Expected consequences<textarea maxLength={3000} value={decisionDraft.expectedConsequences} onChange={(event) => setDecisionDraft((current) => ({ ...current, expectedConsequences: event.target.value }))} /></label>
                      <label>Expected review date<input type="datetime-local" value={decisionDraft.expectedReviewAt} onChange={(event) => setDecisionDraft((current) => ({ ...current, expectedReviewAt: event.target.value }))} /></label>
                      {projectMemories.length > 0 && <fieldset className="decision-evidence"><legend>Project memory evidence</legend>{projectMemories.map((memory) => <label key={memory.id}><input type="checkbox" checked={decisionDraft.evidenceMemoryIds.includes(memory.id)} onChange={(event) => setDecisionDraft((current) => ({ ...current, evidenceMemoryIds: event.target.checked ? [...current.evidenceMemoryIds, memory.id] : current.evidenceMemoryIds.filter((id) => id !== memory.id) }))} />{memory.content.slice(0, 120)}</label>)}</fieldset>}
                      {conversationId && <small>Current project conversation will be attached as source evidence.</small>}
                      <button type="submit" disabled={!decisionDraft.statement.trim() || projectActionInProgress}>{projectActionInProgress ? "Saving…" : "Save as proposed"}</button>
                    </form>
                  </details>
                  <div className="decision-list">
                    {decisions.length === 0 ? <p className="empty-memory">No decisions recorded for this project.</p> : decisions.map((decision) => {
                      const draft = decisionEdits[decision.id] ?? decisionToDraft(decision);
                      const outcomeDraft = decisionOutcomeDrafts[decision.id] ?? { result: "", reviewNotes: "" };
                      return <article className="decision-card" key={decision.id}>
                        <div className="memory-card-heading"><strong>{decision.status}</strong><small>Recorded {new Date(decision.createdAt).toLocaleDateString()} · Updated {new Date(decision.updatedAt).toLocaleDateString()}</small></div>
                        <h3>{decision.statement}</h3>
                        {decision.selectedOption && <p><strong>Selected option:</strong> {decision.selectedOption}</p>}
                        {decision.context && <p><strong>Context:</strong> {decision.context}</p>}
                        {decision.reasoning && <p><strong>Reasoning:</strong> {decision.reasoning}</p>}
                        {decision.options.length > 0 && <p><strong>Options:</strong> {decision.options.map((option) => `${option.text}${option.selected ? " (selected)" : ""}`).join(" · ")}</p>}
                        {decision.assumptions && <p><strong>Assumptions:</strong> {decision.assumptions}</p>}
                        {decision.risks && <p><strong>Risks:</strong> {decision.risks}</p>}
                        {decision.expectedConsequences && <p><strong>Expected outcome:</strong> {decision.expectedConsequences}</p>}
                        {decision.expectedReviewAt && <p><strong>Review date:</strong> {new Date(decision.expectedReviewAt).toLocaleString()}</p>}
                        <div className="decision-status-control"><label>Status<select aria-label={`Status for ${decision.statement}`} value={decision.status} disabled={projectActionInProgress} onChange={(event) => void changeDecisionStatus(decision.id, event.target.value as DecisionStatus)}>{decisionStatuses.map((status) => <option key={status} value={status}>{status}</option>)}</select></label></div>
                        {decision.evidence.length > 0 && <div className="memory-sources"><strong>Evidence</strong>{decision.evidence.map((source, index) => <div key={`${source.type}-${source.sourceId ?? index}`}><small>{source.type === "conversation" ? "Conversation" : "Project memory"}: {source.sourceId ?? "source deleted"}</small>{source.type === "conversation" && source.sourceId && <button type="button" onClick={() => void openMemorySource(source.sourceId!)} disabled={projectActionInProgress}>Open source conversation</button>}</div>)}</div>}
                        <details className="decision-edit"><summary>Edit decision details</summary><label>Statement<textarea maxLength={1000} value={draft.statement} onChange={(event) => setDecisionEdits((current) => ({ ...current, [decision.id]: { ...draft, statement: event.target.value } }))} /></label><label>Context<textarea maxLength={4000} value={draft.context} onChange={(event) => setDecisionEdits((current) => ({ ...current, [decision.id]: { ...draft, context: event.target.value } }))} /></label><label>Selected option<select value={draft.selectedOption ?? ""} onChange={(event) => setDecisionEdits((current) => ({ ...current, [decision.id]: { ...draft, selectedOption: event.target.value || null } }))}><option value="">No option selected</option>{decision.options.map((option) => <option key={option.id} value={option.text}>{option.text}</option>)}</select></label><label>Reasoning<textarea maxLength={4000} value={draft.reasoning} onChange={(event) => setDecisionEdits((current) => ({ ...current, [decision.id]: { ...draft, reasoning: event.target.value } }))} /></label><label>Assumptions<textarea maxLength={3000} value={draft.assumptions} onChange={(event) => setDecisionEdits((current) => ({ ...current, [decision.id]: { ...draft, assumptions: event.target.value } }))} /></label><label>Risks<textarea maxLength={3000} value={draft.risks} onChange={(event) => setDecisionEdits((current) => ({ ...current, [decision.id]: { ...draft, risks: event.target.value } }))} /></label><label>Expected consequences<textarea maxLength={3000} value={draft.expectedConsequences} onChange={(event) => setDecisionEdits((current) => ({ ...current, [decision.id]: { ...draft, expectedConsequences: event.target.value } }))} /></label><label>Expected review date<input type="datetime-local" value={draft.expectedReviewAt ?? ""} onChange={(event) => setDecisionEdits((current) => ({ ...current, [decision.id]: { ...draft, expectedReviewAt: event.target.value || null } }))} /></label><button type="button" onClick={() => void saveDecision(decision.id)} disabled={projectActionInProgress}>Save decision edits</button></details>
                        <div className="decision-outcomes"><strong>Outcome history</strong>{decision.outcomes.map((outcome) => <p key={outcome.id}>{outcome.result}{outcome.reviewNotes && ` · ${outcome.reviewNotes}`} <small>{new Date(outcome.createdAt).toLocaleString()}</small></p>)}<label>Record actual result<textarea value={outcomeDraft.result} onChange={(event) => setDecisionOutcomeDrafts((current) => ({ ...current, [decision.id]: { ...outcomeDraft, result: event.target.value } }))} /></label><label>Review notes<textarea value={outcomeDraft.reviewNotes} onChange={(event) => setDecisionOutcomeDrafts((current) => ({ ...current, [decision.id]: { ...outcomeDraft, reviewNotes: event.target.value } }))} /></label><button type="button" onClick={() => void addDecisionOutcome(decision.id)} disabled={!outcomeDraft.result.trim() || projectActionInProgress}>Record outcome</button></div>
                        <details className="memory-history"><summary>Decision history ({decision.events.length})</summary><ul>{decision.events.map((entry) => <li key={entry.id}>{entry.type} · status {entry.status} · {new Date(entry.createdAt).toLocaleString()}</li>)}</ul></details>
                      </article>;
                    })}
                  </div>
                </>}
              </section>
              <section className="graph-ledger" aria-label="Living Knowledge Graph">
                <div className="ledger-heading"><h2>Living Knowledge Graph</h2></div>
                <p className="memory-disclosure">Graph records are user-authored, project-scoped and linked to a source label. Confirm or reject each record; deleting an entity also removes its relationships. Confirmed entities and relationships between confirmed entities are available in the provider context preview and portable handover; rejected records are excluded.</p>
                {graphError && <p className="error-banner" role="alert">{graphError}</p>}
                <form className="graph-form graph-extraction-form" onSubmit={(event) => void extractGraphProposals(event)}>
                  <strong>AI-assisted extraction · owner review required</strong>
                  <p>Extraction sends only the source text below to the selected provider. Results are proposals and are not saved to this project until you select and accept them.</p>
                  <textarea aria-label="Source text for graph extraction" placeholder="Paste project notes or source text to analyze" maxLength={12000} rows={4} required value={graphExtractionContent} onChange={(event) => setGraphExtractionContent(event.target.value)} />
                  <label>Source label<input aria-label="Graph extraction source label" maxLength={300} required value={graphExtractionSource} onChange={(event) => setGraphExtractionSource(event.target.value)} /></label>
                  <label>Extraction provider and model<select aria-label="Graph extraction provider and model" required value={graphExtractionSelection} onChange={(event) => setGraphExtractionSelection(event.target.value)}><option value="">Choose an available model</option>{providers.flatMap(({ provider, models }) => models.map((model) => <option key={`${provider.id}|${model.id}`} value={`${provider.id}|${model.id}`} disabled={model.availability?.available === false}>{model.displayName} · {provider.displayName}{model.availability?.available === false ? " (unavailable)" : ""}</option>))}</select></label>
                  <label className="graph-extraction-consent"><input type="checkbox" checked={graphExtractionConsent} onChange={(event) => setGraphExtractionConsent(event.target.checked)} />I authorize sending this source text to the selected external provider for graph extraction. I will review all results before anything is saved.</label>
                  <button type="submit" disabled={graphExtractionBusy || !graphExtractionConsent || !graphExtractionContent.trim() || !graphExtractionSource.trim() || !graphExtractionSelection}>{graphExtractionBusy ? "Extracting proposals…" : "Extract proposals for review"}</button>
                </form>
                {graphProposals && <section className="graph-review" aria-label="Review graph extraction proposals">
                  <div className="ledger-heading"><h3>Review proposed records</h3><span>Not saved · {graphProposals.status}</span></div>
                  <p className="memory-disclosure">From “{graphProposals.source}” · {providers.find(({ provider }) => provider.id === graphProposals.providerId)?.provider.displayName ?? graphProposals.providerId} / {graphProposals.modelId}. Select only facts you verified in the source. Accepted records are saved as confirmed; unselected proposals remain unsaved and cannot enter provider context.</p>
                  {graphProposals.usage && <small className="graph-review-usage">Provider-reported tokens: {graphProposals.usage.inputTokens ?? "?"} input · {graphProposals.usage.outputTokens ?? "?"} output{graphProposals.usage.totalTokens !== undefined ? ` · ${graphProposals.usage.totalTokens} total` : ""}</small>}
                  <h4>Entities ({graphProposals.entities.length})</h4>
                  {graphProposals.entities.length ? <div className="graph-review-list">{graphProposals.entities.map((proposal, index) => <label className="graph-review-record" key={`${proposal.name}-${index}`}><input type="checkbox" checked={selectedGraphEntityIndexes.includes(index)} disabled={projectActionInProgress} onChange={(event) => {
                    setSelectedGraphEntityIndexes((current) => event.target.checked ? [...current, index] : current.filter((entry) => entry !== index));
                    if (!event.target.checked) setSelectedGraphRelationshipIndexes((current) => current.filter((relationshipIndex) => {
                      const relationship = graphProposals.relationships[relationshipIndex];
                      return relationship && relationship.fromEntity !== index && relationship.toEntity !== index;
                    }));
                  }} /><span><strong>{proposal.name} <small>({proposal.entityType})</small></strong><span>{proposal.description || "No description"}</span></span></label>)}</div> : <p className="empty-memory">No entities were proposed.</p>}
                  <h4>Relationships ({graphProposals.relationships.length})</h4>
                  {graphProposals.relationships.length ? <div className="graph-review-list">{graphProposals.relationships.map((proposal, index) => {
                    const from = graphProposals.entities[proposal.fromEntity];
                    const to = graphProposals.entities[proposal.toEntity];
                    const endpointsSelected = selectedGraphEntityIndexes.includes(proposal.fromEntity) && selectedGraphEntityIndexes.includes(proposal.toEntity);
                    return <label className="graph-review-record" key={`${proposal.fromEntity}-${proposal.toEntity}-${index}`}><input type="checkbox" checked={selectedGraphRelationshipIndexes.includes(index)} disabled={!endpointsSelected || projectActionInProgress} onChange={(event) => setSelectedGraphRelationshipIndexes((current) => event.target.checked ? [...current, index] : current.filter((entry) => entry !== index))} /><span><strong>{from?.name ?? "Unknown entity"} —{proposal.relationshipType}→ {to?.name ?? "Unknown entity"}</strong><span>{proposal.description || "No description"}{!endpointsSelected && " · Select both entities first"}</span></span></label>;
                  })}</div> : <p className="empty-memory">No relationships were proposed.</p>}
                  <div className="graph-review-actions"><button type="button" onClick={() => void acceptSelectedGraphProposals()} disabled={projectActionInProgress || selectedGraphEntityIndexes.length === 0}>{projectActionInProgress ? "Saving accepted records…" : `Accept selected (${selectedGraphEntityIndexes.length} entities, ${selectedGraphRelationshipIndexes.length} relationships)`}</button><button className="quiet-danger" type="button" disabled={projectActionInProgress} onClick={() => { setGraphProposals(null); setSelectedGraphEntityIndexes([]); setSelectedGraphRelationshipIndexes([]); }}>Discard proposals</button></div>
                </section>}
                <form className="graph-form" onSubmit={(event) => void addGraphEntity(event)}>
                  <strong>Add entity</strong>
                  <input aria-label="Entity name" placeholder="Name" maxLength={200} required value={graphDraft.name} onChange={(event) => setGraphDraft((current) => ({ ...current, name: event.target.value }))} />
                  <input aria-label="Entity type" placeholder="Type (person, system, concept…)" maxLength={100} required value={graphDraft.entityType} onChange={(event) => setGraphDraft((current) => ({ ...current, entityType: event.target.value }))} />
                  <textarea aria-label="Entity description" placeholder="Description" maxLength={4000} value={graphDraft.description} onChange={(event) => setGraphDraft((current) => ({ ...current, description: event.target.value }))} />
                  <input aria-label="Entity source" placeholder="Source or provenance" maxLength={300} required value={graphDraft.source} onChange={(event) => setGraphDraft((current) => ({ ...current, source: event.target.value }))} />
                  <button type="submit" disabled={projectActionInProgress}>Add entity</button>
                </form>
                <div className="graph-record-list">{graphEntities.map((entity) => <article className="graph-record" key={entity.id}><strong>{entity.name} <small>({entity.entityType}) · {entity.status}</small></strong>{entity.description && <p>{entity.description}</p>}<small>Source: {entity.source}</small><div><button type="button" onClick={() => void changeGraphStatus("entities", entity.id, entity.status === "confirmed" ? "rejected" : "confirmed")} disabled={projectActionInProgress}>{entity.status === "confirmed" ? "Reject" : "Confirm"}</button><button className="quiet-danger" type="button" onClick={() => void removeGraphRecord("entities", entity.id)} disabled={projectActionInProgress}>Delete</button></div></article>)}</div>
                {graphEntities.length >= 2 && <form className="graph-form" onSubmit={(event) => void addGraphRelationship(event)}>
                  <strong>Add relationship</strong>
                  <label>From<select required value={relationshipDraft.fromEntityId} onChange={(event) => setRelationshipDraft((current) => ({ ...current, fromEntityId: event.target.value }))}><option value="">Choose entity</option>{graphEntities.map((entity) => <option key={entity.id} value={entity.id}>{entity.name}</option>)}</select></label>
                  <label>To<select required value={relationshipDraft.toEntityId} onChange={(event) => setRelationshipDraft((current) => ({ ...current, toEntityId: event.target.value }))}><option value="">Choose entity</option>{graphEntities.map((entity) => <option key={entity.id} value={entity.id}>{entity.name}</option>)}</select></label>
                  <input aria-label="Relationship type" placeholder="Relationship (depends on, owns…)" maxLength={120} required value={relationshipDraft.relationshipType} onChange={(event) => setRelationshipDraft((current) => ({ ...current, relationshipType: event.target.value }))} />
                  <textarea aria-label="Relationship description" placeholder="Description" maxLength={4000} value={relationshipDraft.description} onChange={(event) => setRelationshipDraft((current) => ({ ...current, description: event.target.value }))} />
                  <input aria-label="Relationship source" placeholder="Source or provenance" maxLength={300} required value={relationshipDraft.source} onChange={(event) => setRelationshipDraft((current) => ({ ...current, source: event.target.value }))} />
                  <button type="submit" disabled={projectActionInProgress}>Add relationship</button>
                </form>}
                <div className="graph-record-list">{graphRelationships.map((relationship) => <article className="graph-record" key={relationship.id}><strong>{graphEntities.find((entity) => entity.id === relationship.fromEntityId)?.name ?? "Unknown"} —{relationship.relationshipType}→ {graphEntities.find((entity) => entity.id === relationship.toEntityId)?.name ?? "Unknown"} <small>· {relationship.status}</small></strong>{relationship.description && <p>{relationship.description}</p>}<small>Source: {relationship.source}</small><div><button type="button" onClick={() => void changeGraphStatus("relationships", relationship.id, relationship.status === "confirmed" ? "rejected" : "confirmed")} disabled={projectActionInProgress}>{relationship.status === "confirmed" ? "Reject" : "Confirm"}</button><button className="quiet-danger" type="button" onClick={() => void removeGraphRecord("relationships", relationship.id)} disabled={projectActionInProgress}>Delete</button></div></article>)}</div>
              </section>
              </>}
            </>
          )}
        </section>

        <section className="council-panel" aria-label="AI Council">
          <div className="ledger-heading"><h2>AI Council</h2><span>Independent analyses with saved contributions</span></div>
          <p className="memory-disclosure">Council sends only the question to each selected provider. Successful contributions are then sent to the separately selected synthesis model. Provider data terms apply.</p>
          {councilError && <p className="error-banner" role="alert">{councilError}</p>}
          <form className="council-form" onSubmit={(event) => void submitCouncilRun(event)}>
            <label>Question<textarea rows={2} maxLength={8000} value={councilQuestion} onChange={(event) => setCouncilQuestion(event.target.value)} placeholder="Ask for independent perspectives" required /></label>
            <fieldset><legend>Participants (choose 2 to 4)</legend>
              {councilModels.map((model) => <label key={model.key}><input type="checkbox" checked={councilParticipants.includes(model.key)} disabled={!councilParticipants.includes(model.key) && councilParticipants.length >= 4} onChange={(event) => setCouncilParticipants((current) => event.target.checked ? [...current, model.key] : current.filter((key) => key !== model.key))} />{model.modelName} · {model.providerName}</label>)}
              {!councilModels.length && <small>No available provider models. Configure provider API keys (e.g. OPENAI_API_KEY, ANTHROPIC_API_KEY) on the backend to enable AI Council.</small>}
            </fieldset>
            <label>Synthesis model<select value={councilSynthesis} onChange={(event) => setCouncilSynthesis(event.target.value)}><option value="">Choose a synthesis model</option>{councilModels.map((model) => <option key={model.key} value={model.key}>{model.modelName} · {model.providerName}</option>)}</select></label>
            <label className="council-consent"><input type="checkbox" checked={councilConsent} onChange={(event) => setCouncilConsent(event.target.checked)} />I agree to send this question to the selected external providers and send successful responses to the synthesis model.</label>
            <button type="submit" disabled={councilBusy || !councilConsent || !councilQuestion.trim() || councilParticipants.length < 2 || !councilSynthesis}>{councilBusy ? "Running Council…" : "Run AI Council"}</button>
          </form>
          <div className="council-runs">{councilRuns.length ? councilRuns.map((run) => <article className="council-run" key={run.id}>
            <div className="memory-card-heading"><strong>{run.status}</strong><small>{new Date(run.createdAt).toLocaleString()}</small></div>
            <h3>{run.question}</h3>
            {run.contributions.map((contribution) => <section className="council-contribution" key={contribution.id}><strong>{contribution.providerName} · {contribution.modelName} · {contribution.status}</strong>{contribution.response ? <p>{contribution.response}</p> : <p role="status">{contribution.error}</p>}{contribution.usage && <small>Provider-reported tokens: {contribution.usage.inputTokens ?? "?"} input · {contribution.usage.outputTokens ?? "?"} output{contribution.usage.totalTokens !== undefined ? ` · ${contribution.usage.totalTokens} total` : ""}</small>}</section>)}
            <section className="council-synthesis"><strong>Synthesis · {run.synthesisProviderId} / {run.synthesisModelId}</strong><p>{run.synthesis ?? run.synthesisError}</p>{run.synthesisUsage && <small>Provider-reported tokens: {run.synthesisUsage.inputTokens ?? "?"} input · {run.synthesisUsage.outputTokens ?? "?"} output{run.synthesisUsage.totalTokens !== undefined ? ` · ${run.synthesisUsage.totalTokens} total` : ""}</small>}</section>
          </article>) : <p className="empty-memory">No Council runs yet.</p>}</div>
        </section>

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
                  {message.role === "assistant" && message.usage && <small className="message-usage">Provider usage{message.usage.inputTokens !== undefined ? ` · ${message.usage.inputTokens} input` : ""}{message.usage.outputTokens !== undefined ? ` · ${message.usage.outputTokens} output` : ""}{message.usage.totalTokens !== undefined ? ` · ${message.usage.totalTokens} total` : ""}</small>}
                  {message.role === "assistant" && message.contextItemIds.length > 0 && <details className="message-context-refs"><summary>Project context used ({message.contextItemIds.length})</summary><ul>{message.contextItemIds.map((contextItemId) => <li key={contextItemId}>{contextItemId}</li>)}</ul></details>}
                </div>
              ))}
              {isSending && <div className="sending-indicator">BKP AI is responding…</div>}
              <div ref={messageEndRef} />
            </div>
          )}
        </div>

        {pendingContextPreview && <section className="context-preview" aria-label="Provider context preview">
          <div className="ledger-heading"><h2>Review context before sending</h2><button type="button" onClick={() => setPendingContextPreview(null)}>Cancel</button></div>
          <p><strong>Provider/model:</strong> {providers.find((entry) => entry.provider.id === pendingContextPreview.preview.providerId)?.provider.displayName ?? pendingContextPreview.preview.providerId} · {pendingContextPreview.preview.modelId}</p>
          <p><strong>Approximate input size:</strong> {pendingContextPreview.preview.approximateTokens} tokens. This is an estimate based on text length.</p>
          <p><strong>Message:</strong> {pendingContextPreview.content}</p>
          <div className="context-preview-items">{pendingContextPreview.preview.availableItems.map((item) => <label className="context-preview-item" key={item.id}>
            {item.kind !== "current_prompt" && <input type="checkbox" checked={item.sensitivity === "sensitive" ? pendingContextPreview.includedSensitiveItemIds.includes(item.id) : !pendingContextPreview.excludedItemIds.includes(item.id)} onChange={(event) => setPendingContextPreview((current) => current ? item.sensitivity === "sensitive" ? { ...current, includedSensitiveItemIds: event.target.checked ? [...current.includedSensitiveItemIds, item.id] : current.includedSensitiveItemIds.filter((id) => id !== item.id), dirty: true, reviewed: false } : { ...current, excludedItemIds: event.target.checked ? current.excludedItemIds.filter((id) => id !== item.id) : [...current.excludedItemIds, item.id], dirty: true, reviewed: false } : current)} />}
            <span><strong>{item.label} · {item.status}{item.sensitivity === "sensitive" ? " · sensitive" : ""}</strong><small>{item.source} · updated {new Date(item.updatedAt).toLocaleString()}</small><small>{item.inclusionReason}</small><span>{item.text}</span></span>
          </label>)}</div>
          <p className="memory-disclosure">Excluded: {pendingContextPreview.preview.excludedCategories.join(" · ")}</p>
          {pendingContextPreview.dirty && <button type="button" disabled={contextPreviewBusy} onClick={() => void refreshContextPreview()}>{contextPreviewBusy ? "Refreshing…" : "Refresh exact preview"}</button>}
          <label className="context-review-consent"><input type="checkbox" checked={pendingContextPreview.reviewed} disabled={pendingContextPreview.dirty} onChange={(event) => setPendingContextPreview((current) => current ? { ...current, reviewed: event.target.checked } : current)} />I reviewed this context and authorize sending these included items to the displayed provider.</label>
          <button type="button" disabled={!pendingContextPreview.reviewed || pendingContextPreview.dirty || contextPreviewBusy || isSending} onClick={() => void sendMessage(pendingContextPreview)}>Send with reviewed context</button>
        </section>}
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
            onKeyDown={(event) => {
              if (event.key === "Enter" && !event.shiftKey && !event.nativeEvent.isComposing) {
                event.preventDefault();
                void sendMessage();
              }
            }}
            placeholder="Message BKP AI..."
            rows={2}
            disabled={isSending}
          />

          <button
            type="submit"
            disabled={!input.trim() || isSending || contextPreviewBusy}
          >
            {contextPreviewBusy ? "Preparing preview…" : isSending ? "Sending…" : "Send"}
          </button>
        </form>

        <footer className="disclaimer">
          Provider availability depends on the backend configuration.
        </footer>
      </section>
    </main>
  );
}

export default ChatApp;
