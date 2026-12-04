# LendLoop

A neighbourhood tool-lending board. Neighbours list tools, ask to borrow them for a few days, and get notified when a request changes. A daily job reminds borrowers when something is overdue.

**Stack:** Next.js 16 (App Router) · TypeScript · Clerk · Convex · n8n 2.50 (self-hosted in Docker)

| | |
|---|---|
| Public page | Tagline, read-only list (name and category only), sign-in button |
| Signed in | List / edit / remove your tools, request a loan for a date range, approve or decline requests on your tools, mark loans returned, withdraw your own pending request, filter by category, **Browse · My listings · My requests · Incoming requests** |
| Admin | Remove any listing, see all loans, mark a member a **Trusted Lender**, see automation failures |
| Automations | Request notification (webhook), daily overdue reminder (schedule), error handler |

---

## Architecture

```
 Browser (Next.js + Clerk)
   │  Clerk session → JWT ("convex" template)
   ▼
 Convex ──────────── queries / mutations: every one checks identity + role
   │   mutation commits → scheduler.runAfter(0, notify.dispatch)
   │
   │  POST /webhook/lendloop-loan-event      HMAC: LENDLOOP_TO_N8N_SECRET
   ▼
 n8n  "Request notification"
   verify HMAC → 202 → drop repeats (eventId) → send (mock) → sign → POST /n8n/events
                                                                      │ HMAC: N8N_TO_LENDLOOP_SECRET
 n8n  "Daily overdue reminder" (09:00 UTC)                            ▼
   sign → POST /n8n/overdue-loans → one item per loan → send (mock) ─▶ Convex /n8n/events
                                                     └─ on failure ─▶ reminder_failed
 n8n  "Error handler" (errorWorkflow of both) ───────────────────────▶ Convex /n8n/events (workflow_error)
```

### Data model (`convex/schema.ts`)

- **users**: Clerk token identifier, display name, email, `role` (`admin` | `user`), `trustedLender`.
- **tools**: owner, name, category, condition, description. Soft-deleted with `removedAt` so loan history survives.
- **loans**: tool, owner, borrower, `startDate`/`endDate` (ISO days), `status` (`requested → approved | declined | cancelled`, `approved → returned`), `lastReminderAt`, `reminderCount`.
- **automationEvents**: everything the automations did (`notification_sent`, `notification_failed`, `reminder_sent`, `reminder_failed`, `workflow_error`). `idempotencyKey` is unique.

### Where the rules live

All authorization is in Convex functions (`convex/lib/auth.ts`: `requireUser`, `requireAdmin`). The UI hides buttons, but it isn't the gate.

| Rule | Function |
|---|---|
| Edit / remove a listing: owner only. Admin can remove any listing. | `tools.update`, `tools.remove` |
| Owner can't remove a tool that's out on loan (admin can) | `tools.remove` |
| Can't borrow your own tool; dates validated; no overlap with approved loans | `loans.request` |
| Approve / decline / mark returned: the lender only (admins included in the "no") | `loans.decide`, `loans.markReturned` |
| Withdraw a request: the borrower only | `loans.cancel` |
| My requests / incoming show only your own loans; the other party is a first name | `loans.myRequests`, `loans.incoming` |
| All loans, member list, Trusted Lender flag, automation failures: admin only | `loans.all`, `users.listForAdmin`, `users.setTrustedLender`, `automation.recentFailures` |
| Role and trusted flag are never taken from the client | `users.store` takes no arguments |
| First admin is set from the CLI (internal function) | `users.setRoleByEmail` |

### Automation activity on each loan (bonus)

Each loan card shows the last automation events from `automationEvents`, e.g. *"Reminder sent 2 days ago"*, *"Notification sent 3 hours ago"*. Admins get an **Automation errors** tab fed by `notification_failed`, `reminder_failed` and `workflow_error` events.

---

## Local setup

Prerequisites: Node 20.9+ (tested on 24), Docker, a Clerk account, and either a Convex account or Convex's local backend.

### 1. Install

```bash
git clone https://github.com/dhruvpaleja/lendloop && cd lendloop
npm install
```

### 2. Convex

```bash
npx convex dev            # pick "local" or log in for a cloud dev deployment; leave it running
```

This writes `CONVEX_DEPLOYMENT`, `NEXT_PUBLIC_CONVEX_URL` and `NEXT_PUBLIC_CONVEX_SITE_URL` to `.env.local`.

### 3. Clerk

1. Create a Clerk application.
2. In the Clerk dashboard, open **Integrations → Convex** and activate it. That gives Clerk tokens the `convex` audience.
3. Copy the keys into `.env.local` (see `.env.example`):
   ```
   NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY=pk_test_...
   CLERK_SECRET_KEY=sk_test_...
   ```
4. Tell Convex who issues the tokens (your Clerk Frontend API URL):
   ```bash
   npx convex env set CLERK_JWT_ISSUER_DOMAIN https://<your-app>.clerk.accounts.dev
   ```

### 4. Secrets for the Convex ↔ n8n link

Generate two different secrets, one per direction, and set them in both places:

```bash
OUT=$(openssl rand -hex 32); IN=$(openssl rand -hex 32)
npx convex env set LENDLOOP_TO_N8N_SECRET "$OUT"
npx convex env set N8N_TO_LENDLOOP_SECRET "$IN"
npx convex env set N8N_REQUEST_WEBHOOK_URL http://127.0.0.1:5678/webhook/lendloop-loan-event

cp n8n/.env.example n8n/.env   # put the same $OUT / $IN there, plus N8N_ENCRYPTION_KEY
```

`LENDLOOP_CONVEX_SITE_URL` in `n8n/.env` is how n8n reaches Convex: `http://host.docker.internal:3211` for the local backend, `https://<deployment>.convex.site` for a cloud one.

> **Cloud Convex + local n8n:** a cloud deployment can't reach `localhost`. Expose n8n with a tunnel (`cloudflared tunnel --url http://localhost:5678`) and use that URL in `N8N_REQUEST_WEBHOOK_URL`. With the local Convex backend no tunnel is needed.

If `N8N_REQUEST_WEBHOOK_URL` is not set, the app still works and notifications are skipped (logged).

### 5. n8n

```bash
docker compose up -d
```

The one-off `n8n-import` service imports the three workflows from `n8n/workflows/` and publishes them; then n8n starts on http://localhost:5678 (bound to 127.0.0.1). The error handler has to be published too: n8n 2.x only calls an error workflow that is active.

### 6. Run

```bash
npm run dev          # http://localhost:3000
```

Sign in, then make yourself admin:

```bash
npx convex run users:setRoleByEmail '{"email":"you@example.com","role":"admin"}'
```

### Try the automations without two accounts

```bash
npx convex run seed:demo
```

This creates two demo neighbours, an overdue approved loan and a new request. The request fires the notification workflow straight away. To run the reminder now instead of at 09:00, open **LendLoop · Daily overdue reminder** in n8n and click *Execute workflow* (it has a manual trigger), or:

```bash
docker compose exec -e N8N_RUNNERS_BROKER_PORT=5681 n8n n8n execute --id=LLoverdueRemind1
```

Set `LENDLOOP_SIMULATE_REMINDER_FAILURE=true` in `n8n/.env` to see the failure path write `reminder_failed`.

### Environment variables

| Where | Variable | Purpose |
|---|---|---|
| `.env.local` | `NEXT_PUBLIC_CONVEX_URL`, `CONVEX_DEPLOYMENT`, `NEXT_PUBLIC_CONVEX_SITE_URL` | Written by `npx convex dev` |
| `.env.local` | `NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY`, `CLERK_SECRET_KEY` | Clerk |
| Convex env | `CLERK_JWT_ISSUER_DOMAIN` | Clerk Frontend API URL, used in `convex/auth.config.ts` |
| Convex env | `N8N_REQUEST_WEBHOOK_URL` | n8n production webhook URL |
| Convex env + `n8n/.env` | `LENDLOOP_TO_N8N_SECRET` | Convex signs, n8n verifies |
| Convex env + `n8n/.env` | `N8N_TO_LENDLOOP_SECRET` | n8n signs, Convex verifies |
| `n8n/.env` | `LENDLOOP_CONVEX_SITE_URL` | Base URL of Convex HTTP actions |
| `n8n/.env` | `N8N_ENCRYPTION_KEY` | Encrypts n8n's stored credentials |
| `n8n/.env` | `LENDLOOP_SIMULATE_REMINDER_FAILURE` | Test switch for the failure branch |

`.env.local` and `n8n/.env` are git-ignored.

---

## Security decisions

- **Authorization in Convex.** Every public query and mutation resolves the caller from the verified Clerk JWT and checks ownership or role before reading or writing. Admin-only functions call `requireAdmin`. Role and Trusted Lender status can only be changed by an admin function or an internal (CLI-only) function. Tests cover each rule.
- **HMAC in both directions, with replay protection.** Requests carry `X-LendLoop-Timestamp` and `X-LendLoop-Signature: sha256=HMAC(secret, "<timestamp>.<raw body>")`. The receiver recomputes over the raw bytes, compares in constant time, and rejects anything more than 5 minutes old. Each direction has its own secret, so a leak on one side can't forge the other. Convex returns a bare `401` and logs the reason server-side only.
- **Secrets stay out of code and exports.** Convex reads secrets from its environment, n8n Code nodes read `$env.*` at run time. The exported workflow JSON contains no secrets, URLs or credential ids. `npm run n8n:check` scans for that and runs in `npm run check`.
- **Idempotent write-backs.** Every n8n → Convex write carries an `idempotencyKey` (`notification_sent:<loan>:<event>`, `reminder:<loan>:<day>`, `workflow_error:<execution>`). Convex mutations are serialisable transactions, so the check-then-insert on the unique key can't race: a retried or duplicated call returns `{duplicate: true}` with no side effects (the reminder counter only moves once). The overdue endpoint also skips loans reminded in the last 20 hours, so running the job twice doesn't double-remind.
- **At-most-once delivery on the n8n side.** Each loan event has a stable `eventId`. The notification workflow drops ids it has already processed (Remove Duplicates, "processed in previous executions"), so a Convex retry after a timeout doesn't send a second message.
- **Retries and visible failures.** Convex retries the webhook with backoff (10s, 30s, 90s, 270s) from a scheduled action. The user's mutation never waits on n8n or fails because of it. After the last attempt it records `notification_failed`. n8n HTTP nodes retry 3× (5s apart). Both workflows name **LendLoop · Error handler** as their error workflow; it logs the failure and records `workflow_error` in Convex, which admins see in the app.
- **Input limits.** Lengths are capped, dates are validated (no past starts, at most 30 days, at most 90 days ahead), and HTTP bodies over 16 KB are refused.
- **Headers.** `X-Frame-Options: DENY`, `nosniff`, a strict referrer policy and a locked-down permissions policy. n8n is bound to `127.0.0.1`.

## Data minimisation

- **Visitors** see tool name and category only (`tools.listPublic` returns exactly `_id`, `name`, `category`, and a test asserts it).
- **Members** see the other party's first name, never their email. Admins see full names and emails because they moderate.
- **Convex → n8n payload** carries only what a message needs: event, tool name, dates, the recipient's first name and email, and the other party's first name. It never includes the description, condition, the other party's email or internal user ids (a test asserts this). The notification workflow keeps only those fields after verifying the signature.
- **Overdue endpoint** returns loan id, tool name, end date, days overdue, and the borrower's first name and email.
- **n8n stores no payloads for successful runs** (`saveDataSuccessExecution: none`). Failed runs are kept for a week for debugging, then pruned. Logs mask emails (`s***@example.com`). The error workflow reports workflow, node and error message only.
- **Users table** keeps a display name and email from Clerk, refreshed on sign-in, plus the two role flags. Nothing else is copied out of Clerk.

---

## Repository layout

```
app/                     Next.js routes (/ public, /board signed in)
components/              UI: board views, admin panel, shared bits
convex/
  schema.ts              tables and indexes
  lib/auth.ts            requireUser / requireAdmin
  lib/hmac.ts            sign / verify (Web Crypto, constant-time compare)
  tools.ts loans.ts users.ts
  notify.ts              Convex → n8n webhook with retries
  automation.ts          idempotent event log, overdue query
  http.ts                n8n → Convex endpoints
  seed.ts                demo data (internal)
  *.test.ts              convex-test suites
n8n/
  workflows/*.json       exported workflows (import these)
  build-workflows.mjs    generates the JSON (shared signing code lives here once)
  check-no-secrets.mjs   fails if a secret-looking value is in the exports
docker-compose.yml       n8n + one-off import/publish
PRODUCTION.md            what I'd change for production
```

## Scripts

```bash
npm run typecheck   # app + convex
npm run lint
npm test            # 20 convex-test cases: role rules, HMAC, idempotency, retries, payload shape
npm run n8n:check   # no secrets in exported workflows
npm run build
npm run check       # all of the above
```

## How it was tested

- `npm test`: role rules (owner-only edits, lender-only decisions, admin-only views, no self-escalation), date and overlap rules, HMAC verification (tampered, wrong secret, stale), idempotent write-back (same key twice → one event, counter +1), overdue endpoint shape and cooldown, notification payload shape and signature, retry-then-fail recording.
- End to end against a local Convex backend and n8n 2.50.6: the seed fired a signed notification. n8n verified it, sent the mock message and wrote `notification_sent` back. A forged signature got `401`. A repeated event id was accepted but not re-sent. The reminder wrote `reminder_sent` and a second run found nothing due. With the failure switch on it wrote `reminder_failed`, and a failing write-back triggered the error handler, which recorded `workflow_error` in Convex.

See [PRODUCTION.md](PRODUCTION.md) for what I'd change before real users.
