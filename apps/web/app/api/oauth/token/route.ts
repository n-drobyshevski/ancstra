import { getCentralDb } from '@/lib/db-singleton';
import { OAuthFlowError, exchangeAuthorizationCode, refreshAccessToken } from '@/lib/mcp/oauth';
import { oauthErrorResponse, oauthJson, oauthPreflight, readForm } from '@/lib/mcp/oauth-http';

/** OAuth token endpoint: authorization_code (PKCE) and refresh_token grants. */
export async function POST(request: Request) {
  try {
    const form = await readForm(request);
    const db = await getCentralDb();
    switch (form.get('grant_type')) {
      case 'authorization_code':
        return oauthJson(await exchangeAuthorizationCode(db, form));
      case 'refresh_token':
        return oauthJson(await refreshAccessToken(db, form));
      default:
        throw new OAuthFlowError('unsupported_grant_type', 'Use authorization_code or refresh_token.');
    }
  } catch (err) {
    return oauthErrorResponse(err, 'token');
  }
}

export function OPTIONS() {
  return oauthPreflight();
}
