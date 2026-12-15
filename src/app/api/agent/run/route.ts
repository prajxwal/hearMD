/**
 * POST /api/agent/run — Invoke the LangGraph post-consultation agent,
 * or resume a run paused for escalation (body: { consultationId, threadId, action }).
 *
 * The agent runs after a consultation is completed, performing:
 * - Drug interaction screen (LLM, advisory)
 * - Note completeness validation (LLM)
 * - Referral detection + letter generation (LLM)
 * - Prescription formatting + lab order sheet (data transforms)
 */

import { NextResponse } from "next/server";
import { Command, isInterrupted } from "@langchain/langgraph";
import { createClient as createServerSupabaseClient } from "@/lib/supabase/server";
import { createClient } from "@supabase/supabase-js";
import { getAgentGraph, deleteAgentThread } from "@/lib/agent/graph";
import type { AgentOutput } from "@/lib/agent/types";
import { createRateLimiter, rateLimitResponse } from "@/lib/rate-limit";

// Each run makes 3 Groq calls; keep one doctor from draining the shared Groq quota
const limiter = createRateLimiter(10, 15 * 60 * 1000);

// 3 LLM calls (30s timeout each, run in parallel) plus DB work
export const maxDuration = 60;

/**
 * POST /api/agent/run
 *
 * Body: { consultationId: string }
 * Returns: AgentOutput
 */
export async function POST(request: Request) {
    // Auth check
    const supabase = await createServerSupabaseClient();
    const {
        data: { user },
    } = await supabase.auth.getUser();

    if (!user) {
        return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    const { allowed, resetIn } = limiter.check(user.id);
    if (!allowed) return rateLimitResponse(resetIn, 10);

    // Parse request
    let consultationId: string;
    let action: string | undefined;
    let threadId: string | undefined;

    try {
        const body = await request.json();
        consultationId = body.consultationId;
        action = body.action; // "acknowledge" or "override" for resume
        threadId = body.threadId; // Required for resume
    } catch {
        return NextResponse.json({ error: "Invalid request body" }, { status: 400 });
    }

    if (!consultationId) {
        return NextResponse.json({ error: "consultationId is required" }, { status: 400 });
    }

    // The agent reads and writes with the service role, which bypasses RLS:
    // check through RLS that this doctor owns the consultation (and the thread being resumed)
    const { data: owned } = await supabase
        .from("consultations")
        .select("id, agent_thread_id")
        .eq("id", consultationId)
        .maybeSingle();
    if (!owned) {
        return NextResponse.json({ error: "Consultation not found" }, { status: 404 });
    }
    if (threadId && threadId !== owned.agent_thread_id) {
        return NextResponse.json({ error: "Invalid thread" }, { status: 403 });
    }

    if (action !== undefined && action !== "acknowledged" && action !== "override") {
        return NextResponse.json({ error: "Invalid action" }, { status: 400 });
    }
    if (action && !threadId) {
        return NextResponse.json({ error: "threadId is required to resume" }, { status: 400 });
    }

    const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL;
    const supabaseServiceKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
    if (!supabaseUrl || !supabaseServiceKey) {
        return NextResponse.json({ error: "Server not configured" }, { status: 503 });
    }
    const adminSupabase = createClient(supabaseUrl, supabaseServiceKey);
    const saveOutput = (patch: Record<string, unknown>) =>
        adminSupabase
            .from("consultations")
            .update({ ...patch, updated_at: new Date().toISOString() })
            .eq("id", consultationId);

    try {
        const agentGraph = await getAgentGraph();
        const runThreadId = threadId || `agent-${consultationId}-${Date.now()}`;
        const config = { configurable: { thread_id: runThreadId } };

        let result;
        if (action) {
            // Doctor reviewed the escalation: continue the paused run
            result = await agentGraph.invoke(new Command({ resume: action }), config);
        } else {
            await saveOutput({
                agent_thread_id: runThreadId,
                agent_output: { status: "running", runAt: new Date().toISOString() },
            });
            result = await agentGraph.invoke({ consultationId }, config);
        }

        // LangGraph 1.x reports interrupt() in the result (__interrupt__), it does not throw
        const paused = isInterrupted(result);
        const status: AgentOutput["status"] = paused ? "escalated" : result.error ? "error" : "completed";
        const agentOutput = stateToAgentOutput(result, status);

        await saveOutput({ agent_output: agentOutput });
        // A paused run must keep its checkpoints to resume; finished ones don't need them
        if (!paused) await deleteAgentThread(runThreadId);

        return NextResponse.json(agentOutput, { status: status === "error" ? 500 : 200 });
    } catch (err) {
        console.error("Agent run error:", err);
        const agentOutput: AgentOutput = {
            status: "error",
            error: err instanceof Error ? err.message : "Agent execution failed",
            runAt: new Date().toISOString(),
            drugInteractions: [],
            completenessResult: null,
            referralResult: null,
            formattedPrescription: [],
            labOrderSheet: [],
            escalation: false,
            escalationAcknowledged: false,
        };
        // Don't leave the consultation stuck on "running"
        await saveOutput({ agent_output: agentOutput });
        return NextResponse.json(agentOutput, { status: 500 });
    }
}

/**
 * Convert the LangGraph state to a serializable AgentOutput.
 */
function stateToAgentOutput(
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    state: Record<string, any>,
    status: AgentOutput["status"]
): AgentOutput {
    return {
        status,
        runAt: new Date().toISOString(),
        drugInteractions: state.drugInteractions || [],
        completenessResult: state.completenessResult || null,
        referralResult: state.referralResult || null,
        formattedPrescription: state.formattedPrescription || [],
        labOrderSheet: state.labOrderSheet || [],
        escalation: state.escalation || false,
        escalationAcknowledged: state.escalationAcknowledged || false,
        warnings: state.warnings?.length ? state.warnings : undefined,
        error: state.error || undefined,
    };
}
