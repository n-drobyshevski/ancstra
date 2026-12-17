import * as Sentry from '@sentry/nextjs';
import type { CallToolResult, ServerContext } from '@modelcontextprotocol/server';
import { ForbiddenError } from '@ancstra/auth';
import type { CentralDatabase } from '@ancstra/db';
import { getCentralDb } from '@/lib/db-singleton';
import { callerFromAuthInfo, McpToolError, type McpCaller } from './auth';

export interface ToolEnv {
  centralDb: CentralDatabase;
  caller: McpCaller;
}

/** Compact JSON: Claude reads it, people rarely do. */
export function jsonResult(data: unknown): CallToolResult {
  return { content: [{ type: 'text', text: JSON.stringify(data) }] };
}

export function errorResult(message: string): CallToolResult {
  return { content: [{ type: 'text', text: message }], isError: true };
}

/**
 * Wrap a tool body: resolve the caller from the request's auth info, turn
 * expected failures into one-line tool errors, and report the rest to Sentry
 * without leaking internals to the client.
 */
export function runTool<I>(
  name: string,
  body: (input: I, env: ToolEnv) => Promise<unknown>,
): (input: I, ctx: ServerContext) => Promise<CallToolResult> {
  return async (input, ctx) => {
    try {
      const caller = callerFromAuthInfo(ctx.http?.authInfo);
      const centralDb = await getCentralDb();
      return jsonResult(await body(input, { centralDb, caller }));
    } catch (err) {
      if (err instanceof McpToolError) return errorResult(err.message);
      if (err instanceof ForbiddenError) {
        return errorResult(`Not allowed: ${err.message.replace(/^Forbidden: /, '')}.`);
      }
      Sentry.captureException(err, { tags: { mcp_tool: name } });
      console.error(`[mcp:${name}]`, err);
      return errorResult('Internal error. Part of this call may have been saved; check list_research before retrying.');
    }
  };
}
