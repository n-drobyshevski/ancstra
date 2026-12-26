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
import { skillCatalog } from '@/lib/mcp/skills';
import { protectedResourceMetadataUrl, publicOrigin } from '@/lib/mcp/oauth';
import { OAUTH_CORS_HEADERS } from '@/lib/mcp/oauth-http';

/**
 * Remote MCP endpoint for Claude Code and other MCP clients (streamable
 * HTTP, stateless). Authenticated with personal access tokens from
 * Settings → Labs, or with access tokens from the OAuth flow the claude.ai
 * connectors use (ADR-020); both resolve through `verifyMcpToken`. The
 * session proxy is bypassed for this path (see the matcher in proxy.ts).
 * See ADR-019. The skills in `/skills` are served with the tools (ADR-023).
 */
const mcp = createMcpHandler(async () => {
  const server = new McpServer(
    { name: 'ancstra', version: process.env.NEXT_PUBLIC_APP_VERSION ?? '0.0.0' },
    { instructions: MCP_INSTRUCTIONS, extensions: [await skillCatalog()] },
  );
  registerAncstraMcp(server);
  return server;
});

// The 401 challenge names the protected-resource metadata, which is how an
// OAuth client (claude.ai) discovers our authorization server.
const requireToken = requireBearerAuth({
  resourceMetadataUrl: protectedResourceMetadataUrl(publicOrigin()),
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
  if (auth instanceof Response) {
    // Browser-based MCP clients must be able to read the challenge.
    const headers = new Headers(auth.headers);
    headers.set('Access-Control-Allow-Origin', '*');
    headers.set('Access-Control-Expose-Headers', 'WWW-Authenticate, Mcp-Session-Id');
    return new Response(auth.body, { status: auth.status, statusText: auth.statusText, headers });
  }
  return mcp.fetch(request, { authInfo: auth });
}

function preflight() {
  return new Response(null, {
    status: 204,
    headers: {
      ...OAUTH_CORS_HEADERS,
      'Access-Control-Allow-Methods': 'GET, POST, DELETE, OPTIONS',
      'Access-Control-Allow-Headers':
        'Content-Type, Authorization, Mcp-Session-Id, MCP-Protocol-Version, Last-Event-ID',
    },
  });
}

// Archive searches and cluster promotion can take a while.
export const maxDuration = 60;

export { handle as GET, handle as POST, handle as DELETE, preflight as OPTIONS };
