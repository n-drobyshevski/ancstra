/**
 * Thrown by `searchStrict` when a source could not be asked or did not answer
 * (missing key, HTTP error, network failure). The message is safe to show to
 * the model: it never carries URLs, keys or response bodies.
 */
export class ProviderUnavailableError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'ProviderUnavailableError';
  }
}

/** Honest User-Agent for every request the app makes to a third-party archive. */
export const RESEARCH_USER_AGENT =
  'AncstraResearchBot/0.1 (+https://github.com/n-drobyshevski/ancstra)';
