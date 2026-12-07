import { expect, Page } from '@playwright/test';

export const API_URL = process.env.E2E_API_URL || 'http://127.0.0.1:8000/api';
export const DEMO_PASSWORD = process.env.E2E_DEMO_PASSWORD || 'demo123';

export const DEMO_USERS = {
  ceo: 'alice@demo.com',
  manager: 'bob@demo.com',
  employee: 'charlie@demo.com',
  unjoined: 'sam@demo.com',
  pending: 'jordan@demo.com',
} as const;

interface TokenPair {
  access: string;
  refresh: string;
}

export async function getApiToken(
  page: Page,
  email: string,
  password: string = DEMO_PASSWORD,
): Promise<TokenPair> {
  const response = await page.request.post(`${API_URL}/login/`, {
    data: { email, password },
  });
  expect(response.ok(), `API login failed for ${email}: ${response.status()}`).toBeTruthy();
  return (await response.json()) as TokenPair;
}

/**
 * Signs in via the Django API and seeds Angular's localStorage keys so tests
 * can start authenticated as any role without repeating the UI login form.
 */
export async function loginViaApi(
  page: Page,
  email: string,
  password: string = DEMO_PASSWORD,
): Promise<void> {
  const tokens = await getApiToken(page, email, password);

  // Load the app origin before writing localStorage, then reload into /home
  await page.goto('/');
  await page.evaluate(
    ({ access, refresh, userEmail }) => {
      localStorage.setItem('sw_access', access);
      localStorage.setItem('sw_refresh', refresh);
      localStorage.setItem('sw_email', userEmail);
    },
    { access: tokens.access, refresh: tokens.refresh, userEmail: email },
  );
}
