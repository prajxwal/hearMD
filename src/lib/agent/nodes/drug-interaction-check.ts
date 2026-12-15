/**
 * drugInteractionCheck node — AI-assisted, advisory drug-drug interaction screen.
 *
 * NLM retired the RxNav Interaction API in Jan 2024, so there is no free
 * authoritative source. Results are labelled advisory in the UI; a licensed
 * database (e.g. DrugBank) is the upgrade path.
 */

import { z } from "zod";
import { resolveAlias } from "@/lib/medications";
import { getAgentLlm } from "../llm";
import type { AgentGraphState } from "../state";
import type { DrugInteractionResult } from "../types";

const InteractionSchema = z.object({
    interactions: z
        .array(
            z.object({
                drug1: z.string().describe("First drug, as written in the prescription"),
                drug2: z.string().describe("Second drug, as written in the prescription"),
                severity: z
                    .enum(["major", "moderate", "minor"])
                    .describe("major = avoid the combination or serious harm likely; moderate = monitor or adjust; minor = little clinical effect"),
                description: z.string().describe("One or two sentences: the effect and what the doctor should do"),
            })
        )
        .describe("Clinically significant interactions between the prescribed drugs; empty if none"),
});

const INTERACTION_PROMPT = `You are a clinical pharmacology assistant for an Indian OPD.

You receive the medications on one prescription. Indian brand names may be used; a generic name is given in brackets where known.

List drug-drug interactions between these medications that are well established in standard references (BNF, Stockley's, Lexicomp).

RULES:
- Only report interactions you are confident are documented. Never speculate.
- Check every pair once. Use the drug names exactly as written in the prescription.
- Duplicate therapy (two drugs of the same class, e.g. two NSAIDs) counts as an interaction.
- If there are no significant interactions, return an empty list.`;

export async function drugInteractionCheckNode(
    state: AgentGraphState
): Promise<Partial<AgentGraphState>> {
    const prescription = state.consultation?.prescription ?? [];
    const names = prescription.map((m) => m.name).filter(Boolean);
    if (names.length < 2) return { drugInteractions: [] };

    const llm = getAgentLlm();
    if (!llm) {
        return { drugInteractions: [], warnings: ["Drug interaction check unavailable (AI not configured). Review interactions manually."] };
    }

    try {
        const list = names
            .map((n) => {
                const generic = resolveAlias(n);
                return generic.toLowerCase() !== n.toLowerCase() ? `- ${n} [${generic}]` : `- ${n}`;
            })
            .join("\n");

        const result = await llm.withStructuredOutput(InteractionSchema).invoke([
            { role: "system", content: INTERACTION_PROMPT },
            { role: "user", content: `MEDICATIONS:\n${list}` },
        ]);

        return { drugInteractions: result.interactions as DrugInteractionResult[] };
    } catch (err) {
        console.error("Drug interaction check failed:", err);
        return { drugInteractions: [], warnings: ["Drug interaction check failed. Review interactions manually."] };
    }
}
