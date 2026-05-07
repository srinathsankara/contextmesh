// ─────────────────────────────────────────────
//  ContextMesh  –  MCP Server
//  Exposes organizational memory to any AI agent
//  that supports the Model Context Protocol.
// ─────────────────────────────────────────────

import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import {
  insertDecision,
  searchDecisions,
  listDecisions,
  filterDecisions,
  getDecisionById,
  updateOutcome,
  getStats,
} from "./db/queries";
import { extractDecisions } from "./extractors/claude-extractor";
import { dbPath } from "./db/schema";

export function createServer(): McpServer {
  const server = new McpServer({
    name: "contextmesh",
    version: "1.0.0",
  });

  // ── Tool: capture_decision ─────────────────────────────────────────────
  server.tool(
    "capture_decision",
    "Capture a decision with its full context and reasoning. Use this when your team makes an important choice — architecture, product direction, process, tooling, etc.",
    {
      title: z.string().describe("Short label for the decision (max 10 words)"),
      context: z.string().describe("What situation or problem led to this decision?"),
      decision: z.string().describe("What was decided?"),
      reasoning: z.string().describe("Why was this choice made? What is the rationale?"),
      alternatives: z.string().optional().describe("What other options were considered and why were they rejected?"),
      tags: z.string().optional().describe("Relevant keywords, comma-separated (e.g. 'architecture,database,performance')"),
      project: z.string().optional().describe("Which project, team, or area does this apply to?"),
      decided_by: z.string().optional().describe("Who made this decision? (names or roles)"),
      source: z.string().optional().describe("Where does this come from? (slack, meeting, email, manual)"),
    },
    async (args) => {
      const saved = insertDecision({
        title: args.title,
        context: args.context,
        decision: args.decision,
        reasoning: args.reasoning,
        alternatives: args.alternatives,
        tags: args.tags,
        project: args.project,
        decided_by: args.decided_by,
        source: args.source ?? "manual",
      });

      return {
        content: [
          {
            type: "text",
            text: `✅ Decision captured!\n\nID: ${saved.id}\nTitle: ${saved.title}\nProject: ${saved.project || "—"}\nTags: ${saved.tags || "—"}\n\nThis decision is now part of your organizational memory and will be available to all AI agents connected to ContextMesh.`,
          },
        ],
      };
    }
  );

  // ── Tool: query_context ────────────────────────────────────────────────
  server.tool(
    "query_context",
    "Search your organization's memory for relevant decisions, reasoning, and context. Use this BEFORE starting any task to find relevant past decisions that might affect your work.",
    {
      query: z.string().describe("What are you looking for? Use natural keywords — e.g. 'why did we choose PostgreSQL', 'authentication approach', 'API versioning'"),
      limit: z.number().optional().default(5).describe("Maximum number of results (default: 5)"),
    },
    async (args) => {
      const results = searchDecisions(args.query, args.limit ?? 5);

      if (results.decisions.length === 0) {
        return {
          content: [
            {
              type: "text",
              text: `No decisions found for: "${args.query}"\n\nTip: Try broader keywords, or use list_decisions to see everything.`,
            },
          ],
        };
      }

      const formatted = results.decisions.map((d, i) => {
        return [
          `─── ${i + 1}. ${d.title} ───`,
          `📁 Project: ${d.project || "—"}  |  🏷️  Tags: ${d.tags || "—"}  |  📅 ${d.created_at.slice(0, 10)}`,
          ``,
          `**Context:** ${d.context}`,
          `**Decision:** ${d.decision}`,
          `**Reasoning:** ${d.reasoning}`,
          d.alternatives ? `**Alternatives Rejected:** ${d.alternatives}` : "",
          d.outcome ? `**Outcome:** ${d.outcome}` : "",
          d.decided_by ? `**Decided by:** ${d.decided_by}` : "",
          `**ID:** ${d.id}`,
        ].filter(Boolean).join("\n");
      }).join("\n\n");

      return {
        content: [
          {
            type: "text",
            text: `Found ${results.total} decision(s) for: "${args.query}"\n\n${formatted}`,
          },
        ],
      };
    }
  );

  // ── Tool: ingest_content ───────────────────────────────────────────────
  server.tool(
    "ingest_content",
    "Paste raw text from any source (Slack thread, meeting notes, email, PR description, document) and ContextMesh will automatically extract and save all decisions found within it.",
    {
      content: z.string().describe("The raw text to extract decisions from. Can be a Slack thread, meeting transcript, email, PR description, etc."),
      source: z.string().optional().describe("Where is this from? (slack, meeting, email, pr, document, etc.)"),
      project: z.string().optional().describe("Which project or team does this content relate to?"),
    },
    async (args) => {
      const extracted = await extractDecisions(args.content, args.source ?? "ingest");

      if (extracted.length === 0) {
        return {
          content: [
            {
              type: "text",
              text: `No decisions found in the provided content.\n\nIf you believe there are decisions present, try:\n- Adding more context to the text\n- Using capture_decision to add them manually`,
            },
          ],
        };
      }

      // Save all extracted decisions
      const saved = extracted.map((d) =>
        insertDecision({ ...d, project: args.project ?? d.project })
      );

      const summary = saved.map((d, i) => `  ${i + 1}. [${d.id.slice(0, 8)}] ${d.title}`).join("\n");

      return {
        content: [
          {
            type: "text",
            text: `✅ Ingested ${saved.length} decision(s) from ${args.source ?? "content"}:\n\n${summary}\n\nAll decisions are now searchable via query_context.`,
          },
        ],
      };
    }
  );

  // ── Tool: list_decisions ───────────────────────────────────────────────
  server.tool(
    "list_decisions",
    "List recent decisions from organizational memory. Optionally filter by project, tag, or source.",
    {
      limit: z.number().optional().default(10).describe("How many decisions to return (default: 10)"),
      project: z.string().optional().describe("Filter by project name"),
      tag: z.string().optional().describe("Filter by tag"),
      source: z.string().optional().describe("Filter by source (slack, meeting, manual, etc.)"),
    },
    async (args) => {
      const decisions = (args.project || args.tag || args.source)
        ? filterDecisions({ project: args.project, tag: args.tag, source: args.source, limit: args.limit })
        : listDecisions(args.limit ?? 10);

      if (decisions.length === 0) {
        return {
          content: [{ type: "text", text: "No decisions found. Start capturing decisions with capture_decision or ingest_content." }],
        };
      }

      const formatted = decisions.map((d) =>
        `[${d.id.slice(0, 8)}] ${d.created_at.slice(0, 10)} | ${d.project || "—"} | ${d.title}`
      ).join("\n");

      return {
        content: [{ type: "text", text: `${decisions.length} decision(s):\n\n${formatted}` }],
      };
    }
  );

  // ── Tool: get_decision ─────────────────────────────────────────────────
  server.tool(
    "get_decision",
    "Get the full details of a specific decision by its ID.",
    {
      id: z.string().describe("The decision ID (from list_decisions or query_context)"),
    },
    async (args) => {
      // Support short IDs (first 8 chars)
      const all = listDecisions(1000);
      const decision = all.find((d) => d.id === args.id || d.id.startsWith(args.id))
        ?? getDecisionById(args.id);

      if (!decision) {
        return {
          content: [{ type: "text", text: `Decision not found: ${args.id}` }],
        };
      }

      const details = [
        `# ${decision.title}`,
        ``,
        `**ID:** ${decision.id}`,
        `**Project:** ${decision.project || "—"}`,
        `**Source:** ${decision.source}`,
        `**Decided by:** ${decision.decided_by || "—"}`,
        `**Tags:** ${decision.tags || "—"}`,
        `**Date:** ${decision.created_at.slice(0, 10)}`,
        ``,
        `## Context`,
        decision.context,
        ``,
        `## Decision`,
        decision.decision,
        ``,
        `## Reasoning`,
        decision.reasoning,
        ``,
        decision.alternatives ? `## Alternatives Considered\n${decision.alternatives}\n` : "",
        decision.outcome ? `## Outcome\n${decision.outcome}\n` : "",
      ].filter(Boolean).join("\n");

      return {
        content: [{ type: "text", text: details }],
      };
    }
  );

  // ── Tool: update_outcome ───────────────────────────────────────────────
  server.tool(
    "update_outcome",
    "Record what actually happened as a result of a past decision. This closes the feedback loop and makes your memory more valuable over time.",
    {
      id: z.string().describe("The decision ID to update"),
      outcome: z.string().describe("What happened as a result of this decision? Was it the right call?"),
    },
    async (args) => {
      const all = listDecisions(1000);
      const decision = all.find((d) => d.id === args.id || d.id.startsWith(args.id));

      if (!decision) {
        return {
          content: [{ type: "text", text: `Decision not found: ${args.id}` }],
        };
      }

      updateOutcome(decision.id, args.outcome);

      return {
        content: [
          {
            type: "text",
            text: `✅ Outcome recorded for: "${decision.title}"\n\nOutcome: ${args.outcome}`,
          },
        ],
      };
    }
  );

  // ── Tool: memory_stats ─────────────────────────────────────────────────
  server.tool(
    "memory_stats",
    "Get statistics about your organizational memory — how many decisions are captured, broken down by source and project.",
    {},
    async () => {
      const stats = getStats();

      const bySource = Object.entries(stats.by_source)
        .map(([k, v]) => `  ${k}: ${v}`)
        .join("\n") || "  none yet";

      const byProject = Object.entries(stats.by_project)
        .map(([k, v]) => `  ${k}: ${v}`)
        .join("\n") || "  none yet";

      return {
        content: [
          {
            type: "text",
            text: [
              `🧠 ContextMesh Memory Stats`,
              ``,
              `Total decisions: ${stats.total}`,
              `DB location: ${dbPath()}`,
              ``,
              `By source:`,
              bySource,
              ``,
              `By project:`,
              byProject,
            ].join("\n"),
          },
        ],
      };
    }
  );

  return server;
}
