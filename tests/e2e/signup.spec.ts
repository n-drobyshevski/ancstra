import { test, expect } from '@playwright/test';
import { PASSWORD, createFamily, signUp, uniqueEmail } from './helpers';

test.describe('Sign up', () => {
  test('shows no OAuth buttons', async ({ page }) => {
    await page.goto('/signup');
    await expect(page.getByRole('button', { name: 'Create Account', exact: true })).toBeVisible();
    await expect(page.getByRole('button', { name: /continue with google/i })).toHaveCount(0);
    await expect(page.getByRole('button', { name: /continue with apple/i })).toHaveCount(0);
    await expect(page.getByText(/or continue with/i)).toHaveCount(0);
  });

  test('a new user signs up and creates a family', async ({ page }) => {
    await signUp(page, { name: 'E2E Owner', email: uniqueEmail('owner') });
    const familyId = await createFamily(page, 'E2E Signup Family');
    expect(familyId).toBeTruthy();
  });

  test('the same email cannot sign up twice', async ({ page, browser }) => {
    const email = uniqueEmail('dupe');
    await signUp(page, { name: 'First', email });

    const fresh = await browser.newContext();
    const page2 = await fresh.newPage();
    await page2.goto('/signup');
    await page2.getByLabel('Name').fill('Second');
    await page2.getByLabel('Email').fill(email);
    await page2.getByLabel('Password', { exact: true }).fill(PASSWORD);
    await page2.getByRole('button', { name: 'Create Account', exact: true }).click();
    await expect(page2).toHaveURL(/\/signup/);
    await expect(page2.getByText(/already/i)).toBeVisible();
    await fresh.close();
  });
});
