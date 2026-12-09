# MyWallet frontend

React + Vite + TypeScript + Tailwind app. Self-contained: its own `package.json`, `.env`, `Dockerfile`.

```bash
cp .env.example .env     # API_URL = backend address for the dev proxy (default http://localhost:4000)
npm install
npm run dev              # http://localhost:5173 (proxies /api to the backend)
npm test                 # component tests
npm run build            # production build in dist/
npx playwright test      # end-to-end; needs backend + databases running
```
The app calls the backend only through `/api/v1`; in production nginx (`nginx.conf`) proxies `/api/` to the backend.

For a separate frontend/API deployment, set `VITE_API_URL` at frontend build time to the API origin (for example, `https://my-wallet-api.onrender.com`, without a trailing slash). Set the API's `APP_ORIGIN` to the exact frontend origin. For cross-site deployments, set `COOKIE_SAMESITE=none`; keep `COOKIE_DOMAIN` unset. The frontend uses same-origin `/api` requests when `VITE_API_URL` is empty.

## Install on mobile or desktop
The production site is installable as a Progressive Web App (PWA). Open it over HTTPS in a supported browser and choose **Install app** in the app header (or browser install menu). On iPhone/iPad, open the site in Safari, tap **Share**, then **Add to Home Screen**. The service worker caches only the static app shell and assets; API responses and financial data are never cached.
