# SearXNG — Private Search Instance for Ancstra

A self-hosted [SearXNG](https://docs.searxng.org/) instance deployed on Railway. It acts as the backend for `WebSearchProvider` in the Ancstra research pipeline, aggregating results from Google, Bing, DuckDuckGo, Wikipedia, Wikidata, and Internet Archive without leaking queries to any single commercial provider.

## Files

| File | Purpose |
|---|---|
| `Dockerfile` | Extends the official SearXNG image and bakes in `settings.yml` |
| `settings.yml` | Engine list, JSON format, limiter config |

## Prerequisites

- [Railway CLI](https://docs.railway.app/guides/cli) v4.12+
  `npm i -g @railway/cli` then `railway login`
- Docker (only needed for local testing)
- Access to the `ancstra` Railway project (`railway link`)

## Deploy to Railway

Run from the **project root** (not from `infra/searxng/`) — the Dockerfile uses a `COPY` path relative to the build context:

```bash
railway up -s searxng --detach
```

### Required Railway variable

The service needs `RAILWAY_DOCKERFILE_PATH` set so Railway knows which Dockerfile to use:

| Variable | Value |
|---|---|
| `RAILWAY_DOCKERFILE_PATH` | `infra/searxng/Dockerfile` |

Set it once via the Railway dashboard (Variables tab on the `searxng` service) or:

```bash
railway variables set RAILWAY_DOCKERFILE_PATH=infra/searxng/Dockerfile -s searxng
```

### Add a public domain

```bash
railway domain -s searxng
```

This generates a `*.up.railway.app` subdomain. The current domain is `searxng-production-3acc.up.railway.app`.

### Wire up the Vercel app

`SEARXNG_URL` must be set in **Vercel project settings** (not in Railway — the Next.js app runs on Vercel, not on the same Railway service):

```
SEARXNG_URL=https://searxng-production-3acc.up.railway.app
```

Also add it to `.env.local` for local development:

```bash
SEARXNG_URL=https://searxng-production-3acc.up.railway.app
```

## Update the SearXNG version

1. Change the image tag in `infra/searxng/Dockerfile`:
   ```dockerfile
   FROM searxng/searxng:2026.X.Y-<commit>
   ```
2. Redeploy:
   ```bash
   railway up -s searxng --detach
   ```

## Local testing

Build and run from the **project root**:

```bash
docker build -t ancstra-searxng -f infra/searxng/Dockerfile .
docker run -p 8080:8080 ancstra-searxng
```

Verify JSON output:

```bash
curl "localhost:8080/search?q=test&format=json"
```

You should receive a JSON object with a `results` array. If you get HTML instead, see Troubleshooting below.

## Troubleshooting

**Getting HTML instead of JSON**
`format=json` is only served when `json` is listed under `search.formats` in `settings.yml`. Confirm the file contains:
```yaml
search:
  formats:
    - html
    - json
```
Then rebuild and redeploy.

**Empty results / blocked engines**
Search engines block data-centre addresses. SearXNG then still answers `200` with `"results": []` and lists the refusals under `unresponsive_engines`:

```bash
curl -s "$SEARXNG_URL/search?q=test&format=json" | jq '.unresponsive_engines, (.results | length)'
```

Checked on 2026-12-25 from the Railway service: DuckDuckGo and Startpage asked for a CAPTCHA, Brave answered 429, Google, Mojeek, Qwant and Wikidata refused access, and Bing returned nothing without reporting an error. Yandex and Seznam answered.

The app picks the engines for each request (`engines=` in `packages/research/src/providers/web-search/searxng.ts`), and that works even for engines that `settings.yml` leaves off, so changing the list there needs no redeploy of this service. When every requested engine refuses, the app reports web search as unavailable instead of "no results".

If they all get blocked, set `BRAVE_API_KEY` on `ancstra-web`: with both that and `SEARXNG_URL` set, the Brave Search API answers whenever SearXNG can't.

**Cold starts**
Railway Hobby tier containers spin down after inactivity. The first request after a cold start may time out. The research pipeline should treat a timeout as a retryable error. Railway does not offer always-on for free; upgrading to a paid plan enables persistent containers.
