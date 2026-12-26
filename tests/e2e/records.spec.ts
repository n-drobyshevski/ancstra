import { test, expect } from '@playwright/test';
import { createFamily, signUp, uniqueEmail } from './helpers';

test.describe('Records', () => {
  test('a pasted source becomes a record, and selected words become a fact', async ({ page }) => {
    await signUp(page, { name: 'E2E Reader', email: uniqueEmail('records') });
    await createFamily(page, 'E2E Records Family');
    await page.goto('/settings/labs');
    await page.getByRole('switch', { name: 'Research', exact: true }).click();
    // The research pages appear in the menu once the choice is saved.
    await expect(page.getByRole('link', { name: 'Records', exact: true })).toBeVisible();

    const res = await page.request.post('/api/research/items', {
      data: { title: 'Parish book 1870', text: 'On 12 March 1870 was born Ivan Exampleson.' },
    });
    expect(res.status()).toBe(201);
    const { id } = (await res.json()) as { id: string };

    await page.goto('/research/records');
    await page.getByRole('link', { name: 'Parish book 1870' }).click();
    await expect(page).toHaveURL(new RegExp(`/research/records/${id}$`));

    await page.getByRole('group', { name: 'Text' }).evaluate((box) => {
      const text = box.firstChild!;
      const range = document.createRange();
      range.setStart(text, 3);
      range.setEnd(text, 16);
      getSelection()!.removeAllRanges();
      getSelection()!.addRange(range);
    });
    await page.getByRole('button', { name: 'Add as a fact' }).click();
    const dialog = page.getByRole('dialog');
    await expect(dialog.getByLabel('Words of the source')).toHaveValue('12 March 1870');
    await dialog.getByLabel('What it says').click();
    await page.getByRole('option', { name: 'Birth date' }).click();
    await dialog.getByLabel('Someone not in the tree yet').click();
    await dialog.getByPlaceholder('Name as in the source').fill('Ivan Exampleson');
    await dialog.getByRole('button', { name: 'Save' }).click();

    await expect(page.getByRole('link', { name: 'Ivan Exampleson' })).toBeVisible();
    await page.goto(`/research/item/${id}`);
    await expect(page).toHaveURL(new RegExp(`/research/records/${id}$`));
  });
});
