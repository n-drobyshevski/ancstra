import { expect, test, type Page } from '@playwright/test';
import { createFamily, signUp, uniqueEmail } from './helpers';

/** Group names the API returns for the family that is open in this browser. */
async function groupNames(page: Page): Promise<string[]> {
  const res = await page.request.get('/api/trpc/treeGroups.list');
  expect(res.status()).toBe(200);
  const body = (await res.json()) as { result: { data: { json: Array<{ name: string }> } } };
  return body.result.data.json.map((g) => g.name);
}

test('a user with two trees reads and writes groups in the open one', async ({ page }) => {
  test.setTimeout(180_000);
  await signUp(page, { name: 'Two Trees', email: uniqueEmail('two-trees') });
  const first = await createFamily(page, 'First tree');
  await page.goto('/create-family');
  const second = await createFamily(page, 'Second tree');
  expect(second).not.toBe(first);

  await page.goto(`/dashboard?family=${second}`);
  const created = await page.request.post('/api/trpc/treeGroups.create', {
    data: { json: { name: 'Northvale branch', kind: 'manual', color: 'sky' } },
  });
  expect(created.status()).toBe(200);
  expect(await groupNames(page)).toEqual(['Northvale branch']);

  await page.goto(`/dashboard?family=${first}`);
  expect(await groupNames(page)).toEqual([]);
});
