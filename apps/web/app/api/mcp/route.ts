import {
  McpServer,
  OAuthError,
  OAuthErrorCode,
  createMcpHandler,
  requireBearerAuth,
} from '@modelcontextprotocol/server';
import { getCentralDb } from '@/lib/db-singleton';
import { verifyMcpToken } from '@/lib/mcp/auth';
import { MCP_INSTRUCTIONS, registerAncstraMcp } from '@/lib/mcp/server';

/**
 * Remote MCP endpoint for Claude Code and other MCP clients (streamable
 * HTTP, stateless). Authenticated with personal access tokens from
 * Settings → Labs; the session proxy is bypassed for this path (see the
 * matcher in proxy.ts). See ADR-016.
 */
const mcp = createMcpHandler(() => {
  const server = new McpServer(
    { name: 'ancstra', version: process.env.NEXT_PUBLIC_APP_VERSION ?? '0.0.0' },
    { instructions: MCP_INSTRUCTIONS },
  );
  registerAncstraMcp(server);
  return server;
});

const requireToken = requireBearerAuth({
  verifier: {
    async verifyAccessToken(token) {
      const info = await verifyMcpToken(await getCentralDb(), token);
      if (!info) throw new OAuthError(OAuthErrorCode.InvalidToken, 'Unknown, expired or revoked token.');
      return info;
    },
  },
});

async function handle(request: Request): Promise<Response> {
  const auth = await requireToken(request);
  if (auth instanceof Response) return auth;
  return mcp.fetch(request, { authInfo: auth });
}

// Archive searches and cluster promotion can take a while.
export const maxDuration = 60;

export { handle as GET, handle as POST, handle as DELETE };
