import { getCentralDb } from '@/lib/db-singleton';
import { OAuthFlowError, registerClient } from '@/lib/mcp/oauth';
import { oauthErrorResponse, oauthJson, oauthPreflight } from '@/lib/mcp/oauth-http';

/**
 * Dynamic client registration (RFC 7591). Open by design: registering a
 * client grants nothing; the user still has to approve it on the consent
 * page, which shows its name and where it will send them back.
 */
export async function POST(request: Request) {
  try {
    const body: unknown = await request.json().catch(() => {
      throw new OAuthFlowError('invalid_client_metadata', 'Body must be JSON.');
    });
    const client = await registerClient(await getCentralDb(), body);
    return oauthJson(
      {
        client_id: client.id,
        client_id_issued_at: Math.floor(Date.parse(client.createdAt) / 1000),
        client_name: client.clientName,
        redirect_uris: client.redirectUris,
        grant_types: ['authorization_code', 'refresh_token'],
        response_types: ['code'],
        token_endpoint_auth_method: 'none',
      },
      201,
    );
  } catch (err) {
    return oauthErrorResponse(err, 'register');
  }
}

export function OPTIONS() {
  return oauthPreflight();
}
