import { DatabaseSync } from 'node:sqlite';
import path from 'node:path';
import { _electron as electron, test, expect } from '@playwright/test';
import { launchSeededApp, closeApp, waitForAppReady } from '../../../utils/seeded-launch.js';

function seedLibrary(dir) {
  const db = new DatabaseSync(path.join(dir, 'db', 'mxvoice.db'));
  try {
    db.exec("BEGIN; DELETE FROM mrvoice; INSERT INTO categories VALUES ('VRT', 'Virtual')");
    const insert = db.prepare("INSERT INTO mrvoice (title, artist, filename, category, info, time, modtime) VALUES (?, 'Artist', ?, 'VRT', ?, '03:00', 1)");
    for (let i = 0; i < 2000; i++) {
      const title = 'Track ' + String(i).padStart(4, '0') + (i % 5 ? '' : ' wrapped title'.repeat(12));
      insert.run(title, i + '.mp3', i === 1999 ? 'Only info' : '');
    }
    db.exec('COMMIT');
  } finally {
    db.close();
  }
}

test('large result sets preserve scroll range, selection and keyboard navigation', async () => {
  const { app, page } = await launchSeededApp(electron, 'virtual-search', { beforeLaunch: seedLibrary });
  try {
    await waitForAppReady(page, app);
    const table = page.locator('#search_results');
    const rows = table.locator('tbody tr.song');
    const selected = table.locator('#selected_row');
    const scroll = page.locator('#search-column .table-wrapper-scroll-y');
    await expect(table).toHaveAttribute('aria-rowcount', '2001');
    expect(await rows.count()).toBeLessThan(100);
    await expect(table.locator('th.hide-2')).toBeVisible();
    await rows.first().click();
    await scroll.evaluate(el => { el.scrollTop = el.scrollHeight; });
    await expect(table.locator('tr[data-index="1999"]')).toBeInViewport();
    await expect(selected).toHaveAttribute('data-index', '0');
    await page.keyboard.press('ArrowDown');
    await expect(selected).toHaveAttribute('data-index', '1');
    await expect(selected).toBeInViewport();
    for (let i = 0; i < 65; i++) await page.keyboard.press('ArrowDown');
    await expect(selected).toHaveAttribute('data-index', '66');
    await expect(selected).toBeInViewport();
    await page.keyboard.press('ArrowUp');
    await expect(selected).toHaveAttribute('data-index', '65');
    await page.evaluate(() => document.documentElement.style.setProperty('--song-font-size', '17px'));
    await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setContentSize(1050, 620));
    await scroll.evaluate(el => { el.scrollTop = el.scrollHeight; });
    const last = table.locator('tr[data-index="1999"]');
    await expect(last).toBeInViewport();
    await expect(last).toContainText('Only info');
    await last.click();
    await page.keyboard.press('ArrowUp');
    await expect(selected).toHaveAttribute('data-index', '1998');
    await page.keyboard.press('Delete');
    const confirm = page.locator('.modal').filter({ hasText: 'Are you sure you want to delete' });
    await confirm.locator('button').filter({ hasText: /Confirm|Delete|Yes|OK/ }).first().click();
    await expect(table).toHaveAttribute('aria-rowcount', '2000');
    await expect(table.locator('tr[data-index="1998"]')).toContainText('Track 1999');
    await scroll.evaluate(el => { el.scrollTop = 0; });
    await expect(rows.first()).toContainText('Track 0000');
    await scroll.evaluate(el => { el.scrollTop = el.scrollHeight; });
    await expect(table.locator('tr[data-index="1998"]')).toBeInViewport();
    await page.locator('#omni_search').focus();
    await page.keyboard.press('Tab');
    await expect(selected).toHaveAttribute('data-index', '0');
    await expect(selected).toBeInViewport();
    await page.locator('#reset_button').click();
    await expect(rows).toHaveCount(0);
    await expect(table).not.toHaveAttribute('aria-rowcount');
    await page.locator('#omni_search').fill('Track 0123');
    await page.locator('#omni_search').press('Enter');
    await expect(rows).toHaveCount(1);
    await expect(rows.first()).toContainText('Track 0123');
  } finally {
    await closeApp(app);
  }
});
