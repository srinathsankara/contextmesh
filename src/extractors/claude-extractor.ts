// ─────────────────────────────────────────────
//  ContextMesh  –  Claude-Powered Extractor
//  Turns raw text (Slack threads, meeting notes,
//  emails, PRs, docs) into structured decisions.
// ─────────────────────────────────────────────

import Anthropic from "@anthropic-ai/sdk";
import { DecisionInsert } from "../types";

const client = new Anthropic({
  apiKey: process.env.ANTHROPIC_API_KEY,
});

const SYSTEM_PROMPT = `You are ContextMesh's knowledge extraction engine.

Your job is to read raw text (Slack threads, meeting notes, emails, PR descriptions, documents, or any other source) and extract DECISIONS that were made — along with the full reasoning context behind them.

A "decision" is anything where:
- A choice was made between alternatives
- A direction was set
- A problem was resolved in a specific way
- A design, architecture, or process choice was made
- A priority or trade-off was established

For EACH decision found, extract:
1. title: A short, clear label (max 10 words)
2. context: The situation / problem that led to this decision (1–3 sentences)
3. decision: What was actually decided (1–2 sentences)
4. reasoning: WHY this choice was made — the core rationale (2–5 sentences)
5. alternatives: What other options were considered and WHY they were rejected
6. tags: 3–5 relevant keywords, comma-separated
7. decided_by: Names/roles of who made the decision (if mentioned)
8. project: The project, team, or area this applies to (if mentioned)

Rules:
- Extract ONLY real decisions with actual reasoning, not vague statements
- If no reasoning is given, still capture what can be inferred from context
- Do NOT invent information — use only what's in the text
- If no decisions are found, return an empty array
- Output valid JSON only — no markdown, no explanation

Output format:
{
  "decisions": [
    {
      "title": "...",
      "context": "...",
      "decision": "...",
      "reasoning": "...",
      "alternatives": "...",
      "tags": "...",
      "decided_by": "...",
      "project": "..."
    }
  ]
}`;

export async function extractDecisions(
  rawText: string,
  source: string = "ingest"
): Promise<DecisionInsert[]> {
  const response = await client.messages.create({
    model: "claude-opus-4-5",
    max_tokens: 4096,
    system: SYSTEM_PROMPT,
    messages: [
      {
        role: "user",
        content: `Extract all decisions from this text:\n\n---\n${rawText}\n---`,
      },
    ],
  });

  const text = response.content[0].type === "text" ? response.content[0].text : "";

  try {
    // Strip any accidental markdown code fences
    const clean = text.replace(/```json\n?/g, "").replace(/```\n?/g, "").trim();
    const parsed = JSON.parse(clean) as { decisions: Omit<DecisionInsert, "source">[] };

    return parsed.decisions.map((d) => ({
      ...d,
      source,
      alternatives: d.alternatives ?? "",
      tags: d.tags ?? "",
    }));
  } catch {
    throw new Error(`Failed to parse Claude response: ${text.slice(0, 200)}`);
  }
}

// ── Enrich a decision with AI-generated reasoning ────────────────────────
export async function enrichDecision(partial: Partial<DecisionInsert>): Promise<Partial<DecisionInsert>> {
  if (partial.reasoning && partial.reasoning.length > 50) {
    return partial; // Already has reasoning, skip
  }

  const prompt = `Given this decision:
Title: ${partial.title}
Context: ${partial.context}
Decision: ${partial.decision}

Generate a concise reasoning explanation (2-3 sentences) for WHY this decision makes sense.
Also suggest 3-5 relevant tags (comma-separated).
Output JSON: { "reasoning": "...", "tags": "..." }`;

  const response = await client.messages.create({
    model: "claude-haiku-4-5",
    max_tokens: 512,
    messages: [{ role: "user", content: prompt }],
  });

  const text = response.content[0].type === "text" ? response.content[0].text : "{}";
  try {
    const clean = text.replace(/```json\n?/g, "").replace(/```\n?/g, "").trim();
    const enriched = JSON.parse(clean) as { reasoning?: string; tags?: string };
    return { ...partial, ...enriched };
  } catch {
    return partial;
  }
}
