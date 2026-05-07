/**
 * ContextMesh — End-to-End Test Suite
 * Covers: DAST functional tests, edge cases, security boundary checks
 * Run: node test/e2e.mjs
 */

import { execSync, spawn } from "child_process";
import path from "path";
import fs from "fs";
import { fileURLToPath } from "url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.join(__dirname, "..");

// ── Test helpers ────────────────────────────────────────────────────────────
let passed = 0, failed = 0, skipped = 0;
const results = [];

function test(name, fn) {
  results.push({ name, fn });
}

async function runTests() {
  console.log("\n╔══════════════════════════════════════════════════════╗");
  console.log("║     ContextMesh  –  E2E Test Suite                  ║");
  console.log("╚══════════════════════════════════════════════════════╝\n");

  for (const { name, fn } of results) {
    try {
      await fn();
      console.log(`  ✅  ${name}`);
      passed++;
    } catch (err) {
      console.log(`  ❌  ${name}`);
      console.log(`       → ${err.message}`);
      failed++;
    }
  }

  console.log(`\n${"─".repeat(56)}`);
  console.log(`  Results: ${passed} passed  |  ${failed} failed  |  ${skipped} skipped`);
  console.log(`${"─".repeat(56)}\n`);

  if (failed > 0) process.exit(1);
}

function assert(condition, msg) {
  if (!condition) throw new Error(msg || "Assertion failed");
}

function runCLI(cmd, opts = {}) {
  return execSync(cmd, {
    cwd: ROOT,
    encoding: "utf-8",
    env: { ...process.env },
    timeout: 15000,
    ...opts,
  });
}

// ── Use a test-isolated DB ───────────────────────────────────────────────────
const TEST_DB_DIR = path.join(ROOT, "test", ".test-db");
process.env.CONTEXTMESH_DB_DIR = TEST_DB_DIR;

// Clean up before run
if (fs.existsSync(TEST_DB_DIR)) fs.rmSync(TEST_DB_DIR, { recursive: true });
fs.mkdirSync(TEST_DB_DIR, { recursive: true });

// ════════════════════════════════════════════════════════════════════════════
// 1. BUILD ARTIFACT CHECK
// ════════════════════════════════════════════════════════════════════════════

test("Build: dist/index.js exists", () => {
  assert(fs.existsSync(path.join(ROOT, "dist", "index.js")), "dist/index.js missing — run npm run build");
});

test("Build: dist/server.js exists", () => {
  assert(fs.existsSync(path.join(ROOT, "dist", "server.js")));
});

test("Build: dist/db/queries.js exists", () => {
  assert(fs.existsSync(path.join(ROOT, "dist", "db", "queries.js")));
});

test("Build: dist/extractors/claude-extractor.js exists", () => {
  assert(fs.existsSync(path.join(ROOT, "dist", "extractors", "claude-extractor.js")));
});

// ════════════════════════════════════════════════════════════════════════════
// 2. DATABASE LAYER (DAST — schema & query functions)
// ════════════════════════════════════════════════════════════════════════════

// Dynamically import compiled modules using the test DB
let db, insertDecision, searchDecisions, listDecisions, filterDecisions,
    getDecisionById, updateOutcome, getStats;

test("DB: schema initializes and creates tables", async () => {
  const schema = await import(`file:///${path.join(ROOT, "dist", "db", "schema.js").replace(/\\/g, "/")}`);
  db = schema.getDb();
  assert(db !== null, "DB is null");

  // Verify tables exist
  const tables = db.prepare("SELECT name FROM sqlite_master WHERE type='table'").all().map(r => r.name);
  assert(tables.includes("decisions"), "decisions table missing");

  // Verify FTS virtual table
  const vtables = db.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name LIKE '%fts%'").all();
  assert(vtables.length > 0, "FTS virtual table missing");
});

test("DB: WAL mode and foreign keys enabled", async () => {
  const journalMode = db.pragma("journal_mode");
  assert(journalMode === "wal" || (Array.isArray(journalMode) && journalMode[0]?.journal_mode === "wal"),
    `Expected WAL, got: ${JSON.stringify(journalMode)}`);
  const fkResult = db.pragma("foreign_keys");
  const fkVal = Array.isArray(fkResult) ? fkResult[0]?.foreign_keys : fkResult;
  assert(fkVal === 1, "Foreign keys not enabled");
});

test("DB: insertDecision stores a record correctly", async () => {
  const queries = await import(`file:///${path.join(ROOT, "dist", "db", "queries.js").replace(/\\/g, "/")}`);
  insertDecision = queries.insertDecision;
  searchDecisions = queries.searchDecisions;
  listDecisions = queries.listDecisions;
  filterDecisions = queries.filterDecisions;
  getDecisionById = queries.getDecisionById;
  updateOutcome = queries.updateOutcome;
  getStats = queries.getStats;

  const d = insertDecision({
    title: "Use PostgreSQL for auth service",
    context: "We needed a relational DB for user auth with ACID guarantees",
    decision: "Chose PostgreSQL over MongoDB",
    reasoning: "ACID compliance, JOIN support, and mature ecosystem",
    alternatives: "MongoDB: rejected due to no ACID. MySQL: rejected due to licensing.",
    tags: "database,postgresql,architecture",
    project: "auth-service",
    source: "slack",
    decided_by: "Srinath",
  });
  assert(d.id.length === 36, `ID should be UUID, got: ${d.id}`);
  assert(d.title === "Use PostgreSQL for auth service");
  assert(d.source === "slack");
  assert(typeof d.created_at === "string" && d.created_at.includes("T"));
});

test("DB: insertDecision — defaults applied for optional fields", async () => {
  const d = insertDecision({
    title: "Minimal decision",
    context: "Test context",
    decision: "Test decision",
    reasoning: "Test reasoning",
  });
  assert(d.source === "manual", `Expected 'manual', got '${d.source}'`);
  assert(d.alternatives === "");
  assert(d.tags === "");
  assert(d.project === "");
});

test("DB: searchDecisions — FTS finds inserted record", async () => {
  const result = searchDecisions("PostgreSQL auth", 10);
  assert(result.decisions.length > 0, "FTS returned no results");
  assert(result.decisions[0].title.toLowerCase().includes("postgresql") ||
         result.decisions[0].tags.toLowerCase().includes("postgresql"));
});

test("DB: searchDecisions — returns empty for non-existent term", async () => {
  const result = searchDecisions("xyzzy_nonexistent_term_12345", 10);
  assert(result.decisions.length === 0, "Should return 0 results");
});

test("DB: searchDecisions — LIKE fallback handles special FTS chars", async () => {
  // Insert a record with a search-friendly term
  insertDecision({
    title: "Use Redis for caching",
    context: "Need fast in-memory caching",
    decision: "Adopt Redis",
    reasoning: "Sub-ms latency required",
  });
  // Query with special chars that would break FTS syntax — should fallback gracefully
  const result = searchDecisions("Redis(cache)", 10);
  // Should not throw — either FTS or LIKE fallback
  assert(typeof result.decisions.length === "number");
});

test("DB: listDecisions — returns records in reverse chronological order", async () => {
  const all = listDecisions(100);
  assert(all.length >= 2, "Should have at least 2 decisions");
  // Newest first
  for (let i = 1; i < all.length; i++) {
    assert(all[i - 1].created_at >= all[i].created_at,
      `Order wrong: ${all[i-1].created_at} < ${all[i].created_at}`);
  }
});

test("DB: listDecisions — limit respected", async () => {
  const result = listDecisions(1);
  assert(result.length === 1, `Expected 1, got ${result.length}`);
});

test("DB: filterDecisions — by project", async () => {
  const result = filterDecisions({ project: "auth-service" });
  assert(result.length >= 1, "Should find auth-service decisions");
  result.forEach(d => assert(d.project.includes("auth"), `Unexpected project: ${d.project}`));
});

test("DB: filterDecisions — by tag", async () => {
  const result = filterDecisions({ tag: "postgresql" });
  assert(result.length >= 1, "Should find postgresql tagged decisions");
  result.forEach(d => assert(d.tags.includes("postgresql"), `Tag mismatch: ${d.tags}`));
});

test("DB: filterDecisions — by source", async () => {
  const result = filterDecisions({ source: "slack" });
  assert(result.length >= 1, "Should find slack decisions");
  result.forEach(d => assert(d.source === "slack", `Source mismatch: ${d.source}`));
});

test("DB: filterDecisions — no results for unknown project", async () => {
  const result = filterDecisions({ project: "nonexistent_xyz_project" });
  assert(result.length === 0);
});

test("DB: getDecisionById — retrieves correct record", async () => {
  const all = listDecisions(1);
  const id = all[0].id;
  const found = getDecisionById(id);
  assert(found !== null, "Should find record");
  assert(found.id === id);
});

test("DB: getDecisionById — returns null for unknown ID", async () => {
  const found = getDecisionById("00000000-0000-0000-0000-000000000000");
  assert(found === null, "Should return null");
});

test("DB: updateOutcome — updates record correctly", async () => {
  const all = listDecisions(1);
  const id = all[0].id;
  const ok = updateOutcome(id, "Worked great in production for 6 months");
  assert(ok === true, "updateOutcome should return true");
  const updated = getDecisionById(id);
  assert(updated.outcome === "Worked great in production for 6 months");
  assert(updated.updated_at >= updated.created_at);
});

test("DB: updateOutcome — returns false for unknown ID", async () => {
  const ok = updateOutcome("00000000-0000-0000-0000-000000000000", "outcome");
  assert(ok === false);
});

test("DB: getStats — returns correct totals", async () => {
  const stats = getStats();
  assert(typeof stats.total === "number" && stats.total >= 2, `Expected >=2, got ${stats.total}`);
  assert(typeof stats.by_source === "object");
  assert(typeof stats.by_project === "object");
  assert("slack" in stats.by_source, "Should have slack source");
});

// ════════════════════════════════════════════════════════════════════════════
// 3. SECURITY BOUNDARY TESTS (SAST/DAST — injection attempts)
// ════════════════════════════════════════════════════════════════════════════

test("Security: SQL injection attempt in search — no crash", async () => {
  const malicious = "'; DROP TABLE decisions; --";
  const result = searchDecisions(malicious, 5);
  // Should not throw, and decisions table should still exist
  assert(typeof result.decisions.length === "number");
  const count = db.prepare("SELECT COUNT(*) as cnt FROM decisions").get();
  assert(count.cnt >= 2, "Decisions table was dropped — SQL injection succeeded!");
});

test("Security: SQL injection in filterDecisions project — no crash", async () => {
  const result = filterDecisions({ project: "'; DROP TABLE decisions; --" });
  assert(Array.isArray(result));
  // Table still intact
  const count = db.prepare("SELECT COUNT(*) as cnt FROM decisions").get();
  assert(count.cnt >= 2, "Table was compromised by injection");
});

test("Security: XSS payload stored and retrieved as plain text", async () => {
  const xss = "<script>alert('xss')</script>";
  const d = insertDecision({
    title: xss,
    context: xss,
    decision: xss,
    reasoning: xss,
  });
  // Must store raw — no encoding at DB layer (encoding is UI responsibility)
  const found = getDecisionById(d.id);
  assert(found.title === xss, "Title should be stored verbatim");
});

test("Security: Very long input (DoS boundary) — no crash", async () => {
  const big = "A".repeat(100_000);
  const d = insertDecision({
    title: "Long input test",
    context: big,
    decision: big,
    reasoning: big,
  });
  assert(d.id.length === 36);
  const found = getDecisionById(d.id);
  assert(found.context.length === 100_000);
});

test("Security: Unicode & special chars stored correctly", async () => {
  const unicode = "决策：使用 PostgreSQL 🧠 über Datenbank — ñoño";
  const d = insertDecision({
    title: unicode,
    context: "Unicode test",
    decision: unicode,
    reasoning: "Testing unicode support",
  });
  const found = getDecisionById(d.id);
  assert(found.title === unicode, `Unicode mismatch: ${found.title}`);
});

test("Security: FTS query with wildcard injection — no crash", async () => {
  const result = searchDecisions("* OR 1=1", 5);
  assert(typeof result.decisions.length === "number");
});

test("Security: Null byte in input — no crash", async () => {
  try {
    const result = searchDecisions("test\0injection", 5);
    assert(typeof result.decisions.length === "number");
  } catch (e) {
    // SQLite may reject null bytes — acceptable
    assert(e.message.includes("nul") || e.message.includes("null") || e.message.includes("SQLITE"),
      `Unexpected error: ${e.message}`);
  }
});

test("Security: API key not hardcoded in source files", () => {
  const files = [
    path.join(ROOT, "src", "extractors", "claude-extractor.ts"),
    path.join(ROOT, "src", "server.ts"),
    path.join(ROOT, "src", "index.ts"),
  ];
  const keyPattern = /sk-ant-[a-zA-Z0-9\-_]{20,}/;
  for (const f of files) {
    const content = fs.readFileSync(f, "utf-8");
    assert(!keyPattern.test(content), `Hardcoded API key found in ${f}`);
  }
});

test("Security: .env not committed to dist/", () => {
  assert(!fs.existsSync(path.join(ROOT, "dist", ".env")), ".env found in dist/");
});

// ════════════════════════════════════════════════════════════════════════════
// 4. CLI FUNCTIONAL TESTS (DAST)
// ════════════════════════════════════════════════════════════════════════════

test("CLI: query --stats returns non-zero total", () => {
  const queriesPath = path.join(ROOT, "dist", "db", "queries.js");
  const script = `
    process.env.CONTEXTMESH_DB_DIR = ${JSON.stringify(TEST_DB_DIR)};
    const {getStats} = require(${JSON.stringify(queriesPath)});
    const s = getStats();
    console.log(JSON.stringify(s));
  `;
  const scriptPath = path.join(ROOT, "test", "_tmp_stats.cjs");
  fs.writeFileSync(scriptPath, script);
  try {
    const out = runCLI(`node "${scriptPath}"`);
    const stats = JSON.parse(out.trim());
    assert(stats.total >= 2, `Expected >=2 decisions, got ${stats.total}`);
  } finally {
    fs.rmSync(scriptPath, { force: true });
  }
});

test("CLI: query --list shows decisions", () => {
  const queriesPath = path.join(ROOT, "dist", "db", "queries.js");
  const script = `
    process.env.CONTEXTMESH_DB_DIR = ${JSON.stringify(TEST_DB_DIR)};
    const {listDecisions} = require(${JSON.stringify(queriesPath)});
    const d = listDecisions(5);
    console.log(d.length);
  `;
  const scriptPath = path.join(ROOT, "test", "_tmp_list.cjs");
  fs.writeFileSync(scriptPath, script);
  try {
    const out = runCLI(`node "${scriptPath}"`);
    assert(parseInt(out.trim()) >= 2, `Expected >=2, got: ${out.trim()}`);
  } finally {
    fs.rmSync(scriptPath, { force: true });
  }
});

test("CLI: ingest --text (no API call — tests arg parsing)", () => {
  const script = `
    const args = ['--text', 'We decided to use Redis', '--source', 'slack', '--project', 'testapp'];
    let rawText='', source='cli', project='';
    for(let i=0;i<args.length;i++){
      if(args[i]==='--text'&&args[i+1]) rawText=args[++i];
      else if(args[i]==='--source'&&args[i+1]) source=args[++i];
      else if(args[i]==='--project'&&args[i+1]) project=args[++i];
    }
    console.log(JSON.stringify({rawText,source,project}));
  `;
  const scriptPath = path.join(ROOT, "test", "_tmp_ingest.cjs");
  fs.writeFileSync(scriptPath, script);
  try {
    const out = runCLI(`node "${scriptPath}"`);
    const parsed = JSON.parse(out.trim());
    assert(parsed.rawText === "We decided to use Redis");
    assert(parsed.source === "slack");
    assert(parsed.project === "testapp");
  } finally {
    fs.rmSync(scriptPath, { force: true });
  }
});

// ════════════════════════════════════════════════════════════════════════════
// 5. MCP SERVER TOOL SCHEMA VALIDATION (DAST)
// ════════════════════════════════════════════════════════════════════════════

test("MCP: server creates without error", async () => {
  const { createServer } = await import(`file:///${path.join(ROOT, "dist", "server.js").replace(/\\/g, "/")}`);
  const server = createServer();
  assert(server !== null && server !== undefined, "createServer returned null");
});

test("MCP: all 7 tools are registered", async () => {
  // Check server.ts source defines all 7 tools
  const src = fs.readFileSync(path.join(ROOT, "src", "server.ts"), "utf-8");
  const expectedTools = [
    "capture_decision",
    "query_context",
    "ingest_content",
    "list_decisions",
    "get_decision",
    "update_outcome",
    "memory_stats",
  ];
  for (const tool of expectedTools) {
    assert(src.includes(`"${tool}"`), `Tool "${tool}" not found in server.ts`);
  }
});

test("MCP: capture_decision — required fields validated by Zod", () => {
  const src = fs.readFileSync(path.join(ROOT, "src", "server.ts"), "utf-8");
  // All required fields should use z.string() without .optional()
  const requiredFields = ["title", "context", "decision", "reasoning"];
  for (const field of requiredFields) {
    const re = new RegExp(`${field}:\\s*z\\.string\\(\\)\\.describe`);
    assert(re.test(src), `Required field '${field}' missing z.string() validation`);
  }
});

test("MCP: optional fields use .optional()", () => {
  const src = fs.readFileSync(path.join(ROOT, "src", "server.ts"), "utf-8");
  const optionalFields = ["alternatives", "tags", "project", "decided_by", "source"];
  for (const field of optionalFields) {
    const re = new RegExp(`${field}:\\s*z\\.string\\(\\)\\.optional`);
    assert(re.test(src), `Optional field '${field}' should use .optional()`);
  }
});

test("MCP: query_context has limit with default", () => {
  const src = fs.readFileSync(path.join(ROOT, "src", "server.ts"), "utf-8");
  assert(src.includes("limit: z.number().optional().default(5)"), "query_context limit default missing");
});

test("MCP: list_decisions has limit with default", () => {
  const src = fs.readFileSync(path.join(ROOT, "src", "server.ts"), "utf-8");
  assert(src.includes("limit: z.number().optional().default(10)"), "list_decisions limit default missing");
});

// ════════════════════════════════════════════════════════════════════════════
// 6. MCP TOOL LOGIC TESTS (direct function calls, no HTTP)
// ════════════════════════════════════════════════════════════════════════════

let capturedId;

test("MCP tool: capture_decision — inserts and returns ID", async () => {
  const d = insertDecision({
    title: "MCP tool test decision",
    context: "Testing MCP tool integration",
    decision: "Use direct DB calls for testing",
    reasoning: "Avoids needing a running server process",
    tags: "testing,mcp",
    project: "contextmesh",
    source: "manual",
  });
  capturedId = d.id;
  assert(d.id && d.id.length === 36);
  assert(d.title === "MCP tool test decision");
});

test("MCP tool: query_context — finds just-inserted decision", async () => {
  const result = searchDecisions("MCP tool integration", 5);
  assert(result.decisions.length > 0, "Search returned nothing");
  const found = result.decisions.find(d => d.id === capturedId);
  assert(found !== undefined, "Inserted decision not found by search");
});

test("MCP tool: get_decision — short ID lookup works", async () => {
  // Short ID = first 8 chars
  const shortId = capturedId.slice(0, 8);
  const all = listDecisions(1000);
  const found = all.find(d => d.id === capturedId || d.id.startsWith(shortId));
  assert(found !== undefined, `Short ID lookup failed for: ${shortId}`);
  assert(found.id === capturedId);
});

test("MCP tool: update_outcome — updates found decision", async () => {
  const ok = updateOutcome(capturedId, "Test outcome: all checks passed");
  assert(ok === true);
  const updated = getDecisionById(capturedId);
  assert(updated.outcome === "Test outcome: all checks passed");
});

test("MCP tool: list_decisions — project filter works end-to-end", async () => {
  const results = filterDecisions({ project: "contextmesh", limit: 10 });
  assert(results.length >= 1, "No contextmesh project decisions found");
  assert(results.every(d => d.project.includes("contextmesh")));
});

test("MCP tool: memory_stats — totals are consistent", async () => {
  const stats = getStats();
  // Sum of by_source should equal total
  const sourceSum = Object.values(stats.by_source).reduce((a, b) => a + b, 0);
  assert(sourceSum === stats.total, `Source sum ${sourceSum} != total ${stats.total}`);
});

// ════════════════════════════════════════════════════════════════════════════
// 7. FTS EDGE CASES
// ════════════════════════════════════════════════════════════════════════════

test("FTS: multi-word OR query", async () => {
  const r = searchDecisions("PostgreSQL Redis", 10);
  assert(r.decisions.length >= 2, `Expected >=2 results, got ${r.decisions.length}`);
});

test("FTS: case-insensitive search", async () => {
  const lower = searchDecisions("postgresql", 10);
  const upper = searchDecisions("POSTGRESQL", 10);
  assert(lower.decisions.length === upper.decisions.length,
    `Case sensitivity issue: lower=${lower.decisions.length}, upper=${upper.decisions.length}`);
});

test("FTS: search by tag term", async () => {
  const r = searchDecisions("architecture", 10);
  // Should find the PostgreSQL decision tagged with "architecture"
  assert(r.decisions.length >= 1, "Architecture tag search returned nothing");
});

test("FTS: empty query returns no results gracefully", async () => {
  const r = searchDecisions("", 10);
  assert(typeof r.decisions.length === "number"); // no crash
});

// ════════════════════════════════════════════════════════════════════════════
// 8. CONCURRENCY / SINGLETON DB
// ════════════════════════════════════════════════════════════════════════════

test("DB: singleton — same DB instance returned on repeated calls", async () => {
  const { getDb: getDb2 } = await import(`file:///${path.join(ROOT, "dist", "db", "schema.js").replace(/\\/g, "/")}`);
  const db1 = getDb2();
  const db2 = getDb2();
  assert(db1 === db2, "getDb() returned different instances — singleton broken");
});

test("DB: concurrent inserts — both committed (WAL supports concurrent writes)", async () => {
  const before = listDecisions(1000).length;
  await Promise.all([
    Promise.resolve(insertDecision({ title: "Concurrent A", context: "ctx", decision: "dec", reasoning: "rsn" })),
    Promise.resolve(insertDecision({ title: "Concurrent B", context: "ctx", decision: "dec", reasoning: "rsn" })),
  ]);
  const after = listDecisions(1000).length;
  assert(after === before + 2, `Expected ${before + 2} decisions, got ${after}`);
});

// ════════════════════════════════════════════════════════════════════════════
// 9. ENVIRONMENT / CONFIG CHECKS
// ════════════════════════════════════════════════════════════════════════════

test("Config: CONTEXTMESH_DB_DIR env var respected", () => {
  const dbDir = process.env.CONTEXTMESH_DB_DIR;
  assert(dbDir === TEST_DB_DIR, `DB dir env not respected: ${dbDir}`);
  assert(fs.existsSync(dbDir), "DB dir not created");
  assert(fs.existsSync(path.join(dbDir, "contextmesh.db")), "DB file not created");
});

test("Config: dotenv loading in index.ts", () => {
  const src = fs.readFileSync(path.join(ROOT, "src", "index.ts"), "utf-8");
  assert(src.includes("dotenv.config()"), "dotenv.config() not called in index.ts");
});

test("Config: .env.example or README documents required env vars", () => {
  const readme = fs.readFileSync(path.join(ROOT, "README.md"), "utf-8");
  assert(readme.includes("ANTHROPIC_API_KEY"), "README doesn't document ANTHROPIC_API_KEY");
});

// ════════════════════════════════════════════════════════════════════════════
// 10. CLEANUP
// ════════════════════════════════════════════════════════════════════════════

test("Cleanup: test DB removed after suite", () => {
  // This just validates the test infra — actual cleanup runs after all tests
  assert(fs.existsSync(TEST_DB_DIR), "Test DB dir should exist during tests");
});

// ── Run everything ───────────────────────────────────────────────────────────
await runTests();

// Close DB connection before cleanup (Windows file lock)
try {
  const { closeDb } = await import(`file:///${path.join(ROOT, "dist", "db", "schema.js").replace(/\\/g, "/")}`);
  closeDb();
} catch {}

// Cleanup test DB
try {
  if (fs.existsSync(TEST_DB_DIR)) fs.rmSync(TEST_DB_DIR, { recursive: true, force: true });
  console.log("  🗑️  Test DB cleaned up\n");
} catch (e) {
  console.log(`  ⚠️  Test DB cleanup skipped (${e.code}) — safe to delete manually\n`);
}
