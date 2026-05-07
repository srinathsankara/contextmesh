// ─────────────────────────────────────────────
//  ContextMesh  –  SQLite Schema & DB Setup
// ─────────────────────────────────────────────

import Database from "better-sqlite3";
import path from "path";
import fs from "fs";
import { Decision, DecisionInsert } from "../types";
import crypto from "crypto";

const DB_DIR = process.env.CONTEXTMESH_DB_DIR || path.join(process.env.HOME || process.env.USERPROFILE || ".", ".contextmesh");
const DB_PATH = path.join(DB_DIR, "contextmesh.db");

let _db: Database.Database | null = null;

export function getDb(): Database.Database {
  if (_db) return _db;

  // Ensure data directory exists
  if (!fs.existsSync(DB_DIR)) {
    fs.mkdirSync(DB_DIR, { recursive: true });
  }

  _db = new Database(DB_PATH);
  _db.pragma("journal_mode = WAL");
  _db.pragma("foreign_keys = ON");

  // Create tables
  _db.exec(`
    CREATE TABLE IF NOT EXISTS decisions (
      id          TEXT PRIMARY KEY,
      title       TEXT NOT NULL,
      context     TEXT NOT NULL,
      decision    TEXT NOT NULL,
      reasoning   TEXT NOT NULL,
      alternatives TEXT NOT NULL DEFAULT '',
      outcome     TEXT DEFAULT '',
      tags        TEXT NOT NULL DEFAULT '',
      source      TEXT NOT NULL DEFAULT 'manual',
      project     TEXT DEFAULT '',
      decided_by  TEXT DEFAULT '',
      created_at  TEXT NOT NULL,
      updated_at  TEXT NOT NULL
    );

    -- Standalone FTS5 table: stores decision_id + all searchable text
    CREATE VIRTUAL TABLE IF NOT EXISTS decisions_fts
      USING fts5(
        decision_id UNINDEXED,
        title,
        context,
        decision_text,
        reasoning,
        alternatives,
        tags,
        project
      );

    CREATE TRIGGER IF NOT EXISTS decisions_ai AFTER INSERT ON decisions BEGIN
      INSERT INTO decisions_fts(decision_id, title, context, decision_text, reasoning, alternatives, tags, project)
      VALUES (new.id, new.title, new.context, new.decision, new.reasoning, new.alternatives, new.tags, new.project);
    END;

    CREATE TRIGGER IF NOT EXISTS decisions_au AFTER UPDATE ON decisions BEGIN
      DELETE FROM decisions_fts WHERE decision_id = old.id;
      INSERT INTO decisions_fts(decision_id, title, context, decision_text, reasoning, alternatives, tags, project)
      VALUES (new.id, new.title, new.context, new.decision, new.reasoning, new.alternatives, new.tags, new.project);
    END;

    CREATE TRIGGER IF NOT EXISTS decisions_ad AFTER DELETE ON decisions BEGIN
      DELETE FROM decisions_fts WHERE decision_id = old.id;
    END;
  `);

  return _db;
}

export function dbPath(): string {
  return DB_PATH;
}

export function closeDb(): void {
  if (_db) {
    _db.close();
    _db = null;
  }
}
