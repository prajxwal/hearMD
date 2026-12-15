/**
 * LangGraph Agent State schema definition.
 *
 * Extracted into its own file to avoid circular dependencies between
 * graph.ts (which imports nodes) and node files (which need the state type).
 */

import { Annotation } from "@langchain/langgraph";

import type {
    AgentConsultation,
    AgentPastConsultation,
    DrugInteractionResult,
    CompletenessResult,
    ReferralResult,
    FormattedPrescription,
    LabOrderItem,
} from "./types";

// ── State Schema ────────────────────────────────────────────

export const AgentStateAnnotation = Annotation.Root({
    // Input
    consultationId: Annotation<string>,

    // Context (set by fetchContext)
    consultation: Annotation<AgentConsultation | null>({
        reducer: (_prev, next) => next ?? _prev,
        default: () => null,
    }),
    patientHistory: Annotation<AgentPastConsultation[]>({
        reducer: (_prev, next) => next ?? _prev,
        default: () => [],
    }),

    // Parallel node outputs: each key has a single writer
    drugInteractions: Annotation<DrugInteractionResult[]>({
        reducer: (_prev, next) => next ?? _prev,
        default: () => [],
    }),
    completenessResult: Annotation<CompletenessResult | null>({
        reducer: (_prev: CompletenessResult | null, next: CompletenessResult | null) =>
            next ?? _prev,
        default: () => null,
    }),
    referralResult: Annotation<ReferralResult | null>({
        reducer: (_prev: ReferralResult | null, next: ReferralResult | null) =>
            next ?? _prev,
        default: () => null,
    }),

    // Formatted outputs (set by formatArtifacts)
    formattedPrescription: Annotation<FormattedPrescription[]>({
        reducer: (_prev: FormattedPrescription[], next: FormattedPrescription[]) =>
            next ?? _prev,
        default: () => [],
    }),
    labOrderSheet: Annotation<LabOrderItem[]>({
        reducer: (_prev: LabOrderItem[], next: LabOrderItem[]) => next ?? _prev,
        default: () => [],
    }),

    // Escalation
    escalation: Annotation<boolean>({
        reducer: (_prev: boolean, next: boolean) => next ?? _prev,
        default: () => false,
    }),
    escalationAcknowledged: Annotation<boolean>({
        reducer: (_prev: boolean, next: boolean) => next ?? _prev,
        default: () => false,
    }),

    // Checks that couldn't run; several parallel nodes may append, so concatenate
    warnings: Annotation<string[]>({
        reducer: (prev, next) => [...prev, ...(next ?? [])],
        default: () => [],
    }),

    // Error
    error: Annotation<string | null>({
        reducer: (_prev: string | null, next: string | null) => next ?? _prev,
        default: () => null,
    }),
});

export type AgentGraphState = typeof AgentStateAnnotation.State;
