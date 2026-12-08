# site

Source for gatecanary.dev: a static landing page and a waitlist.

- `public/` is plain HTML and CSS. There is no framework and no build step.
- `functions/` holds two Cloudflare Pages Functions that add signups to a Resend audience with double opt-in.
- `src/` holds shared TypeScript code. `test/` holds the Vitest tests.

## Local preview

Needs Node 22 or newer.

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
| `npm run lint:html` | Runs html-validate on `public/**/*.html` |
| `npm run dev` | Local preview with Wrangler |

## Environment and bindings

There is no `wrangler.toml`. Set these in the Cloudflare Pages dashboard (Settings > Variables and Secrets, Bindings). For local preview, use `.dev.vars` and the `--kv` flag.

| Name | Kind | Value |
| --- | --- | --- |
| `RESEND_API_KEY` | secret | Resend API key |
| `RESEND_AUDIENCE_ID` | variable | Resend audience ID for the waitlist |
| `CONFIRM_SECRET` | secret | At least 32 random bytes, base64 |
| `SITE_URL` | variable | `https://gatecanary.dev` |
| `FROM_EMAIL` | variable | `gatecanary <beta@gatecanary.dev>` |
| `WAITLIST_KV` | KV binding | Workers KV namespace for throttling |

## Deploy

Deploy uses the Cloudflare Pages Git integration. Set the build output directory to `public` and leave the build command empty. Every push to `main` deploys to production. Pull requests get preview deployments.

## CI

GitHub Actions runs `npm ci`, `npm run typecheck` and `npm test` on every pull request and on every push to `main`.
