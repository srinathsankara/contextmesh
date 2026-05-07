#!/usr/bin/env node
// ─────────────────────────────────────────────
//  ContextMesh  –  Entry Point
//  Starts the MCP server over stdio (for Claude
//  Code, Cursor, Copilot, and any MCP-compatible
//  AI agent).
// ─────────────────────────────────────────────

import dotenv from "dotenv";
dotenv.config();

import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { createServer } from "./server";
import { getDb } from "./db/schema";

async function main() {
  // Ensure DB is initialized on startup
  getDb();

  const server = createServer();
  const transport = new StdioServerTransport();

  await server.connect(transport);

  // Keep alive — MCP servers run until the client disconnects
  process.stderr.write("ContextMesh MCP server running. Waiting for connections...\n");
}

main().catch((err) => {
  process.stderr.write(`Fatal error: ${err}\n`);
  process.exit(1);
});
