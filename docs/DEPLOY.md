# Deploying UpTo

How the production setup fits together, and every dashboard step in order.
Written for WO-2 (backend on Render), WO-6 (secrets as platform env vars) and
WO-10 (backups and keep-awake). Nothing secret belongs in this repo; it is
public.

```
browser ──> Vercel (Next.js, web/) ──/api/* rewrite──> Render (Express, backend/) ──> Supabase Postgres
   └──────────── live chat socket (wss) ───────────────────┘        ▲
                                         Render Cron Jobs ──────────┘  (importer, reminders)
```

- The browser calls `/api` on the Vercel domain and Next proxies it to Render
  (`web/next.config.ts`), so the session cookie is first-party. The chat socket
  connects to Render directly with a short-lived token.
- The backend cannot run on Vercel: live chat needs a process that stays up.
- Render runs in **Virginia**, next to Supabase `us-east-1`. Each Home load is
  three `GET /events`, each about 8 queries, so distance to the database is
  most of the latency (see the WO-11 commit for measurements).

## Costs (decide before starting)

| Item | Plan | Cost |
| --- | --- | --- |
| Backend | Render `0.5c-512mb` ("Starter") | $7/month |
| Importer, every 6 h | Render Cron Job | about $0.02/month |
| Reminders, every 10 min | Render Cron Job | about $0.70/month |
| Sentry, Gemini, Vercel Hobby, Supabase Free | free tiers | $0 |

Render's free web service is possible but breaks three things: it cannot send
SMTP on ports 465/587 (Gmail: no verification codes, no password resets), it
has no pre-deploy command (migrations), and it sleeps after 15 minutes idle
(about a minute to wake, and every chat socket drops). Cron Jobs have no free
plan. If the team goes free: set `plan: free` in `render.yaml`, delete the two
cron services, move the migrate step to the end of `buildCommand`, switch
email to an HTTP API (Resend, Postmark), and use the keep-awake workflow below.

## Environment variables

### Render: `upto-backend`

| Variable | Value |
| --- | --- |
| `DATABASE_URL` | Supabase **transaction** pooler, port 6543, ending `?pgbouncer=true` |
| `DIRECT_URL` | Supabase **session** pooler, port 5432 (migrations only) |
| `SESSION_SECRET` | `openssl rand -base64 32`, generated once, never committed |
| `WEB_ORIGIN` | The Vercel production URL, e.g. `https://upto.vercel.app`, no trailing slash |
| `NODE_ENV` | `production` (set by `render.yaml`) |
| `TRUST_PROXY` | `2` (set by `render.yaml`): Render's proxy plus the web app's `/api` proxy |
| `NODE_VERSION` | `24` (set by `render.yaml`) |
| `EMAIL_HOST` | `smtp.gmail.com` (set by `render.yaml`) |
| `EMAIL_USER` | The Gmail account Abe set up |
| `EMAIL_APP_PASSWORD` | That account's Google app password |
| `EMAIL_FROM` | e.g. `UpTo <that-account@gmail.com>`; empty uses `UpTo <EMAIL_USER>` |
| `SENTRY_DSN` | The backend Sentry project's DSN |
| `GEMINI_API_KEY` | From aistudio.google.com/apikey |
| `VAPID_PUBLIC_KEY`, `VAPID_PRIVATE_KEY`, `VAPID_SUBJECT` | The pair from `npx web-push generate-vapid-keys` (WO-14), and `mailto:` a team inbox |
| `PORT` | Do not set. Render sets it. |

Cron `upto-import-events`: `DATABASE_URL`, `SENTRY_DSN`.
Cron `upto-event-reminders`: `DATABASE_URL`, `VAPID_PUBLIC_KEY`, `VAPID_PRIVATE_KEY`, `VAPID_SUBJECT`.

### Vercel: the web project

| Variable | Value |
| --- | --- |
| `NEXT_PUBLIC_API_URL` | `https://upto-backend.onrender.com` (the Render URL) |
| `NEXT_PUBLIC_USE_FIXTURES` | `false` |
| `NEXT_PUBLIC_SENTRY_DSN` | The web Sentry project's DSN |
| `SENTRY_DSN` | Same DSN (server-side errors) |
| `NEXT_PUBLIC_CONTACT_EMAIL` | A team inbox, shown on /privacy and /terms |
| `SENTRY_AUTH_TOKEN`, `SENTRY_ORG`, `SENTRY_PROJECT` | Optional: readable browser stack traces |

`NEXT_PUBLIC_*` values are baked in at build time: redeploy after changing one.

## Secrets (WO-6)

- Every secret lives only in the Render and Vercel dashboards and each
  person's own `.env`. `.env.example` holds placeholders only; `git log -p --
  .env.example` shows no real value was ever committed (checked for WO-6),
  and no `.env` file was ever committed.
- **Rotate the Supabase database password now.** It has been pasted in chat
  logs, and the repo is public. Rotating it breaks every `.env` and platform
  variable that holds it, so do it first and paste the new one everywhere.
- Rotate `SESSION_SECRET` only on purpose: changing it signs everyone out.

## Backups (WO-10)

Supabase's free plan keeps **no backups**, and this database has been lost
once already. Take your own:

```bash
brew install postgresql@17          # pg_dump must be at least the server's version
PATH="$(brew --prefix postgresql@17)/bin:$PATH" scripts/backup-db.sh
```

It reads `DIRECT_URL` from `.env`, writes `~/upto-backups/upto-<time>.dump`
(mode 600), and only reads from the database. Suggested schedule: every
Sunday evening, before any migration, and before any bulk data change. Keep
the last four weekly dumps somewhere private (a personal or team Google
Drive), never in the repo and never as a CI artifact. Restore into a scratch
database first; the commands are at the top of the script.

## Pausing (WO-10)

Supabase pauses a free project after about a week with no database activity
(it emails a warning first; a paused project can be resumed from the
dashboard, data intact). The reminders cron queries every 10 minutes, which is
enough while it runs. Without it, set the repository variable `BACKEND_URL`
and `.github/workflows/keep-awake.yml` queries the feed once a day. A pinger on
`/health` would not help: it never touches the database. Over long breaks,
expect the project to pause and resume it when you are back.
