# ShiftWise E2E Tests (Playwright)

End-to-end browser tests running against the full Django + Angular + PostgreSQL Podman stack.

## Prerequisites

1. Ensure `.env` has `DISABLE_THROTTLING=true` for local E2E runs (so repeated logins don't hit DRF's anonymous rate limit).
2. Install Playwright and Chromium (first time only):
   ```bash
   cd e2e
   npm install
   npx playwright install chromium
   ```

## Running Against Podman

```bash
# 1. Start the stack from the repo root
podman-compose up -d --build

# 2. Apply migrations and reset demo data
podman-compose exec -T backend python manage.py migrate --noinput
podman-compose exec -T backend python manage.py seed_demo --reset

# 3. Run Playwright tests
cd e2e
npm test
```

Useful modes:
- `npm run test:ui` — Interactive Playwright UI mode
- `npm run test:headed` — Watch Chromium run the tests
- `npm run report` — Open the HTML test report
