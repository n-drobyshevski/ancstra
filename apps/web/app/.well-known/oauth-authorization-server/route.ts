import { connection } from 'next/server';
import { authorizationServerMetadata, publicOrigin } from '@/lib/mcp/oauth';
import { oauthJson, oauthPreflight } from '@/lib/mcp/oauth-http';

/** RFC 8414 authorization-server metadata (ADR-020). */
export async function GET(request: Request) {
  await connection();
  return oauthJson(authorizationServerMetadata(publicOrigin(request)), 200, {
    'Cache-Control': 'public, max-age=3600',
  });
}

export function OPTIONS() {
  return oauthPreflight();
}
