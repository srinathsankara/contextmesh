// ─────────────────────────────────────────────
//  ContextMesh  –  DB Query Helpers
// ─────────────────────────────────────────────

import crypto from "crypto";
import { getDb } from "./schema";
import { Decision, DecisionInsert, QueryResult } from "../types";

function now(): string {
  return new Date().toISOString();
}

function newId(): string {
  return crypto.randomUUID();
}

// ── Insert a new decision ──────────────────────────────────────────────────
export function insertDecision(input: DecisionInsert): Decision {
  const db = getDb();
  const id = newId();
  const ts = now();

  const decision: Decision = {
    id,
    title: input.title,
    context: input.context,
    decision: input.decision,
    reasoning: input.reasoning,
    alternatives: input.alternatives ?? "",
    outcome: input.outcome ?? "",
    tags: input.tags ?? "",
    source: input.source ?? "manual",
    project: input.project ?? "",
    decided_by: input.decided_by ?? "",
    created_at: ts,
    updated_at: ts,
  };

  const stmt = db.prepare(`
    INSERT INTO decisions
      (id, title, context, decision, reasoning, alternatives, outcome, tags, source, project, decided_by, created_at, updated_at)
    VALUES
      (@id, @title, @context, @decision, @reasoning, @alternatives, @outcome, @tags, @source, @project, @decided_by, @created_at, @updated_at)
  `);

  stmt.run(decision);
  return decision;
}

// ── Full-text search ───────────────────────────────────────────────────────
export function searchDecisions(query: string, limit = 10): QueryResult {
  const db = getDb();

  // Sanitize query for FTS5: wrap in quotes if it has no operators
  const ftsQuery = query.includes('"') || query.includes('*') || query.includes(' OR ') || query.includes(' AND ')
    ? query
    : query.split(/\s+/).filter(Boolean).map(w => `"${w}"`).join(" OR ");

  let rows: Decision[];
  try {
    rows = db.prepare(`
      SELECT d.*
      FROM decisions d
      INNER JOIN decisions_fts fts ON d.id = fts.decision_id
      WHERE decisions_fts MATCH ?
      ORDER BY rank
      LIMIT ?
    `).all(ftsQuery, limit) as Decision[];
  } catch {
    // Fallback to LIKE search if FTS fails
    rows = db.prepare(`
      SELECT * FROM decisions
      WHERE title LIKE ? OR context LIKE ? OR decision LIKE ? OR reasoning LIKE ? OR tags LIKE ?
      ORDER BY created_at DESC
      LIMIT ?
    `).all(...Array(5).fill(`%${query}%`), limit) as Decision[];
  }

  return { decisions: rows, total: rows.length, query };
}

// ── Keyword / tag / project filter ────────────────────────────────────────
export function filterDecisions(opts: {
  project?: string;
  tag?: string;
  source?: string;
  limit?: number;
}): Decision[] {
  const db = getDb();
  const conditions: string[] = [];
  const params: (string | number)[] = [];

  if (opts.project) {
    conditions.push("project LIKE ?");
    params.push(`%${opts.project}%`);
  }
  if (opts.tag) {
    conditions.push("tags LIKE ?");
    params.push(`%${opts.tag}%`);
  }
  if (opts.source) {
    conditions.push("source = ?");
    params.push(opts.source);
  }

  const where = conditions.length ? `WHERE ${conditions.join(" AND ")}` : "";
  const sql = `SELECT * FROM decisions ${where} ORDER BY created_at DESC LIMIT ?`;
  params.push(opts.limit ?? 20);

  return db.prepare(sql).all(...params) as Decision[];
}

// ── List recent decisions ──────────────────────────────────────────────────
export function listDecisions(limit = 20): Decision[] {
  const db = getDb();
  return db.prepare(
    "SELECT * FROM decisions ORDER BY created_at DESC LIMIT ?"
  ).all(limit) as Decision[];
}

// ── Get single decision by ID ──────────────────────────────────────────────
export function getDecisionById(id: string): Decision | null {
  const db = getDb();
  const row = db.prepare("SELECT * FROM decisions WHERE id = ?").get(id);
  return (row as Decision) ?? null;   // better-sqlite3 returns undefined (not null) on no match
}

// ── Update outcome of a decision ──────────────────────────────────────────
export function updateOutcome(id: string, outcome: string): boolean {
  const db = getDb();
  const result = db.prepare(
    "UPDATE decisions SET outcome = ?, updated_at = ? WHERE id = ?"
  ).run(outcome, now(), id);
  return result.changes > 0;
}

// ── Stats ──────────────────────────────────────────────────────────────────
export function getStats(): { total: number; by_source: Record<string, number>; by_project: Record<string, number> } {
  const db = getDb();
  const total = (db.prepare("SELECT COUNT(*) as cnt FROM decisions").get() as { cnt: number }).cnt;

  const bySource = db.prepare(
    "SELECT source, COUNT(*) as cnt FROM decisions GROUP BY source"
  ).all() as { source: string; cnt: number }[];

  const byProject = db.prepare(
    "SELECT project, COUNT(*) as cnt FROM decisions WHERE project != '' GROUP BY project"
  ).all() as { project: string; cnt: number }[];

  return {
    total,
    by_source: Object.fromEntries(bySource.map((r) => [r.source, r.cnt])),
    by_project: Object.fromEntries(byProject.map((r) => [r.project, r.cnt])),
  };
}
