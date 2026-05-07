#!/usr/bin/env node
// ─────────────────────────────────────────────
//  ContextMesh  –  CLI: Query
//  Usage:
//    npm run query -- --q "why did we choose postgres"
//    npm run query -- --list
//    npm run query -- --stats
//    npm run query -- --id <decision-id>
// ─────────────────────────────────────────────

import dotenv from "dotenv";
dotenv.config();

import {
  searchDecisions,
  listDecisions,
  getStats,
  getDecisionById,
  filterDecisions,
} from "../db/queries";
import { getDb } from "../db/schema";
import { Decision } from "../types";

function printDecision(d: Decision, short = false) {
  if (short) {
    console.log(`  [${d.id.slice(0, 8)}] ${d.created_at.slice(0, 10)} | ${d.project || "—"} | ${d.title}`);
    return;
  }

  console.log(`\n${"═".repeat(60)}`);
  console.log(`📌 ${d.title}`);
  console.log(`${"─".repeat(60)}`);
  console.log(`ID:        ${d.id}`);
  console.log(`Project:   ${d.project || "—"}`);
  console.log(`Tags:      ${d.tags || "—"}`);
  console.log(`Source:    ${d.source}`);
  console.log(`Date:      ${d.created_at.slice(0, 10)}`);
  if (d.decided_by) console.log(`By:        ${d.decided_by}`);
  console.log(``);
  console.log(`CONTEXT`);
  console.log(d.context);
  console.log(``);
  console.log(`DECISION`);
  console.log(d.decision);
  console.log(``);
  console.log(`REASONING`);
  console.log(d.reasoning);
  if (d.alternatives) {
    console.log(``);
    console.log(`ALTERNATIVES REJECTED`);
    console.log(d.alternatives);
  }
  if (d.outcome) {
    console.log(``);
    console.log(`OUTCOME`);
    console.log(d.outcome);
  }
}

async function main() {
  getDb();

  const args = process.argv.slice(2);
  let queryStr = "";
  let showList = false;
  let showStats = false;
  let decisionId = "";
  let project = "";
  let tag = "";
  let limit = 10;

  for (let i = 0; i < args.length; i++) {
    if ((args[i] === "--q" || args[i] === "--query") && args[i + 1]) queryStr = args[++i];
    else if (args[i] === "--list" || args[i] === "-l") showList = true;
    else if (args[i] === "--stats" || args[i] === "-s") showStats = true;
    else if (args[i] === "--id" && args[i + 1]) decisionId = args[++i];
    else if (args[i] === "--project" && args[i + 1]) project = args[++i];
    else if (args[i] === "--tag" && args[i + 1]) tag = args[++i];
    else if (args[i] === "--limit" && args[i + 1]) limit = parseInt(args[++i]);
  }

  // Stats
  if (showStats) {
    const stats = getStats();
    console.log(`\n🧠 ContextMesh Memory Stats`);
    console.log(`Total decisions: ${stats.total}`);
    console.log(`\nBy source:`);
    for (const [k, v] of Object.entries(stats.by_source)) {
      console.log(`  ${k}: ${v}`);
    }
    console.log(`\nBy project:`);
    for (const [k, v] of Object.entries(stats.by_project)) {
      console.log(`  ${k}: ${v}`);
    }
    return;
  }

  // Single decision by ID
  if (decisionId) {
    const all = listDecisions(1000);
    const d = all.find((x) => x.id === decisionId || x.id.startsWith(decisionId))
      ?? getDecisionById(decisionId);
    if (!d) { console.log(`Not found: ${decisionId}`); return; }
    printDecision(d);
    return;
  }

  // List all / filtered
  if (showList || project || tag) {
    const decisions = (project || tag)
      ? filterDecisions({ project, tag, limit })
      : listDecisions(limit);
    console.log(`\n${decisions.length} decision(s):\n`);
    decisions.forEach((d) => printDecision(d, true));
    return;
  }

  // Full-text search
  if (queryStr) {
    const results = searchDecisions(queryStr, limit);
    if (results.decisions.length === 0) {
      console.log(`\nNo results for: "${queryStr}"`);
      return;
    }
    console.log(`\n${results.total} result(s) for: "${queryStr}"\n`);
    results.decisions.forEach((d) => printDecision(d));
    return;
  }

  // Default: show usage
  console.log(`\nContextMesh Query CLI\n`);
  console.log(`Usage:`);
  console.log(`  npm run query -- --q "why postgres"         Full-text search`);
  console.log(`  npm run query -- --list                     List all decisions`);
  console.log(`  npm run query -- --list --project myapp     Filter by project`);
  console.log(`  npm run query -- --list --tag database      Filter by tag`);
  console.log(`  npm run query -- --id <id>                  Get decision detail`);
  console.log(`  npm run query -- --stats                    Memory stats`);
}

main().catch((err) => {
  console.error("Error:", err.message);
  process.exit(1);
});
