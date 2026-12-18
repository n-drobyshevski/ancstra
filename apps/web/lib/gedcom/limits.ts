/**
 * Limits for GEDCOM imports through the connector (`import_gedcom`). The
 * route `/api/mcp` has `maxDuration = 60`. A commit makes about 25 database
 * statements per 1000 people (batched inserts) plus bulk SQL that runs
 * longer than linearly, so over Turso's HTTP transport the time is
 * round trips × latency + server work. Measurements and the arithmetic are in
 * ADR-021, section "Import limits". The in-app upload keeps its own, much
 * larger limits (docs/architecture/patterns/gedcom-upload-limits.ts: 50 MB,
 * 100 000 people), because it does not run under this deadline.
 */
export const MCP_GEDCOM_MAX_BYTES = 1024 * 1024;
export const MCP_GEDCOM_MAX_PEOPLE = 3000;
