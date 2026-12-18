import { test, expect } from '@playwright/test';

test.describe('Authentication', () => {
  test('login page loads with the form and no OAuth buttons', async ({ page }) => {
    await page.goto('/login');
    await expect(page.getByLabel('Email')).toBeVisible();
    await expect(page.getByLabel('Password', { exact: true })).toBeVisible();
    await expect(page.getByRole('button', { name: /sign in/i })).toBeVisible();
    await expect(page.getByRole('button', { name: /continue with google/i })).toHaveCount(0);
  });

  test('unauthenticated user redirects to login', async ({ page }) => {
    await page.goto('/dashboard');
    await page.waitForURL(/\/login/);
    expect(page.url()).toContain('/login');
  });
});

test.describe('Security', () => {
  test('unauthenticated API request returns 401', async ({ request }) => {
    const response = await request.get('/api/persons');
    expect(response.status()).toBe(401);
  });

  test('unauthenticated API POST returns 401', async ({ request }) => {
    const response = await request.post('/api/persons', {
      data: { givenName: 'Test', surname: 'User' },
    });
    expect(response.status()).toBe(401);
  });
});
