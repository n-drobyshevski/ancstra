# Ancstra — AI-Powered Personal Genealogy App

## Quick Context
- Solo dev + Claude co-developer
- Next.js 16 + TypeScript + shadcn/ui + Tailwind CSS v4 + React 19
- SQLite (better-sqlite3 / Drizzle ORM) locally, Turso for web
- JS/TS only — no Python sidecar (see docs/architecture/decisions/001-js-over-python.md)
- Vercel AI SDK + Claude API for AI features
- family-chart + Topola for tree visualization
- Monorepo: pnpm + Turborepo

## Key Docs
- Project index: docs/INDEX.md
- Current phase: docs/phases/phase-1-core.md
- Data model: docs/architecture/data-model.md
- Architecture: docs/architecture/overview.md
- AI strategy: docs/architecture/ai-strategy.md

## Critical Constraints
- AI/API discoveries create `proposed_relationships` (never directly modify tree)
- GEDCOM imports are auto-trusted (`validation_status='confirmed'`)
- Living status (ADR-026): `persons.is_living` is worked out from the dates of the whole tree (limit 100 years, set per family) unless `living_source` is `stated`; unknown people have `is_living = 1` and stay as private as living ones, but labels must use `livingStatus()`; after writing births, deaths or relationships call a summary refresh or `refreshLiving`
- All relationships from external sources go through validation pipeline
- RBAC roles: owner, admin, editor, viewer
- MCP (`/api/mcp`, ADR-019): Claude writes only to the research layer; `promote_factsheet` needs a token created with the `promote` scope
- MCP OAuth (ADR-020): the Claude app connects via `/oauth/authorize` + `/api/oauth/*`; grants are `mcp_tokens` rows with 1h access tokens and rotating refresh tokens
- MCP tree edits (ADR-021): tools that change the tree itself (create trees, import GEDCOM, edit/merge people, accept proposed relationships, add photos, arrange and color the canvas, undo) need a token with the `tree:edit` scope, off by default and never added to old tokens or on refresh; the family role still applies; revoke the token or the connector in Settings → Labs
- MCP skills (ADR-023): the connector serves `/skills` itself, bundled at build time; when a tool's name, arguments or behaviour changes, update the skills that mention it in the same change
- Unconfirmed people (ADR-024): `persons.unconfirmed` marks people not yet shown to belong to the family; the tree hides those without a link to someone confirmed, and research gaps and totals must filter `unconfirmed = 0`; people marked "not ours" have `ruled_out_at` set (and stay `unconfirmed = 1`), and every query that lists the family must leave them out (`notRuledOut` in `@ancstra/db`)
- Live editing (ADR-022): every write to people, their photos, relationships, groups or layouts announces itself through `apps/web/lib/live/changed.ts`, never `revalidateTag` directly; the bus is in memory, so `ancstra-web` must stay at one replica

## Branch & Release Workflow

- **All day-to-day work happens on `dev`.** Never commit to `main` directly —
  it's branch-protected and only accepts release PRs.
- **Hosting is Railway** (project `ancstra`, environment `production`).
  `ancstra-web` builds from `dev` and serves
  `https://ancstra-web-production.up.railway.app`; `ancstra-worker`,
  `ancstra-gotenberg` and `searxng` run next to it. Nothing deploys from
  `main` today. Vercel is no longer used for deploys: the account is blocked
  and both Vercel projects (`ancstra`, `ancstra-docs`) were disconnected from
  GitHub on 2026-12-18, so PRs no longer get Vercel checks. The Vercel
  projects are kept only for their stored env vars.
- The canonical prod version lives in root `package.json` (`version` field) and
  is propagated to `apps/web/package.json` via release-please's `extra-files`
  hook (see `release-please-config.json` — `$.version` on `apps/web/package.json`
  is patched whenever the root version bumps). `next.config.ts` reads
  `process.env.npm_package_version` at build, which pnpm sets from the
  *executing* package — so `apps/web/package.json` MUST stay in lockstep with
  root or the version badge and `/api/health` drift. Internal `@ancstra/*`
  packages stay at `0.0.1` — they're private and don't ship.
- **Commit style is conventional-commits** (already in use). Bump rules
  (pre-1.0 — set by `bump-minor-pre-major: true` + `bump-patch-for-minor-pre-major: true`):
  - `feat:` → patch (becomes minor once we cut 1.0.0)
  - `fix:` / `perf:` / `refactor:` → patch
  - `BREAKING CHANGE:` footer or `feat!:` → minor (becomes major once we cut 1.0.0)
  - `chore:` / `docs:` / `test:` / `ci:` / `build:` / `style:` → no release
- **To check if a release is warranted**, run from `dev`:
  ```bash
  git fetch --tags
  git log $(git describe --tags --abbrev=0 2>/dev/null || git rev-list --max-parents=0 HEAD)..dev --oneline
  ```
  Apply the bump rules above. If only `chore/docs/test/ci/build/style` commits
  exist → no release; report back.
- **To cut a release**: open PR `dev → main` titled `release: prepare vX.Y.Z`
  (no version bump in this PR — it's just the merge of dev's work into main).
  After merge, `release-please-action` on `main` opens its own PR titled
  `chore(main): release X.Y.Z` with the actual `package.json` bumps + CHANGELOG
  entries. Merging that PR creates the `vX.Y.Z` tag + GitHub Release.
- **Release config**: `release-please-config.json` + `.release-please-manifest.json`
  at repo root. Workflow: `.github/workflows/release-please.yml`.
- **Tagging invariant on `main`**: every commit on `main` MUST be reachable from
  a `v*` tag. release-please-action creates these automatically when its release
  PR merges. After any merge to `main`, verify:
  ```bash
  git fetch origin main --tags
  git tag --contains origin/main || echo "MISSING TAG on $(git rev-parse --short origin/main)"
  ```
  If missing → re-trigger release-please from the Actions tab, OR create
  manually: `gh release create vX.Y.Z --target main --generate-notes`.
  Never let `main` accrete untagged commits — a single non-release PR landing
  on `main` violates this; if it happens, open the next release PR immediately.
- **dev → main merges MUST use "merge commit" or "rebase", NOT "squash".**
  release-please parses individual conventional-commit messages on `main` to
  compute bumps; squashing collapses them into one non-conventional message
  (`release: prepare vX.Y.Z (#N)`) which release-please skips, producing no
  release PR. Feature → dev squashing remains fine (release-please doesn't
  watch dev). Until main's branch ruleset is updated to forbid squash, the
  discipline is on you/Claude — pick "Create a merge commit" in the PR UI.
- **The running version is exposed at**:
  - `/api/health` (JSON: `{ status, version, commit, builtAt, env }`; public, no login)
  - Sidebar footer (`AppVersionBadge` component)
  - Sentry `release` tag (set in all three Sentry init files)
- **Post-merge local cleanup**: the repo has `deleteBranchOnMerge` on, so GitHub
  removes the remote branch when a PR merges — but git intentionally never
  touches local branches, so they linger as `[gone]` after `git fetch --prune`.
  Run `git prune-gone` (global alias on this machine) to fetch+prune and
  force-delete every local whose upstream is gone. Safe because squash-merged
  branches won't match `git branch -d`'s ancestry check, so `-D` is required
  and the alias uses it. Alias body:
  ```
  !git fetch --prune && git for-each-ref --format="%(refname:short) %(upstream:track)" refs/heads | awk "/\[gone\]/ {print \$1}" | xargs -r -n1 git branch -D
  ```
- **Going to `1.0.0`**: when ready, push an empty commit with body
  `Release-As: 1.0.0` on `dev` so the next release-please PR bumps to 1.0.0
  regardless of conventional-commit rules.
- **Baseline tag**: `v0.1.0` on `main` at SHA `79b3c75`, established 2026-05-21
  alongside release-please adoption (https://github.com/n-drobyshevski/ancstra/releases/tag/v0.1.0).
  All subsequent `vX.Y.Z` tags created by release-please.
