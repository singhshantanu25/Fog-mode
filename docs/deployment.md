# Deploying the frontend to AWS Amplify Hosting

Phase 2 target: Amplify Hosting in **Asia Pacific (Mumbai), ap-south-1**.

## Why a static export

The web app is entirely client-rendered: it talks to the API through
`services/api.ts` and needs no server runtime. `next.config.ts` sets
`output: "export"`, so `npm run build` writes plain files to `apps/web/out`.
Amplify serves those from its CDN, which is cheaper than SSR compute, avoids
Next.js-version support issues on Amplify's SSR platform, and makes deep links
trivial. Journey pages use `?id=` query strings, so every journey (including
ones created in the browser) refreshes and deep-links without rewrite rules.

## What you need

- An AWS account with permission to create Amplify apps in ap-south-1.
- The repo pushed to GitHub, GitLab, Bitbucket or CodeCommit.
- Nothing billable beyond Amplify Hosting's build minutes and data transfer.

## Steps

1. **Push the repo.** From the repo root:
   ```bash
   git init && git add . && git commit -m "Fog Mode: Phase 1 frontend"
   git branch -M main
   git remote add origin https://github.com/<you>/fog-mode.git
   git push -u origin main
   ```
2. **Create the app.** AWS console → switch region to **Asia Pacific (Mumbai)**
   → AWS Amplify → *Create new app* → choose your Git provider → authorise →
   pick the `fog-mode` repo and `main` branch.
3. **Monorepo settings.** Tick *My app is a monorepo* and enter `apps/web` as
   the app root. Amplify detects `amplify.yml` at the repo root; keep it.
4. **Environment variables** (App settings → Environment variables):
   | Variable | Value |
   | --- | --- |
   | `AMPLIFY_MONOREPO_APP_ROOT` | `apps/web` |
   | `NEXT_PUBLIC_USE_MOCKS` | `true` |
   | `NEXT_PUBLIC_API_BASE_URL` | *(leave empty until Phase 3)* |
5. **Custom 404.** App settings → Rewrites and redirects → add:
   | Source | Target | Type |
   | --- | --- | --- |
   | `/<*>` | `/404.html` | 404 (Rewrite) |
6. **Deploy.** *Save and deploy*. The build installs from the repo root, runs
   the engine tests, typechecks and exports. A failing test stops the deploy.

## Verify the live URL

Open `https://main.<app-id>.amplifyapp.com` and check:

- [ ] `/`, `/dashboard/`, `/journeys/new/`, `/alerts/`, `/assistant/` load
- [ ] Open a journey, refresh the page: it reloads the same journey
- [ ] Paste a journey link into a new tab: deep link works
- [ ] Create a journey, simulate +15 min: risk and alerts update
- [ ] Mobile (390 px) and desktop (1440 px) layouts
- [ ] Browser console has no errors
- [ ] An unknown path shows the Fog Mode 404 page

## Local equivalent

```bash
npm ci && npm run test && npm run build
npx serve apps/web/out    # serves the exact files Amplify will
```

Build verification run in the build workspace: engine tests 13/13 passing,
strict typecheck clean, `next build` exported 8 routes, zero console errors on
every page at desktop and mobile widths.
