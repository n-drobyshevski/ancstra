import 'server-only';
import { OAuthFlowError } from './oauth';

/**
 * OAuth endpoints are called by other origins (claude.ai's backend, local
 * inspectors), carry no cookies and need no credentials, so a wildcard CORS
 * policy is safe here.
 */
export const OAUTH_CORS_HEADERS: Record<string, string> = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
  'Access-Control-Allow-Headers': 'Content-Type, Authorization, MCP-Protocol-Version',
  'Access-Control-Max-Age': '86400',
};

export function oauthJson(body: unknown, status = 200, extra: Record<string, string> = {}): Response {
  return Response.json(body, {
    status,
    headers: { ...OAUTH_CORS_HEADERS, 'Cache-Control': 'no-store', Pragma: 'no-cache', ...extra },
  });
}

export function oauthPreflight(): Response {
  return new Response(null, { status: 204, headers: OAUTH_CORS_HEADERS });
}

/** Map a thrown error to an RFC 6749 §5.2 error response. */
export function oauthErrorResponse(err: unknown, logTag: string): Response {
  if (err instanceof OAuthFlowError) {
    return oauthJson({ error: err.code, error_description: err.message }, err.status);
  }
  console.error(`[oauth ${logTag}]`, err);
  return oauthJson({ error: 'server_error', error_description: 'Internal error.' }, 500);
}

/** Token and revocation requests are form-encoded; accept JSON too. */
export async function readForm(request: Request): Promise<URLSearchParams> {
  const type = request.headers.get('content-type') ?? '';
  if (type.includes('application/json')) {
    const body = (await request.json().catch(() => ({}))) as Record<string, unknown>;
    const params = new URLSearchParams();
    for (const [k, v] of Object.entries(body)) {
      if (typeof v === 'string') params.set(k, v);
    }
    return params;
  }
  return new URLSearchParams(await request.text());
}
