/**
 * LangGraph StateGraph definition for the hearMD Post-Consultation Agent.
 *
 * Graph topology:
 *   START → fetchContext → (error? END) → [drugInteractionCheck, noteCompletenessCheck, referralDetection] (parallel)
 *         → assembleOutput → (escalation?) → formatArtifacts → END
 *
 * Uses PostgresSaver checkpointer for durable HITL on serverless (Vercel).
 */

import { StateGraph, START, END } from "@langchain/langgraph";
import { PostgresSaver } from "@langchain/langgraph-checkpoint-postgres";
import pg from "pg";

import { AgentStateAnnotation, type AgentGraphState } from "./state";

import { fetchContextNode } from "./nodes/fetch-context";
import { drugInteractionCheckNode } from "./nodes/drug-interaction-check";
import { noteCompletenessCheckNode } from "./nodes/note-completeness-check";
import { referralDetectionNode } from "./nodes/referral-detection";
import { assembleOutputNode } from "./nodes/assemble-output";
import { escalationNode } from "./nodes/escalation";
import { formatArtifactsNode } from "./nodes/format-artifacts";

// ── Conditional Edge: should escalate? ──────────────────────

function shouldEscalate(state: AgentGraphState): string[] {
    if (state.escalation) {
        return ["escalationNode"];
    }
    return ["formatArtifacts"];
}

// ── Graph Builder ───────────────────────────────────────────

const graph = new StateGraph(AgentStateAnnotation)
    // Nodes
    .addNode("fetchContext", fetchContextNode)
    .addNode("drugInteractionCheck", drugInteractionCheckNode)
    .addNode("noteCompletenessCheck", noteCompletenessCheckNode)
    .addNode("referralDetection", referralDetectionNode)
    .addNode("assembleOutput", assembleOutputNode)
    .addNode("escalationNode", escalationNode)
    .addNode("formatArtifacts", formatArtifactsNode)

    // Edges: START → fetchContext
    .addEdge(START, "fetchContext")

    // Fan-out to the 3 checks, or stop if the consultation couldn't be loaded
    .addConditionalEdges("fetchContext", (state: AgentGraphState) =>
        state.error ? END : ["drugInteractionCheck", "noteCompletenessCheck", "referralDetection"]
    )

    // Fan-in: all 3 parallel nodes → assembleOutput
    .addEdge("drugInteractionCheck", "assembleOutput")
    .addEdge("noteCompletenessCheck", "assembleOutput")
    .addEdge("referralDetection", "assembleOutput")

    // Conditional: assembleOutput → escalation OR formatArtifacts
    .addConditionalEdges("assembleOutput", shouldEscalate)

    // escalationNode → formatArtifacts (after doctor resumes)
    .addEdge("escalationNode", "formatArtifacts")

    // formatArtifacts → END
    .addEdge("formatArtifacts", END);

// ── Compile with Postgres Checkpointer ──────────────────────

let _compiledGraph: ReturnType<typeof graph.compile> | null = null;
let _checkpointer: PostgresSaver | null = null;

/**
 * Get the compiled agent graph with PostgresSaver checkpointer.
 * Uses lazy initialization to avoid connecting to Postgres at import time.
 */
export async function getAgentGraph() {
    if (_compiledGraph) return _compiledGraph;

    const databaseUrl = process.env.DATABASE_URL;

    if (databaseUrl) {
        // Own schema: Supabase exposes `public` over the REST API, and checkpoints hold patient data
        // Small pool per serverless instance: Supabase's pooler allows only ~15 clients in total
        const pool = new pg.Pool({ connectionString: databaseUrl, max: 2 });
        const checkpointer = new PostgresSaver(pool, undefined, { schema: "langgraph" });
        await checkpointer.setup(); // Creates the checkpoint tables if needed
        _checkpointer = checkpointer;
        _compiledGraph = graph.compile({ checkpointer });
    } else {
        // Fallback: compile without checkpointer (HITL won't persist across requests)
        console.warn(
            "DATABASE_URL not set — agent compiled without checkpointer. HITL escalation will not work across serverless invocations."
        );
        _compiledGraph = graph.compile();
    }

    return _compiledGraph;
}

/** Drop a finished run's checkpoints; its result already lives in consultations.agent_output. */
export async function deleteAgentThread(threadId: string): Promise<void> {
    try {
        await _checkpointer?.deleteThread(threadId);
    } catch (err) {
        console.error("Failed to delete agent checkpoints:", err);
    }
}
