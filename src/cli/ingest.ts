#!/usr/bin/env node
// ─────────────────────────────────────────────
//  ContextMesh  –  CLI: Ingest
//  Usage:
//    npm run ingest -- --file meeting.txt
//    npm run ingest -- --text "We decided to use Postgres because..."
//    echo "slack thread..." | npm run ingest
// ─────────────────────────────────────────────

import dotenv from "dotenv";
dotenv.config();

import fs from "fs";
import readline from "readline";
import { extractDecisions } from "../extractors/claude-extractor";
import { insertDecision } from "../db/queries";
import { getDb } from "../db/schema";

async function readStdin(): Promise<string> {
  return new Promise((resolve) => {
    let data = "";
    const rl = readline.createInterface({ input: process.stdin });
    rl.on("line", (line) => (data += line + "\n"));
    rl.on("close", () => resolve(data.trim()));
  });
}

async function main() {
  getDb();

  const args = process.argv.slice(2);
  let rawText = "";
  let source = "cli";
  let project = "";

  // Parse args
  for (let i = 0; i < args.length; i++) {
    if (args[i] === "--file" && args[i + 1]) {
      rawText = fs.readFileSync(args[++i], "utf-8");
    } else if (args[i] === "--text" && args[i + 1]) {
      rawText = args[++i];
    } else if (args[i] === "--source" && args[i + 1]) {
      source = args[++i];
    } else if (args[i] === "--project" && args[i + 1]) {
      project = args[++i];
    }
  }

  // Fallback to stdin
  if (!rawText && !process.stdin.isTTY) {
    rawText = await readStdin();
  }

  if (!rawText) {
    console.error("Usage:");
    console.error("  npm run ingest -- --file <path>");
    console.error("  npm run ingest -- --text \"your text here\"");
    console.error("  echo \"text\" | npm run ingest -- --source slack --project myapp");
    process.exit(1);
  }

  console.log(`\n🔍 Extracting decisions from ${source}...\n`);

  const extracted = await extractDecisions(rawText, source);

  if (extracted.length === 0) {
    console.log("No decisions found in the provided content.");
    process.exit(0);
  }

  console.log(`Found ${extracted.length} decision(s):\n`);

  const saved = extracted.map((d, i) => {
    const decision = insertDecision({ ...d, project: project || d.project });
    console.log(`  ✅ [${i + 1}] ${decision.title}`);
    console.log(`      ID: ${decision.id}`);
    console.log(`      Tags: ${decision.tags || "—"}`);
    console.log(`      Project: ${decision.project || "—"}\n`);
    return decision;
  });

  console.log(`\n✨ ${saved.length} decision(s) saved to ContextMesh memory.`);
  console.log(`\nSearch them with: npm run query -- --q "your search term"`);
}

main().catch((err) => {
  console.error("Error:", err.message);
  process.exit(1);
});
