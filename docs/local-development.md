# Local development

This guide runs Ancstra on your machine with local SQLite files. It was tested on Linux; the Windows commands are not yet tested.

## Prerequisites
- Node.js 22 (`node -v`). The version is pinned in `.nvmrc`.
- pnpm 9.15.0: `corepack enable`, then `corepack prepare pnpm@9.15.0 --activate`.
- git.

Do not use Node 26. `better-sqlite3` has no prebuilt binary for it, so install falls back to a compile, which on Windows needs Visual Studio Build Tools.

## Install
From the repository root:

```bash
pnpm install
```

This rewrites `pnpm-lock.yaml` from lockfile v6 to v9. Check the diff before you commit it.

## Environment file
Create `apps/web/.env.local` with these lines. Leave `CENTRAL_DATABASE_URL` unset, because local mode is used while it is unset.

```
DATABASE_URL=./ancstra.db
AUTH_SECRET=<generated secret>
AUTH_URL=http://localhost:3000
AUTH_TRUST_HOST=true
NEXT_PUBLIC_APP_URL=http://localhost:3000
WORKER_URL=http://localhost:3001
NEXT_TELEMETRY_DISABLED=1
```

Generate the secret with `openssl rand -base64 32` in bash, or in PowerShell:

```powershell
[Convert]::ToBase64String((1..32 | ForEach-Object { Get-Random -Maximum 256 }) -as [byte[]])
```

## Initialise the local database
Run this once. It is safe to run again. It creates `~/.ancstra` (`%USERPROFILE%\.ancstra` on Windows).

```bash
pnpm db:init:local
```

## Start
The first compile takes about 20 seconds. Then open http://localhost:3000.

```bash
pnpm --filter web dev
```

## First sign-up and family
Sign up at http://localhost:3000/signup with a password of at least 8 characters. On `/create-family`, name the family and choose a start option. A family file of about 500 KB then appears in `~/.ancstra/families/`. `/api/health` answers without signing in, so it is a quick way to see that the server is up.

## Import a GEDCOM file
On http://localhost:3000/data, choose a `.ged` file, check the preview and confirm. On this branch the import does not yet rebuild the tree, so if the people list stays empty, run this once in the browser console on any app page:

```js
await fetch('/api/tree/rebuild', { method: 'POST' }).then(r => r.json())
```

## Where the data lives and how to back it up
The central database is `~/.ancstra/ancstra.sqlite`, and each family is one file in `~/.ancstra/families/`. `ANCSTRA_DATA_DIR` moves that directory. To back up, stop the server with Ctrl+C and copy the whole `~/.ancstra` directory.

## Troubleshooting
- A `better-sqlite3` build failure means the Node version is wrong. Switch to Node 22 and run `pnpm install` again.
- `no such table: main.persons` means the family file was made by a build without the local schema fix. Back up `~/.ancstra`, delete that family file, and create the family again on a fixed build.
