FinanceTracker
===========================

<img width="943" height="471" alt="landing-page" src="https://github.com/user-attachments/assets/78ff2e95-aa41-4571-a043-0128c4913fc6" />


This is a repository for a budget app that allows users to enter their income and expenses in order to budget more efficiently.

Structure
- packages/api: Express + TypeScript + Prisma (SQLite) backend
- packages/web: Vite + React + TypeScript frontend with Tailwind

-----

### Quick start
1. From repo root open two terminals.

2. Backend:
   - cd packages/api
   - npm install
   - npm run dev

3. Frontend:
   - cd packages/web
   - npm install
   - npm run dev

-----

### Deployment

**Backend: Render (Web Service)**
- Root Directory: `packages/api`
- Build Command: `npm ci --include=dev && npm run build`
- Start Command: `npm start`
- Health Check Path: `/health`
- Environment variables:
  - `NODE_ENV=production`
  - `SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY` (run `supabase.sql` in your Supabase project first)
  - `JWT_SECRET`: a long random string
  - `CORS_ORIGIN`: your Netlify URL, e.g. `https://your-site.netlify.app` (comma-separate multiple origins)

In production the API refuses to start without these, and it never falls back to the local JSON store, because Render's disk is wiped on each deploy.

**Frontend: Netlify**
- Build settings are read from `netlify.toml` (base `packages/web`, publish `dist`, SPA redirect).
- Environment variable: `VITE_API_BASE_URL=https://your-api.onrender.com` (no trailing slash). It is baked in at build time, so trigger a new deploy after changing it.
