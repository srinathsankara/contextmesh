// ─────────────────────────────────────────────
//  ContextMesh  –  Shared Types
// ─────────────────────────────────────────────

export interface Decision {
  id: string;
  title: string;
  context: string;           // What situation led to this decision?
  decision: string;          // What was decided?
  reasoning: string;         // Why was this chosen?
  alternatives: string;      // What alternatives were considered and rejected?
  outcome?: string;          // What happened as a result? (filled in later)
  tags: string;              // Comma-separated tags
  source: string;            // Where did this come from? (slack, meeting, manual, etc.)
  project?: string;          // Which project/area does this belong to?
  decided_by?: string;       // Who made this decision?
  created_at: string;        // ISO timestamp
  updated_at: string;
}

export interface DecisionInsert {
  title: string;
  context: string;
  decision: string;
  reasoning: string;
  alternatives?: string;
  outcome?: string;
  tags?: string;
  source?: string;
  project?: string;
  decided_by?: string;
}

export interface QueryResult {
  decisions: Decision[];
  total: number;
  query: string;
}

export interface IngestResult {
  extracted: DecisionInsert[];
  saved: Decision[];
  raw_text: string;
  source: string;
}
