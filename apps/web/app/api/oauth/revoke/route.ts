import { getCentralDb } from '@/lib/db-singleton';
import { revokeOAuthToken } from '@/lib/mcp/oauth';
import { oauthErrorResponse, oauthPreflight, OAUTH_CORS_HEADERS, readForm } from '@/lib/mcp/oauth-http';

/** RFC 7009 token revocation. Always 200, even for unknown tokens. */
export async function POST(request: Request) {
  try {
    await revokeOAuthToken(await getCentralDb(), await readForm(request));
    return new Response(null, { status: 200, headers: OAUTH_CORS_HEADERS });
  } catch (err) {
    return oauthErrorResponse(err, 'revoke');
  }
}

export function OPTIONS() {
  return oauthPreflight();
}
