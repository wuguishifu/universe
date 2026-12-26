import type { CallToolResult } from '@modelcontextprotocol/server';
import { ORPCError } from '@orpc/client';

export const textResult = (text: string): CallToolResult => ({
  content: [{ type: 'text', text }],
});

export const jsonResult = (value: unknown): CallToolResult =>
  textResult(JSON.stringify(value, null, 2));

/** A failure the model sees and can react to, rather than a protocol error. */
export const errorResult = (message: string): CallToolResult => ({
  ...textResult(message),
  isError: true,
});

/**
 * The tool result for an oRPC call: what it returned as JSON (or `done` when it returns nothing),
 * or an error with the API's message.
 */
export async function procedureResult(
  request: Promise<unknown>,
  done = 'Done.',
): Promise<CallToolResult> {
  let result: unknown;
  try {
    result = await request;
  } catch (error) {
    // Anything else is thrown before there's an answer.
    if (error instanceof ORPCError) return errorResult(error.message);
    const reason = error instanceof Error ? error.message : String(error);
    return errorResult(`Couldn't reach the service: ${reason}`);
  }
  return result === undefined ? textResult(done) : jsonResult(result);
}
