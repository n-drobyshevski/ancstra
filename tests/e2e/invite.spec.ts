import { test, expect } from '@playwright/test';
import { PASSWORD, createFamily, createInviteLink, joinPath, signUp, uniqueEmail } from './helpers';

test.describe('Invite links', () => {
  test('a new user joins a family straight from an invite link', async ({ page, browser, context }) => {
    // Owner: sign up, create a family, create an open invite link.
    await signUp(page, { name: 'E2E Inviter', email: uniqueEmail('inviter') });
    const familyId = await createFamily(page, 'E2E Invite Family');
    const link = await createInviteLink(page);

    // The copy button in Pending Invitations gives the same working /join link.
    await context.grantPermissions(['clipboard-read', 'clipboard-write']);
    await page.goto('/settings/members');
    await page.getByRole('button', { name: 'Copy invite link', exact: true }).first().click();
    const copied = await page.evaluate(() => navigator.clipboard.readText());
    expect(copied).toMatch(/\/join\?token=[0-9a-f]{64}$/);

    // Invitee, in a separate browser session: open the link and create an account.
    const invitee = await browser.newContext();
    const p2 = await invitee.newPage();
    await p2.goto(joinPath(link));
    await expect(p2.getByText('E2E Invite Family')).toBeVisible();
    await expect(p2.getByRole('button', { name: /continue with google/i })).toHaveCount(0);
    await p2.getByLabel('Name').fill('E2E Invitee');
    await p2.getByLabel('Email').fill(uniqueEmail('invitee'));
    await p2.getByLabel('Password', { exact: true }).fill(PASSWORD);
    await p2.getByRole('button', { name: 'Create account & Join', exact: true }).click();

    // Lands straight on the family's dashboard, no create-family step.
    await p2.waitForURL(/\/dashboard\?.*invite=accepted/, { timeout: 45_000 });
    expect(new URL(p2.url()).searchParams.get('family')).toBe(familyId);

    // The link is single-use.
    await p2.goto(joinPath(link));
    await expect(p2.getByText('Invalid Invitation')).toBeVisible();
    await invitee.close();
  });

  test('an email-locked invite pre-fills and locks the email', async ({ page, browser }) => {
    await signUp(page, { name: 'E2E Locker', email: uniqueEmail('locker') });
    await createFamily(page, 'E2E Locked Family');
    const lockedTo = uniqueEmail('locked');
    const link = await createInviteLink(page, { email: lockedTo });

    const invitee = await browser.newContext();
    const p2 = await invitee.newPage();
    await p2.goto(joinPath(link));
    const email = p2.getByLabel('Email');
    await expect(email).toHaveValue(lockedTo);
    await expect(email).toHaveAttribute('readonly', '');
    await expect(p2.getByText('This invitation is locked to this email.')).toBeVisible();
    await invitee.close();
  });

  test('an invalid token shows an error, not a crash', async ({ page }) => {
    await page.goto('/join?token=not-a-real-token');
    await expect(page.getByText('Invalid Invitation')).toBeVisible();
  });
});
