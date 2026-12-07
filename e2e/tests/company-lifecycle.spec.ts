import { expect, test } from '@playwright/test';
import { API_URL, DEMO_PASSWORD, DEMO_USERS, getApiToken, loginViaApi } from './helpers/auth';

test.describe('Company Lifecycle', () => {
  test('unjoined user can create a new company and permanently delete it without affecting the demo company', async ({ page }) => {
    const companyName = `E2E Temp Co ${Date.now()}`;
    const samTokens = await getApiToken(page, DEMO_USERS.unjoined);
    const samHeaders = { Authorization: `Bearer ${samTokens.access}` };

    try {
      await loginViaApi(page, DEMO_USERS.unjoined);
      await page.goto('/join-company');

      await expect(page.getByRole('heading', { name: 'Join a company' })).toBeVisible();

      // Create a brand-new company
      await page.locator('#newCompanyName').fill(companyName);
      await page.getByRole('button', { name: 'Create company' }).click();

      await expect(page).toHaveURL(/\/home$/);
      await expect(page.getByTestId('welcome')).toContainText('Welcome back, Sam');
      await expect(page.getByTestId('header-role-badge')).toHaveText('CEO');

      // Navigate to Company page and verify persistence across reload
      await page.goto('/companies');
      await expect(page.getByRole('heading', { name: companyName })).toBeVisible();
      await page.reload();
      await expect(page.getByRole('heading', { name: companyName })).toBeVisible();
      await expect(page.getByRole('heading', { name: 'Departments (1)' })).toBeVisible();
      await expect(page.getByText('Operations', { exact: true }).first()).toBeVisible();

      // Open 3-step Delete Company danger-zone modal
      const dangerZone = page.getByTestId('company-danger-zone');
      await dangerZone.getByTestId('leave').click();

      const modal = page.getByTestId('company-leave-modal');
      await expect(modal).toBeVisible();
      await expect(modal).toContainText('Step 1 of 3');
      await modal.getByTestId('leave-step1-next').click();

      // Step 2: confirm exact company name
      await expect(modal).toContainText('Step 2 of 3');
      const step2Submit = modal.getByTestId('leave-step2-submit');
      await expect(step2Submit).toBeDisabled();
      await modal.getByTestId('confirm-company-name').fill(companyName);
      await expect(step2Submit).toBeEnabled();
      await step2Submit.click();

      // Step 3: wrong password shows error, correct password deletes company
      await expect(modal).toContainText('Step 3 of 3');
      await modal.getByTestId('confirm-delete-password').fill('wrong-password-123');
      await modal.getByTestId('confirm-delete-company-btn').click();
      await expect(modal.getByTestId('leave-error')).toContainText('Incorrect password');

      await modal.getByTestId('confirm-delete-password').fill(DEMO_PASSWORD);
      await modal.getByTestId('confirm-delete-company-btn').click();

      // Redirected back to join-company as an unjoined user
      await expect(page).toHaveURL(/\/join-company$/);
      await expect(page.getByRole('heading', { name: 'Join a company' })).toBeVisible();

      // Reload /home to confirm deletion persisted server-side
      await page.goto('/home');
      await expect(page).toHaveURL(/\/join-company$/);

      // Verify existing demo company was untouched
      const aliceTokens = await getApiToken(page, DEMO_USERS.ceo);
      const aliceMeRes = await page.request.get(`${API_URL}/me/`, {
        headers: { Authorization: `Bearer ${aliceTokens.access}` },
      });
      expect(aliceMeRes.ok()).toBeTruthy();
      const aliceMe = (await aliceMeRes.json()) as { profile: { company: { name: string } } | null };
      expect(aliceMe.profile?.company.name).toBe('Northstar Retail & Logistics');
    } finally {
      // Safety net: if the test aborted before deleting the temp company, remove only that temp company
      const meRes = await page.request.get(`${API_URL}/me/`, { headers: samHeaders });
      if (meRes.ok()) {
        const me = (await meRes.json()) as { profile: { company: { name: string } } | null };
        if (me.profile?.company?.name === companyName) {
          await page.request.post(`${API_URL}/me/leave/`, {
            headers: samHeaders,
            data: { company_name: companyName, password: DEMO_PASSWORD },
          });
        }
      }
    }
  });
});
