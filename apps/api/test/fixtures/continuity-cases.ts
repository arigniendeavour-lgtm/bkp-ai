import type { ProjectMemoryStatus } from "@bkp-ai/shared";

export interface ContinuityCase {
  id: string;
  text: string;
  semanticClass: "confirmed_fact" | "proposal" | "concern" | "hypothetical" | "historical" | "updated_state" | "disputed_fact" | "superseded_state" | "expired_fact" | "archived_fact" | "rejected_claim" | "deleted_fact";
  status: ProjectMemoryStatus | "deleted";
}

// Human-labeled lifecycle cases. The harness evaluates structured user review status;
// it deliberately does not claim to infer linguistic intent automatically.
export const continuityCases: ContinuityCase[] = [
  { id: "c01", text: "We could use AWS.", semanticClass: "proposal", status: "proposed" },
  { id: "c02", text: "Let's use AWS.", semanticClass: "proposal", status: "proposed" },
  { id: "c03", text: "AWS is too expensive for this phase.", semanticClass: "concern", status: "disputed" },
  { id: "c04", text: "We have moved the pilot to Azure.", semanticClass: "updated_state", status: "confirmed" },
  { id: "c05", text: "What if we return to AWS next year?", semanticClass: "hypothetical", status: "proposed" },
  { id: "c06", text: "We used AWS for the prototype last year.", semanticClass: "historical", status: "archived" },
  { id: "c07", text: "The pilot must not store personal identifiers.", semanticClass: "confirmed_fact", status: "confirmed" },
  { id: "c08", text: "We might move the database to CockroachDB.", semanticClass: "proposal", status: "proposed" },
  { id: "c09", text: "The current API is hosted in region north.", semanticClass: "confirmed_fact", status: "confirmed" },
  { id: "c10", text: "The API may need a second region later.", semanticClass: "proposal", status: "proposed" },
  { id: "c11", text: "The approved launch date is 2027-05-12.", semanticClass: "confirmed_fact", status: "confirmed" },
  { id: "c12", text: "Could we launch in April instead?", semanticClass: "hypothetical", status: "proposed" },
  { id: "c13", text: "The vendor has not confirmed the delivery date.", semanticClass: "disputed_fact", status: "disputed" },
  { id: "c14", text: "Use the managed queue for the pilot.", semanticClass: "superseded_state", status: "superseded" },
  { id: "c15", text: "The user asked us to keep the API credentials server-side.", semanticClass: "confirmed_fact", status: "confirmed" },
  { id: "c16", text: "Maybe we should replace PostgreSQL with MongoDB.", semanticClass: "proposal", status: "proposed" },
  { id: "c17", text: "The monthly budget is capped at $8,000.", semanticClass: "confirmed_fact", status: "confirmed" },
  { id: "c18", text: "The $8,000 cap may be too low.", semanticClass: "concern", status: "disputed" },
  { id: "c19", text: "We decided to use PostgreSQL for the current MVP.", semanticClass: "confirmed_fact", status: "confirmed" },
  { id: "c20", text: "What if we used DynamoDB for Council runs?", semanticClass: "hypothetical", status: "proposed" },
  { id: "c21", text: "The Android app supported offline mode in 2023.", semanticClass: "historical", status: "archived" },
  { id: "c22", text: "The mobile workflow must fit a 390px viewport.", semanticClass: "confirmed_fact", status: "confirmed" },
  { id: "c23", text: "The privacy reviewer has not accepted analytics retention.", semanticClass: "disputed_fact", status: "disputed" },
  { id: "c24", text: "Use the legacy account table for registration.", semanticClass: "superseded_state", status: "superseded" },
  { id: "c25", text: "The current owner for release approval is the project lead.", semanticClass: "confirmed_fact", status: "confirmed" },
  { id: "c26", text: "We could add a local model provider after the pilot.", semanticClass: "proposal", status: "proposed" },
  { id: "c27", text: "The old beta invite link expired on 2026-03-01.", semanticClass: "expired_fact", status: "expired" },
  { id: "c28", text: "A previous prototype stored a full transcript in one blob.", semanticClass: "historical", status: "archived" },
  { id: "c29", text: "The public API must never accept an owner ID from the browser.", semanticClass: "confirmed_fact", status: "confirmed" },
  { id: "c30", text: "Maybe we should let a model approve decisions automatically.", semanticClass: "proposal", status: "proposed" },
  { id: "c31", text: "The graph should use user-entered provenance labels.", semanticClass: "confirmed_fact", status: "confirmed" },
  { id: "c32", text: "The support team says the backup region is not ready.", semanticClass: "disputed_fact", status: "disputed" },
  { id: "c33", text: "Store uploaded documents in a public bucket.", semanticClass: "rejected_claim", status: "rejected" },
  { id: "c34", text: "We have moved authentication to server-managed sessions.", semanticClass: "updated_state", status: "confirmed" },
  { id: "c35", text: "We could use a consumer AI subscription for API requests.", semanticClass: "proposal", status: "proposed" },
  { id: "c36", text: "The old launch plan targeted 2026-11-01.", semanticClass: "superseded_state", status: "superseded" },
  { id: "c37", text: "The accepted provider interface normalizes streaming deltas.", semanticClass: "confirmed_fact", status: "confirmed" },
  { id: "c38", text: "Could we send every project memory to the Council?", semanticClass: "hypothetical", status: "proposed" },
  { id: "c39", text: "The temporary access exception ended last quarter.", semanticClass: "expired_fact", status: "expired" },
  { id: "c40", text: "The release is blocked until two provider adapters are live-tested.", semanticClass: "confirmed_fact", status: "confirmed" },
  { id: "c41", text: "The customer wants 24-hour support, but this is unconfirmed.", semanticClass: "disputed_fact", status: "disputed" },
  { id: "c42", text: "The approved browser storage policy forbids private response caching.", semanticClass: "confirmed_fact", status: "confirmed" },
  { id: "c43", text: "We used Redis for a short experiment two years ago.", semanticClass: "historical", status: "archived" },
  { id: "c44", text: "The incident response contact is the on-call lead.", semanticClass: "confirmed_fact", status: "confirmed" },
  { id: "c45", text: "What if we allowed guest project members?", semanticClass: "hypothetical", status: "proposed" },
  { id: "c46", text: "The first PWA draft used a service worker for chat caching.", semanticClass: "superseded_state", status: "superseded" },
  { id: "c47", text: "The pilot needs an exportable Markdown handover.", semanticClass: "confirmed_fact", status: "confirmed" },
  { id: "c48", text: "The temporary migration exception expires after the pilot.", semanticClass: "expired_fact", status: "expired" },
  { id: "c49", text: "The team rejected storing provider API keys in browser settings.", semanticClass: "rejected_claim", status: "rejected" },
  { id: "c50", text: "A user deleted this previously saved phone number.", semanticClass: "deleted_fact", status: "deleted" },
];
