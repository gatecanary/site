# site

Source for gatecanary.dev: a static landing page and a waitlist.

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
| `FROM_EMAIL` | variable | `gatecanary <beta@gatecanary.dev>` |
| `WAITLIST_KV` | KV binding | Workers KV namespace for throttling |

## Deploy

Deploy uses the Cloudflare Pages Git integration: preview deployments for pull requests, production on push to `main`. Build command: none. Output directory: `public`.

Founder steps:

1. Cloudflare > Workers & Pages > Create > Pages > Connect to Git > `gatecanary/site`. Project name `gatecanary-site`, build command empty, output directory `public`, production branch `main`.
2. Storage > KV: create the namespace `gatecanary-waitlist`. In the Pages project: Settings > Bindings > KV, name `WAITLIST_KV`, that namespace.
3. Pages > Settings > Variables and Secrets (Production): `RESEND_API_KEY` (secret), `CONFIRM_SECRET` (secret; `openssl rand -base64 32`), `RESEND_AUDIENCE_ID`, `SITE_URL`, `FROM_EMAIL`. Then redeploy.
4. Pages > Custom domains: `gatecanary.dev` and `www.gatecanary.dev`. Add a redirect rule from `www.gatecanary.dev` to `gatecanary.dev`.
5. Pages > Metrics: enable Web Analytics.
6. Cloudflare > SSL/TLS > Edge Certificates: enable HSTS for `gatecanary.dev` (after HTTPS works on both hostnames).
7. Review the copy on the preview URL, then run one live signup and confirm.

## CI

GitHub Actions runs `npm ci`, `npm run typecheck`, `npm run lint:html` and `npm test` on every pull request and on every push to `main`.
