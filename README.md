# site

Source for GateCanary (gatecanary.dev): a static landing page and a waitlist.

Layout:

- `public/` is plain HTML and CSS (pages, `style.css`, `_headers`, `robots.txt`). There is no framework and no build step.
- `functions/` holds two Cloudflare Pages Functions that add signups to a Resend audience with double opt-in.
- `src/` holds shared TypeScript code. `test/` holds the Vitest tests.

## Local preview

Needs Node 22 or newer.

```sh
npm ci
cp .dev.vars.example .dev.vars   # dummy values
npm run dev                      # http://localhost:8788
```

The dummy values in `.dev.vars.example` have no real Resend key. A valid signup therefore ends on `/error`. This is expected. Do not put a real key in `.dev.vars` for routine work.

`npm run dev` runs `wrangler pages dev public --kv WAITLIST_KV`. It serves `public/` and the functions, with a local KV store. `.dev.vars` is git-ignored. Do not commit secrets.

## Scripts

| Script | What it does |
| --- | --- |
| `npm test` | Runs the Vitest tests |
| `npm run typecheck` | Runs `tsc --noEmit` |
| `npm run lint:html` | Runs html-validate on `public/**/*.html` (recommended and a11y rules) |
| `npm run dev` | Local preview with Wrangler |

## Environment and bindings

There is no `wrangler.toml`. The functions read these. Set them in the Cloudflare Pages dashboard (Settings > Variables and Secrets, Bindings). For local preview, use `.dev.vars` and the `--kv` flag.

| Name | Kind | Value |
| --- | --- | --- |
| `RESEND_API_KEY` | secret | Resend API key |
| `RESEND_AUDIENCE_ID` | variable | Resend audience ID for the waitlist |
| `CONFIRM_SECRET` | secret | At least 32 random bytes, base64 |
| `SITE_URL` | variable | `https://gatecanary.dev` |
| `FROM_EMAIL` | variable | `GateCanary <beta@gatecanary.dev>` |
| `WAITLIST_KV` | KV binding | Workers KV namespace for throttling |

## Deploy

Deploy uses the Cloudflare Pages Git integration: preview deployments for pull requests, production on push to `main`. Build command: none. Output directory: `public`.

Founder steps:

1. Cloudflare > Workers & Pages > Create > Pages > Connect to Git > `gatecanary/site`. Project name `gatecanary-site`, build command empty, output directory `public`, production branch `main`.
2. Storage > KV: create the namespace `gatecanary-waitlist`. In the Pages project: Settings > Bindings > KV, name `WAITLIST_KV`, that namespace.
3. Pages > Settings > Variables and Secrets (Production): `RESEND_API_KEY` (secret), `CONFIRM_SECRET` (secret; `openssl rand -base64 32`), `RESEND_AUDIENCE_ID`, `SITE_URL`, `FROM_EMAIL` (set it to `GateCanary <beta@gatecanary.dev>`). Then redeploy.
4. Pages > Custom domains: `gatecanary.dev` and `www.gatecanary.dev`. Add a redirect rule from `www.gatecanary.dev` to `gatecanary.dev`.
5. Pages > Metrics: enable Web Analytics.
6. Cloudflare > SSL/TLS > Edge Certificates: enable HSTS for `gatecanary.dev` (after HTTPS works on both hostnames).
7. Review the copy on the preview URL, then run one live signup and confirm.

## CI

GitHub Actions runs `npm ci`, `npm run typecheck`, `npm run lint:html` and `npm test` on every pull request and on every push to `main`.

## Usage check

Cloudflare sends no alert when a Free plan limit is near. A daily GitHub Actions run (`.github/workflows/usage-check.yml`, 21:47 UTC, also manual) fills this gap. It runs `node scripts/usage-check.mjs`.

What it does:

- Asks the Cloudflare GraphQL Analytics API for the current UTC day (00:00 UTC to now), account-wide.
- Reads KV reads, writes, deletes and lists (`kvOperationsAdaptiveGroups`) and requests (`workersInvocationsAdaptive` plus `pagesFunctionsInvocationsAdaptiveGroups`).
- Compares them with the Free plan daily limits and prints a table. The table is also in the run summary.
- Exit 0: all values are below the threshold. Exit 1: a value reached the threshold. Exit 2: API, auth or config error.
- A failed run is the alert. GitHub emails the failure.

| Metric | Free daily limit | Alert at 70% |
| --- | ---: | ---: |
| KV reads | 100,000 | 70,000 |
| KV writes | 1,000 | 700 |
| KV deletes | 1,000 | 700 |
| KV lists | 1,000 | 700 |
| Workers + Pages Functions requests | 100,000 | 70,000 |

Environment (set as repo secrets for the workflow):

| Name | Required | Value |
| --- | --- | --- |
| `CF_API_TOKEN` | yes | API token with only Account > Account Analytics > Read |
| `CF_ACCOUNT_ID` | yes | Cloudflare account ID (not the zone ID) |
| `USAGE_THRESHOLD` | no | Fraction of the limit, above 0 and at most 1. Default `0.7` |

Founder setup:

1. Cloudflare > Manage Account > Account API Tokens > Create Token > Create Custom Token. Name `gatecanary-usage-readonly`. Permission: Account > Account Analytics > Read. Account resources: include only the one account. Set an expiry date.
2. Copy the account ID from the Cloudflare dashboard (Workers & Pages overview).
3. GitHub > `gatecanary/site` > Settings > Secrets and variables > Actions: add secrets `CF_API_TOKEN` and `CF_ACCOUNT_ID`.
4. Run the workflow once by hand: Actions > Usage check > Run workflow. Read the table in the run summary. Exit code 2 with a GraphQL error means a dataset name or field is wrong: see the note below.
5. GitHub > Settings > Notifications > Actions: make sure failed workflow runs send email.
6. Make yourself the alert recipient. GitHub sends scheduled-run failures to the person who last enabled the workflow or changed its schedule, not to everyone. Signed in as the person who should get the alerts: Actions > Usage check > ⋯ > Disable workflow, then Enable workflow. Do this again after anyone else edits the schedule. A manual run does not prove that scheduled alerts reach you.

Run it locally with the same token: `CF_API_TOKEN=... CF_ACCOUNT_ID=... node scripts/usage-check.mjs`. The script never prints the token.

Notes:

- The run sees usage up to about 21:47 UTC. Analytics can lag a few minutes. Cloudflare limits reset at 00:00 UTC.
- The request total adds the Workers dataset and the Pages Functions dataset. If Cloudflare already counts Pages Functions in the Workers dataset, the total is too high (alerts early, never late). The first manual run prints both parts. Compare them with Workers & Pages > your Pages project > Functions Metrics.
- Resend is not covered. Its daily email quota (100/day on Free) cannot be read with a read-only key: Resend has only `full_access` and `sending_access` keys. Do not create a `full_access` key for monitoring. Check Resend > Settings > Usage by hand.
