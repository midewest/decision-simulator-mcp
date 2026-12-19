#!/usr/bin/env node
/**
 * MCP server entry point (stdio transport).
 *
 * IMPORTANT: stdout is the MCP protocol channel — nothing else may ever be
 * written to stdout. Diagnostics go to stderr only.
 */

import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { buildServer } from './build.js';

process.on('uncaughtException', (err) => {
  console.error('[decision-simulator] uncaught exception:', err);
});

process.on('unhandledRejection', (reason) => {
  console.error('[decision-simulator] unhandled rejection:', reason);
});

const server = buildServer();
const transport = new StdioServerTransport();
await server.connect(transport);
