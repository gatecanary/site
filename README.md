# site

Source for gatecanary.dev: a static landing page and a waitlist.

Planned layout. Only `src/` and `test/` exist on this branch:

- `public/` (landing page, later task) is plain HTML and CSS. There is no framework and no build step.
- `functions/` (later task) holds two Cloudflare Pages Functions that add signups to a Resend audience with double opt-in.
- `src/` holds shared TypeScript code. `test/` holds the Vitest tests.

## Local preview

Needs Node 22 or newer.

Preview is not available yet. `public/` and `functions/` do not exist on this branch, so `npm run dev` has nothing to serve yet. The landing page and functions tasks add them. After that, this is the flow:

```sh
npm ci
cp .dev.vars.example .dev.vars   # then put real values in .dev.vars
npm run dev
```

`npm run dev` runs `wrangler pages dev public --kv WAITLIST_KV`. It serves `public/` and the functions, with a local KV store. `.dev.vars` is git-ignored. Do not commit secrets.

## Scripts

| Script | What it does |
| --- | --- |
| `npm test` | Runs the Vitest tests |
| `npm run typecheck` | Runs `tsc --noEmit` |
| `npm run lint:html` | Runs html-validate on `public/**/*.html` (needs the landing page) |
| `npm run dev` | Local preview with Wrangler (needs the landing page and functions) |

## Environment and bindings

There is no `wrangler.toml`. The functions (later task) will read these. Set them in the Cloudflare Pages dashboard (Settings > Variables and Secrets, Bindings). For local preview, use `.dev.vars` and the `--kv` flag.

| Name | Kind | Value |
| --- | --- | --- |
| `RESEND_API_KEY` | secret | Resend API key |
| `RESEND_AUDIENCE_ID` | variable | Resend audience ID for the waitlist |
| `CONFIRM_SECRET` | secret | At least 32 random bytes, base64 |
| `SITE_URL` | variable | `https://gatecanary.dev` |
| `FROM_EMAIL` | variable | `gatecanary <beta@gatecanary.dev>` |
| `WAITLIST_KV` | KV binding | Workers KV namespace for throttling |

## Deploy

Not set up yet. It needs `public/` and `functions/` from the later tasks. The plan is to use the Cloudflare Pages Git integration: build output directory `public`, empty build command, production deploys on push to `main`, preview deployments for pull requests.

## CI

GitHub Actions runs `npm ci`, `npm run typecheck` and `npm test` on every pull request and on every push to `main`.
