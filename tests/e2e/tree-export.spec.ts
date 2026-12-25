import fs from 'node:fs';
import { test, expect } from '@playwright/test';
import { createFamily, signUp, uniqueEmail } from './helpers';

/** A couple with `n` children: one row far wider than the screen. */
function wideFamily(n: number) {
  const kids = Array.from({ length: n }, (_, i) => i + 1);
  return [
    '0 HEAD', '1 GEDC', '2 VERS 5.5.1', '2 FORM LINEAGE-LINKED', '1 CHAR UTF-8',
    '0 @P1@ INDI', '1 NAME Father /Export/', '1 SEX M', '1 BIRT', '2 DATE 1800', '1 FAMS @F1@',
    '0 @P2@ INDI', '1 NAME Mother /Export/', '1 SEX F', '1 BIRT', '2 DATE 1802', '1 FAMS @F1@',
    ...kids.flatMap((i) => [`0 @C${i}@ INDI`, `1 NAME Child${i} /Export/`, '1 SEX U', '1 BIRT', `2 DATE ${1825 + (i % 20)}`, '1 FAMC @F1@']),
    '0 @F1@ FAM', '1 HUSB @P1@', '1 WIFE @P2@', ...kids.map((i) => `1 CHIL @C${i}@`),
    '0 TRLR', '',
  ].join('\n');
}

test('exports the whole tree, not only the cards on screen', async ({ page }) => {
  test.setTimeout(120_000);
  const children = 40;
  await signUp(page, { name: 'E2E Exporter', email: uniqueEmail('export') });
  await createFamily(page, 'E2E Export Family');
  const imported = await page.request.post('/api/trpc/gedcom.commitImport', {
    data: { json: { gedcomBase64: Buffer.from(wideFamily(children)).toString('base64') } },
  });
  expect(imported.status()).toBe(200);

  // The first visit after an import can still get the cached, empty tree.
  await expect(async () => {
    await page.goto('/tree');
    await page.locator('.react-flow__node').first().waitFor({ timeout: 10_000 });
  }).toPass({ timeout: 60_000 });
  // Zoom in until most of the tree is off screen, and so not in the DOM.
  const zoomIn = page.locator('.react-flow__controls-zoomin');
  await expect(async () => {
    await zoomIn.click();
    expect(await page.locator('.react-flow__node').count()).toBeLessThan(children / 2);
  }).toPass({ timeout: 20_000 });

  await page.getByRole('menuitem', { name: 'Export', exact: true }).click();
  const [download] = await Promise.all([
    page.waitForEvent('download', { timeout: 45_000 }),
    page.getByRole('menuitem', { name: 'Export as SVG' }).click(),
  ]);
  const svg = fs.readFileSync(await download.path(), 'utf8');
  const names = new Set(svg.match(/>(Father|Mother|Child\d+)</g));
  expect(names.size).toBe(children + 2);
  // 270 KB per card before the copied styles were limited.
  expect(svg.length / names.size).toBeLessThan(60_000);

  // Back to drawing only what is on screen.
  await expect.poll(() => page.locator('.react-flow__node').count()).toBeLessThan(children / 2);
});
