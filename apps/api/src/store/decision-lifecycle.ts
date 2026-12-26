import type { DecisionStatus } from "@bkp-ai/shared";

const allowedTransitions: Record<DecisionStatus, readonly DecisionStatus[]> = {
  proposed: ["approved", "reversed"],
  approved: ["superseded", "reversed", "completed"],
  superseded: [],
  reversed: [],
  completed: [],
};

export function canTransitionDecision(from: DecisionStatus, to: DecisionStatus): boolean {
  return from === to || allowedTransitions[from].includes(to);
}
