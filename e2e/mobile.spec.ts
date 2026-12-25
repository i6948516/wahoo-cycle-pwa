import { expect, test } from '@playwright/test';
import path from 'node:path';

test.use({ viewport: { width: 390, height: 844 } });

test('мобильная навигация и загрузка файла', async ({ page }) => {
  await page.goto('/');
  await expect(page.locator('.mobile-nav')).toBeVisible();
  await expect(page.locator('.sidebar')).toBeHidden();

  await page.locator('input[type="file"]').setInputFiles(
    path.resolve(process.cwd(), 'samples/synthetic-indoor-cycling.csv'),
  );
  await expect(page.locator('.source-loaded-badge')).toBeVisible();
  await expect(page.locator('.preview-card')).toContainText('20 мин');

  await page.locator('.mobile-nav-button', { hasText: 'Настройки' }).click();
  await expect(page.getByRole('heading', { level: 1 })).toContainText('Подключение и параметры');
  await expect(page.locator('.save-bar')).toHaveCSS('position', 'static'); // кнопка сохранения внизу длинной страницы
});
