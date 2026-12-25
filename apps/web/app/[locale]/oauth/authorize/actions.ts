'use server';

import { redirect } from 'next/navigation';
import { isExperimentalFeatureEnabled } from '@ancstra/auth';
import { auth } from '@/auth';
import { getCentralDb } from '@/lib/db-singleton';
import {
  createAuthorizationCode,
  publicOrigin,
  redirectWithParams,
  validateAuthorizeRequest,
} from '@/lib/mcp/oauth';
import { OPTIONAL_MCP_SCOPES, withResearchScope } from '@/lib/mcp/tokens';

const CONSENT_FIELDS = { promote: 'allowPromote', 'tree:edit': 'allowTreeEdit' } as const;

/**
 * The form posts the original authorization query back as `query`. It is
 * validated again here from scratch: nothing in the form is trusted beyond
 * what `validateAuthorizeRequest` accepts, plus the user's own choice to
 * leave out an optional scope.
 */
async function resolve(formData: FormData) {
  const query = String(formData.get('query') ?? '');
  const db = await getCentralDb();
  const result = await validateAuthorizeRequest(db, new URLSearchParams(query), publicOrigin());
  if (!result.ok) {
    if (result.redirectable) {
      redirect(
        redirectWithParams(result.redirectUri, {
          error: result.error,
          error_description: result.message,
          state: result.state,
        }),
      );
    }
    throw new Error(result.message);
  }
  return { db, request: result.request };
}

export async function approveAuthorization(formData: FormData) {
  const session = await auth();
  const userId = session?.user?.id;
  if (!userId) throw new Error('Not signed in.');

  const { db, request } = await resolve(formData);
  if (!(await isExperimentalFeatureEnabled(db, userId, 'claudeConnector'))) {
    throw new Error('The Claude connector is turned off for this account.');
  }

  // An optional scope (`promote`, `tree:edit`) only if the client asked for
  // it AND the user ticked its box. The checkbox names are in CONSENT_FIELDS.
  const scopes = withResearchScope(
    OPTIONAL_MCP_SCOPES.filter(
      (s) => request.scopes.includes(s) && formData.get(CONSENT_FIELDS[s]) === 'on',
    ),
  );

  const code = await createAuthorizationCode(db, {
    clientId: request.client.id,
    userId,
    redirectUri: request.redirectUri,
    codeChallenge: request.codeChallenge,
    scopes,
    resource: request.resource,
  });
  redirect(redirectWithParams(request.redirectUri, { code, state: request.state }));
}

export async function denyAuthorization(formData: FormData) {
  const { request } = await resolve(formData);
  redirect(
    redirectWithParams(request.redirectUri, {
      error: 'access_denied',
      error_description: 'The user declined.',
      state: request.state,
    }),
  );
}
