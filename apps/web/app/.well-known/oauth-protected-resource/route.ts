import { connection } from 'next/server';
import { protectedResourceMetadata, publicOrigin } from '@/lib/mcp/oauth';
import { oauthJson, oauthPreflight } from '@/lib/mcp/oauth-http';

/** RFC 9728 protected-resource metadata for /api/mcp (ADR-020). */
export async function GET(request: Request) {
  await connection();
  return oauthJson(protectedResourceMetadata(publicOrigin(request)), 200, {
    'Cache-Control': 'public, max-age=3600',
  });
}

export function OPTIONS() {
  return oauthPreflight();
}
