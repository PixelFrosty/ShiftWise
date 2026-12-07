import { expect, test } from '@playwright/test';
import { DEMO_PASSWORD, DEMO_USERS } from './helpers/auth';

test.describe('Authentication', () => {
  test('shows an error for invalid credentials', async ({ page }) => {
    await page.goto('/');

    await page.locator('#email').fill(DEMO_USERS.ceo);
    await page.locator('#password').fill('wrong-password-123');
    await page.getByRole('button', { name: 'Sign In' }).click();

    await expect(page.getByText('Email or password is incorrect. Try again.')).toBeVisible();
    await expect(page).toHaveURL(/\/$/);
  });

  test('signs in via UI, persists session on reload, and signs out', async ({ page }) => {
    await page.goto('/');

    await page.locator('#email').fill(DEMO_USERS.ceo);
    await page.locator('#password').fill(DEMO_PASSWORD);
    await page.getByRole('button', { name: 'Sign In' }).click();

    await expect(page).toHaveURL(/\/home$/);
    await expect(page.getByTestId('welcome')).toContainText('Welcome back, Alice');
    await expect(page.getByTestId('header-role-badge')).toHaveText('CEO');

    // Session restores from localStorage refresh token on full page reload
    await page.reload();
    await expect(page).toHaveURL(/\/home$/);
    await expect(page.getByTestId('welcome')).toContainText('Welcome back, Alice');

    // Sign out via header profile menu
    await page.getByRole('button', { name: 'Profile menu' }).click();
    await page.getByRole('button', { name: 'Sign out' }).click();

    await expect(page).toHaveURL(/\/$/);
    await expect(page.getByRole('button', { name: 'Sign In' })).toBeVisible();

    // Protected routes redirect back to landing page after sign out
    await page.goto('/home');
    await expect(page).toHaveURL(/\/$/);
  });
});
