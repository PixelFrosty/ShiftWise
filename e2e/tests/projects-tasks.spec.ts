import { expect, test } from '@playwright/test';
import { API_URL, DEMO_USERS, getApiToken, loginViaApi } from './helpers/auth';

test.describe('Projects & Tasks', () => {
  test('CEO can create a project, add a task with skill & assignee, filter, reload, and delete both', async ({ page }) => {
    const suffix = Date.now();
    const projectName = `E2E Store Reset ${suffix}`;
    const taskName = `E2E Restock Aisles ${suffix}`;

    await loginViaApi(page, DEMO_USERS.ceo);
    await page.goto('/projects');

    // Open New Project modal and verify validation
    await page.getByTestId('new-project').click();
    await expect(page.getByTestId('project-modal')).toBeVisible();
    await page.getByTestId('save-project').click();
    await expect(page.getByTestId('project-modal-error')).toContainText('Give the project a name.');

    // Create High priority project
    await page.getByTestId('project-name').fill(projectName);
    await page.locator('#pprio').selectOption('high');
    await page.locator('#pdesc').fill('Temporary E2E project for persistence verification.');
    await page.getByTestId('save-project').click();

    await expect(page.getByTestId('project-modal')).toBeHidden();

    const projectCard = page.getByTestId('project').filter({ hasText: projectName });
    await expect(projectCard).toBeVisible();
    await expect(projectCard.getByTestId('project-progress')).toContainText('0 of 0 done');

    // Reload to verify DB persistence
    await page.reload();
    await expect(projectCard).toBeVisible();

    // Expand project and add a task requiring Forklift assigned to Charlie Davis
    await projectCard.getByTestId('project-toggle').click();
    await projectCard.getByTestId('add-task').click();
    const taskModal = page.getByTestId('project-task-modal');
    await expect(taskModal).toBeVisible();

    await taskModal.getByTestId('task-title-input').fill(taskName);
    await taskModal.getByRole('button', { name: 'Forklift' }).click();
    await taskModal.getByTestId('task-assignee-select').selectOption({ label: 'Charlie Davis' });
    await taskModal.getByTestId('save-task').click();

    await expect(taskModal).toBeHidden();

    // Wait for reload() to finish updating the already-expanded project card
    await expect(projectCard.getByTestId('project-progress')).toContainText('0 of 1 done');
    const taskRow = projectCard.getByTestId('project-task').filter({ hasText: taskName });
    await expect(taskRow).toBeVisible();
    await expect(taskRow).toContainText('Forklift');
    await expect(taskRow.getByTestId('assignee')).toContainText('Assigned: Charlie Davis');

    // Search & priority filter
    await page.getByTestId('project-search').fill(taskName);
    await expect(projectCard).toBeVisible();
    await page.getByTestId('project-priority-filter').selectOption('low');
    await expect(projectCard).toBeHidden();
    await page.getByTestId('clear-project-filters').click();
    await expect(projectCard).toBeVisible();

    // Clean up task and project
    await taskRow.getByTestId('delete-task').click();
    await expect(taskRow).toBeHidden();

    page.once('dialog', (dialog) => dialog.accept());
    await projectCard.getByTestId('delete-project').click();
    await expect(projectCard).toBeHidden();

    await page.reload();
    await expect(projectCard).toBeHidden();
  });

  test('manager can create a task on /tasks, update status, filter, reload, and delete it', async ({ page }) => {
    const suffix = Date.now();
    const taskName = `E2E Forklift Check ${suffix}`;

    await loginViaApi(page, DEMO_USERS.manager);
    await page.goto('/tasks');

    await page.getByTestId('new-task-btn').click();
    const modal = page.getByTestId('task-modal');
    await expect(modal).toBeVisible();

    await modal.getByTestId('task-name-input').fill(taskName);
    await modal.getByTestId('task-priority-select').selectOption('high');
    await modal.getByTestId('task-desc-input').fill('Verify pallet safety sensors.');
    await modal.getByRole('button', { name: 'Forklift' }).click();
    await modal.getByTestId('save-task-btn').click();

    await expect(modal).toBeHidden();

    const taskCard = page.getByTestId('task-card').filter({ hasText: taskName });
    await expect(taskCard).toBeVisible();
    await expect(taskCard.getByTestId('task-status-badge')).toHaveText('To Do');
    await expect(taskCard.getByTestId('task-priority-badge')).toContainText('high priority');
    await expect(taskCard).toContainText('Forklift');

    // Update status inline and verify persistence after reload
    await taskCard.getByTestId('task-status-select-inline').selectOption('in_progress');
    await expect(taskCard.getByTestId('task-status-badge')).toHaveText('In Progress');

    await page.reload();
    await expect(taskCard).toBeVisible();
    await expect(taskCard.getByTestId('task-status-badge')).toHaveText('In Progress');

    // Filter by status pill & search query
    await page.getByPlaceholder('Search tasks by name, description, or assignee...').fill(taskName);
    await page.getByRole('button', { name: /^In Progress \(/ }).click();
    await expect(taskCard).toBeVisible();

    await page.getByRole('button', { name: /^Done \(/ }).click();
    await expect(taskCard).toBeHidden();

    await page.getByRole('button', { name: /^All \(/ }).click();
    await page.getByRole('button', { name: 'Clear' }).click();
    await expect(taskCard).toBeVisible();

    // Clean up via two-step delete
    await taskCard.getByTestId('delete-task-btn').click();
    await taskCard.getByTestId('confirm-delete-task').click();
    await expect(taskCard).toBeHidden();

    await page.reload();
    await expect(taskCard).toBeHidden();
  });

  test('employee sees assigned project task and can update its status', async ({ page }) => {
    const suffix = Date.now();
    const projectName = `E2E Employee Project ${suffix}`;
    const taskName = `E2E Employee Task ${suffix}`;

    const ceoTokens = await getApiToken(page, DEMO_USERS.ceo);
    const ceoHeaders = { Authorization: `Bearer ${ceoTokens.access}` };
    const ceoMeRes = await page.request.get(`${API_URL}/me/`, { headers: ceoHeaders });
    expect(ceoMeRes.ok()).toBeTruthy();
    const ceoMe = (await ceoMeRes.json()) as { profile: { company: { id: number } } };
    const companyId = ceoMe.profile.company.id;

    const empTokens = await getApiToken(page, DEMO_USERS.employee);
    const empMeRes = await page.request.get(`${API_URL}/me/`, {
      headers: { Authorization: `Bearer ${empTokens.access}` },
    });
    expect(empMeRes.ok()).toBeTruthy();
    const empMe = (await empMeRes.json()) as { profile: { id: number } };
    const charlieProfileId = empMe.profile.id;

    // Seed a temporary project and task assigned to Charlie
    const projRes = await page.request.post(`${API_URL}/projects/`, {
      headers: ceoHeaders,
      data: {
        name: projectName,
        description: 'Assigned to employee for E2E test',
        department: null,
        priority: 'medium',
        is_active: true,
        company: companyId,
      },
    });
    expect(projRes.ok()).toBeTruthy();
    const project = (await projRes.json()) as { id: number };

    try {
      const taskRes = await page.request.post(`${API_URL}/tasks/`, {
        headers: ceoHeaders,
        data: {
          company: companyId,
          project: project.id,
          name: taskName,
          description: '',
          priority: 'medium',
          status: 'todo',
          preferred_window: 'flexible',
          preferred_day: null,
          is_recurring: false,
          required_people: 1,
          duration_hours: 1,
          skills: [],
          department: null,
          employee: charlieProfileId,
        },
      });
      expect(taskRes.ok()).toBeTruthy();

      await loginViaApi(page, DEMO_USERS.employee);
      await page.goto('/projects');

      await expect(page.getByTestId('my-tasks')).toContainText(taskName);

      const projectCard = page.getByTestId('project').filter({ hasText: projectName });
      await expect(projectCard).toBeVisible();
      await projectCard.getByTestId('project-toggle').click();

      const taskRow = projectCard.getByTestId('project-task').filter({ hasText: taskName });
      await expect(taskRow.getByTestId('assigned-badge')).toHaveText('Assigned to you');
      await taskRow.getByTestId('my-status-select').selectOption('done');

      await expect(projectCard.getByTestId('project-progress')).toContainText('1 of 1 done');

      await page.reload();
      await expect(projectCard.getByTestId('project-progress')).toContainText('1 of 1 done');
      await expect(page.getByTestId('my-tasks')).toContainText(taskName);
    } finally {
      await page.request.delete(`${API_URL}/projects/${project.id}/`, { headers: ceoHeaders });
    }
  });
});
