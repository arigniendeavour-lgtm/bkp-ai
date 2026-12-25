import type { ProjectMemoryStatus } from "@bkp-ai/shared";

const allowedTransitions: Record<ProjectMemoryStatus, readonly ProjectMemoryStatus[]> = {
  proposed: ["confirmed", "disputed", "archived", "rejected"],
  confirmed: ["disputed", "superseded", "expired", "archived", "rejected"],
  disputed: ["confirmed", "superseded", "expired", "archived", "rejected"],
  superseded: ["archived"],
  expired: ["confirmed", "archived"],
  archived: ["confirmed"],
  rejected: ["confirmed", "archived"],
};

export function canTransitionMemory(from: ProjectMemoryStatus, to: ProjectMemoryStatus): boolean {
  return from === to || allowedTransitions[from].includes(to);
}
