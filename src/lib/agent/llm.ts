import { ChatGroq } from "@langchain/groq";

export const AGENT_MODEL = "openai/gpt-oss-120b";

/** Shared chat model for agent nodes; null when GROQ_API_KEY is missing. */
export function getAgentLlm(): ChatGroq | null {
    const apiKey = process.env.GROQ_API_KEY;
    if (!apiKey) return null;
    // Bounded so one slow Groq call can't eat the whole serverless function budget
    return new ChatGroq({ apiKey, model: AGENT_MODEL, temperature: 0.1, timeout: 30_000, maxRetries: 1 });
}
