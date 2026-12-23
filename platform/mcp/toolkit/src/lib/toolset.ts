import type { McpServer } from '@modelcontextprotocol/server';

/** Who a request is from. */
export type McpCaller = {
  /** The OIDC provider's `sub` for the user who signed in. */
  subject: string;
};

/**
 * One project's tools. mcp-service builds a fresh server for every request and registers each
 * toolset on it, so `register` should only declare tools: set up clients when the toolset is
 * created, or if they act for the caller, in `register`. Prefix tool names with the project
 * (`thermo_...`) so toolsets can't collide.
 *
 * Everyone who can sign in to mcp-service gets every toolset, so one with personal data has to
 * check the caller, and register nothing for someone who shouldn't see it.
 */
export type McpToolset = {
  /** For logs. */
  name: string;
  register: (server: McpServer, caller: McpCaller) => void;
};
