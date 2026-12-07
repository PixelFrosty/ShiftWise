import { expect, test } from '@playwright/test';
import { API_URL, DEMO_USERS, getApiToken, loginViaApi } from './helpers/auth';

test.describe('Route & Role Guards', () => {
  test('unauthenticated visitors are redirected to sign-in', async ({ page }) => {
    for (const route of ['/home', '/schedules', '/employees', '/departments']) {
      await page.goto(route);
      await expect(page).toHaveURL(/\/$/);
    }
  });

  test('employee is limited to employee routes', async ({ page }) => {
    await loginViaApi(page, DEMO_USERS.employee);
    await page.goto('/home');

    await expect(page.getByTestId('welcome')).toContainText('Welcome back, Charlie');
    await expect(page.getByTestId('header-role-badge')).toHaveText('Employee');
    await expect(page.getByTestId('card-schedules')).toBeVisible();
    await expect(page.getByTestId('card-time off')).toBeVisible();
    await expect(page.getByTestId('card-availability')).toBeVisible();
    await expect(page.getByTestId('card-employees')).toBeHidden();

    for (const restricted of ['/employees', '/compatibility', '/codes', '/departments']) {
      await page.goto(restricted);
      await expect(page).toHaveURL(/\/home$/);
    }
  });

  test('manager can access team management routes but not CEO-only departments', async ({ page }) => {
    await loginViaApi(page, DEMO_USERS.manager);
    await page.goto('/home');

    await expect(page.getByTestId('welcome')).toContainText('Welcome back, Bob');
    await expect(page.getByTestId('header-role-badge')).toHaveText('Manager');

    await page.goto('/codes');
    await expect(page).toHaveURL(/\/codes$/);
    await expect(page.getByRole('heading', { name: 'Invite Codes' })).toBeVisible();

    await page.goto('/employees');
    await expect(page).toHaveURL(/\/employees$/);

    await page.goto('/departments');
    await expect(page).toHaveURL(/\/home$/);
  });

  test('CEO can access CEO-only departments route', async ({ page }) => {
    await loginViaApi(page, DEMO_USERS.ceo);
    await page.goto('/departments');

    await expect(page).toHaveURL(/\/departments$/);
  });

  test('unjoined user is routed to join-company and can submit and withdraw an invite code', async ({ page }) => {
    const managerTokens = await getApiToken(page, DEMO_USERS.manager);
    const codeRes = await page.request.post(`${API_URL}/join-codes/ensure/`, {
      headers: { Authorization: `Bearer ${managerTokens.access}` },
      data: { role: 'employee' },
    });
    expect(codeRes.ok()).toBeTruthy();
    const { code } = (await codeRes.json()) as { code: string };

    await loginViaApi(page, DEMO_USERS.unjoined);
    await page.goto('/home');

    await expect(page).toHaveURL(/\/join-company$/);
    await expect(page.getByRole('heading', { name: 'Join a company' })).toBeVisible();

    await page.locator('#code').fill(code);
    await page.getByRole('button', { name: 'Join company' }).click();

    await expect(page.getByTestId('pending-join-card')).toBeVisible();
    await expect(page.getByRole('heading', { name: 'Awaiting Placement' })).toBeVisible();

    await page.getByRole('button', { name: 'Withdraw Request' }).click();
    await expect(page.getByRole('heading', { name: 'Join a company' })).toBeVisible();
  });
});
