import { expect, type Page } from '@playwright/test';

export const PASSWORD = 'e2e-Password-123';

export function uniqueEmail(tag: string) {
  return `e2e-${tag}-${Date.now()}-${Math.random().toString(36).slice(2, 7)}@example.test`;
}

/** Sign up through /signup. Lands on /create-family. */
export async function signUp(page: Page, { name, email }: { name: string; email: string }) {
  await page.goto('/signup');
  await page.getByLabel('Name').fill(name);
  await page.getByLabel('Email').fill(email);
  await page.getByLabel('Password', { exact: true }).fill(PASSWORD);
  await page.getByRole('button', { name: 'Create Account', exact: true }).click();
  await page.waitForURL(/\/create-family/);
}

/** Drive the create-family wizard with a blank tree. Returns the new family id. */
export async function createFamily(page: Page, familyName: string) {
  await page.getByLabel('Family name').fill(familyName);
  await page.getByRole('button', { name: 'Next', exact: true }).click();
  await page.getByText('Start blank').click();
  await page.getByRole('button', { name: 'Create family', exact: true }).click();
  await page.waitForURL(/\/dashboard/, { timeout: 45_000 });
  const familyId = new URL(page.url()).searchParams.get('family');
  return familyId;
}

/** Create an invite from Settings → Members and return its link. */
export async function createInviteLink(page: Page, opts: { email?: string } = {}) {
  await page.goto('/settings/members');
  await page.getByRole('button', { name: 'Invite Member', exact: true }).click();
  if (opts.email) await page.getByLabel('Email (optional)').fill(opts.email);
  await page.getByRole('button', { name: 'Create Invite', exact: true }).click();
  const linkInput = page.getByRole('dialog').locator('input[readonly]');
  await expect(linkInput).toHaveValue(/\/join\?token=[0-9a-f]{64}$/);
  const link = await linkInput.inputValue();
  await page.keyboard.press('Escape');
  return link;
}

/** The path part of an invite link, so it opens on the test server. */
export function joinPath(link: string) {
  const url = new URL(link);
  return `${url.pathname}${url.search}`;
}
