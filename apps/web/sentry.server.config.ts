import * as Sentry from '@sentry/nextjs';
import { sampleTraces } from './lib/sentry/skip-motion';

Sentry.init({
  dsn: process.env.SENTRY_DSN ?? process.env.NEXT_PUBLIC_SENTRY_DSN,

  // Release tag — sourced from root package.json via next.config env injection.
  // Lets Sentry group issues by version and surface regressions per release.
  release: process.env.NEXT_PUBLIC_APP_VERSION,

  // Explicit env tag — Sentry SDK doesn't auto-read VERCEL_ENV. Set
  // SENTRY_ENVIRONMENT per Vercel scope (production / development) so events
  // are filterable in the dashboard.
  environment: process.env.SENTRY_ENVIRONMENT ?? process.env.NODE_ENV,

  sendDefaultPii: true,
  tracesSampler: sampleTraces(process.env.SENTRY_TRACES_SAMPLE_RATE !== undefined
    ? Number(process.env.SENTRY_TRACES_SAMPLE_RATE)
    : process.env.NODE_ENV === 'development' ? 1.0 : 0.1),

  // Attach local variable values to stack frames
  includeLocalVariables: true,

  enableLogs: true,

  integrations: [
    // Vercel AI SDK (covers @ai-sdk/anthropic)
    Sentry.vercelAIIntegration(),
  ],
});
