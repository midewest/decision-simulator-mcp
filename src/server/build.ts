/**
 * Build a configured MCP server (tools registered) without binding it to a
 * transport. Used by the stdio entry point and by the in-memory
 * integration tests.
 */

import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { registerTools } from './tools.js';

export const SERVER_NAME = 'decision-simulator';
export const SERVER_VERSION = '0.1.0'; // keep in sync with package.json (DECISIONS.md D07)

export function buildServer(): McpServer {
  const server = new McpServer({ name: SERVER_NAME, version: SERVER_VERSION });
  registerTools(server);
  return server;
}
