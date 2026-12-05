# DEPLOYMENT

## Local
```bash
cp .env.example .env            # fill the three secrets: openssl rand -hex 32
docker compose up -d mongo redis
npm install
npm run dev:backend
```
The compose `mongo` service runs a single-node **replica set** (`rs0`) — required for multi-document transactions (transfers). A standalone `mongod` will make the server refuse to start (`assertTransactionsSupported`).

Run the full suite including MongoDB tests:
```bash
MONGODB_TEST_URI='mongodb://localhost:27017/mywallet_test?replicaSet=rs0&directConnection=true' npm test
```

## Production on Render
- The repository includes [`render.yaml`](../render.yaml) to configure the API with the production build/start commands and to create and wire a Render Key Value service. If you already created the API manually, change its **Build Command** to `npm ci && npm run build`, its **Start Command** to `npm start`, and its health check to `/health`; the YAML only applies when creating or syncing a Render Blueprint.
- In the existing service's Environment settings, either remove the malformed `REDIS_URL` to run without Redis, or replace it with the Key Value service's **internal connection string** (it starts with `redis://`). Without Redis, rate limits use per-instance memory and background jobs are disabled. Do not include quotes, a trailing slash, or paste an HTTPS REST endpoint. With the Blueprint, Render supplies this value automatically.
- **MongoDB Atlas** M10+ (replica set by default; enable backups/PITR, encryption at rest, IP allow-list).
- For production background jobs and shared rate limits, create a Render **Key Value** service in the same region as the API. Set the API's `REDIS_URL` to that service's **internal URL**; don't use the external URL for a service running on Render. For Upstash, use its full Redis TCP URL (`rediss://default:<password>@<host>:6379`), not the HTTPS REST URL. A scheme-less `//default:...@host:6379` value is normalized to `rediss://` for compatibility.
- Deploy `backend/` as a Render **Web Service** with root directory `backend`, build command `npm ci && npm run build`, start command `npm start`, and health-check path `/health`. Do not use `npm run dev` in production.
- Deploy `frontend/` as a Render **Static Site** with root directory `frontend`, build command `npm ci && npm run build`, and publish directory `dist`. Add a rewrite from `/*` to `/index.html` so React Router routes such as `/login` load the app. Set frontend build variable `VITE_API_URL` to the API's public origin (for example, `https://my-wallet-gzdo.onrender.com`, no trailing slash).
- For Vercel, use `frontend/` as the project root and `npm run build` / `dist` as the build and output settings. [`frontend/vercel.json`](../frontend/vercel.json) proxies `/api/*` requests to the Render API and then rewrites app routes like `/login` to the SPA. Leave `VITE_API_URL` unset so the browser calls same-origin `/api/v1/*` and Vercel forwards those requests to Render; redeploy after changing the routing file.
- On the API, set `NODE_ENV=production`, `APP_ORIGIN` to the exact frontend origin, and `COOKIE_SAMESITE=none` for the separate frontend/API sites; leave `COOKIE_DOMAIN` unset. Set `MONGODB_URI`, `SESSION_SECRET`, and `FIELD_ENCRYPTION_KEY` to valid production values, and configure the other required environment variables from `backend/src/config/env.ts`. Do not put secrets in frontend variables.
- To show Google sign-in in production, set both `GOOGLE_CLIENT_ID` and `GOOGLE_CLIENT_SECRET` on the Render API. For Vercel, keep `APP_ORIGIN` as the exact frontend origin and register `${APP_ORIGIN}/api/v1/auth/google/callback` as an authorized redirect URI; Vercel proxies that callback to Render. For a separately hosted frontend without an `/api` proxy (such as a Render Static Site), set `GOOGLE_REDIRECT_URI` to the public API origin plus `/api/v1/auth/google/callback`, and register that exact URL in Google Cloud Console. The frontend displays the button only when the API's `/api/v1/auth/providers` response returns `{"google":true}`.
- If Redis errors continue, the API log now includes a redacted error message and code, and consolidates repeated connection errors to one warning per 30 seconds. Check the URL, region, and TLS requirements in the Render Key Value **Connect** panel.
- Separate dev/staging/prod databases and secrets; never commit `.env`.
- Mail transport and payment provider are **not configured/implemented yet**.

## Backup & restore
Atlas continuous backup + PITR; test a restore into staging before pilot. Documented procedure to be completed in Phase 8.

## Client container (added)
`docker compose up --build` builds the Vite frontend served by nginx on :8080, proxying `/api/` to the server so cookies stay same-origin. Set `APP_ORIGIN=http://localhost:8080` in `.env` for local compose use; production must be https.

## Mail
Set `SMTP_URL` (e.g. `smtps://user:pass@host:465`) and `EMAIL_FROM`. Without it production sends no email; with `REQUIRE_EMAIL_VERIFICATION` on (default in production) users cannot log in until verified, so configure SMTP before launch.

## Indexes
Mongoose `autoIndex` is dev-only. In production run the index build once on deploy (`cd backend && npm run db:sync-indexes`) before serving traffic; unique indexes (idempotency keys, reversals, recurring occurrences) are correctness-critical.
