import { expect, test, type Page } from '@playwright/test';
import path from 'node:path';

const sampleCsv = path.resolve(process.cwd(), 'samples/synthetic-indoor-cycling.csv');

const analysis = {
  metrics: {
    training_type: 'interval',
    intensity_score: 6,
    load_changes_count: 3,
    short_intervals_count: 1,
    confidence: 'medium',
  },
  summary:
    'Тренировка умеренной интенсивности с тремя вероятными повышениями нагрузки ручкой. В интервалах каденс сохранялся, а пульс с задержкой рос, что может указывать на увеличение сопротивления. Один короткий эпизод короче трёх минут нельзя надёжно оценить по пульсу. Мощность не измерялась, поэтому выводы основаны на пульсе, каденсе и скорости. Уверенность средняя: возможны усталость и другие причины роста пульса.',
  interval_notes:
    'Около 5–8 минут: каденс стабилен, пульс вырос примерно на 18–20 уд/мин.\nОколо 10–13 минут: похожий паттерн после паузы.\nОколо 15–18 минут: третий вероятный интервал.\nКороткий эпизод менее 3 минут — оценка ограничена.',
};

async function mockGemini(page: Page): Promise<{ getAnalyzeBody: () => any }> {
  let analyzeBody: any = null;
  await page.route('https://generativelanguage.googleapis.com/**', async (route) => {
    const request = route.request();
    const cors = {
      'access-control-allow-origin': '*',
      'access-control-allow-methods': 'POST, OPTIONS',
      'access-control-allow-headers': 'content-type,x-goog-api-key',
    };
    if (request.method() === 'OPTIONS') {
      await route.fulfill({ status: 204, headers: cors });
      return;
    }
    const body = request.postDataJSON();
    if (body?.generationConfig?.responseSchema?.properties?.metrics) analyzeBody = body;
    await route.fulfill({
      status: 200,
      headers: { ...cors, 'content-type': 'application/json' },
      body: JSON.stringify({
        candidates: [{ finishReason: 'STOP', content: { parts: [{ text: JSON.stringify(analysis) }] } }],
      }),
    });
  });
  return { getAnalyzeBody: () => analyzeBody };
}

test('ручная загрузка CSV, проверка соединения и AI-предпросмотр', async ({ page }) => {
  const gemini = await mockGemini(page);
  await page.goto('/');
  await expect(page.getByRole('heading', { level: 1 })).toContainText('Пульс, каденс');

  await page.locator('input[type="file"]').setInputFiles(sampleCsv);
  await expect(page.locator('.source-loaded-badge')).toBeVisible();
  await expect(page.locator('.preview-card')).toContainText('19 мин 30 с');
  await expect(page.locator('.preview-card')).toContainText('1 × 30 с');
  await expect(page.locator('.preview-card')).toContainText('7,81');

  await page.locator('.side-nav .nav-button', { hasText: 'Настройки' }).click();
  await page.locator('input[type="password"]').fill('test-gemini-key');
  await page.getByRole('button', { name: 'Проверить соединение' }).click();
  await expect(page.locator('.test-result')).toContainText('Соединение установлено');

  await page.getByRole('button', { name: 'Сохранить настройки' }).click();
  await expect(page.locator('.saved-note')).toContainText('Настройки сохранены');

  await page.locator('.side-nav .nav-button', { hasText: 'Анализ' }).click();
  const analyzeButton = page.getByRole('button', { name: 'Анализировать', exact: true });
  await expect(analyzeButton).toBeEnabled();
  await analyzeButton.click();

  await expect(page.locator('.ai-result')).toBeVisible();
  await expect(page.locator('.ai-summary')).toContainText('Тренировка умеренной интенсивности');
  await expect(page.locator('.ai-badges')).toContainText('Интенсивность 6/10');

  const body = gemini.getAnalyzeBody();
  expect(body.generationConfig.responseMimeType).toBe('application/json');
  expect(Object.keys(body.generationConfig.responseSchema.properties)).toEqual([
    'metrics',
    'summary',
    'interval_notes',
  ]);
  const userPrompt = body.contents[0].parts[0].text as string;
  expect(userPrompt).toContain('Мощность: не измерялась');
  expect(userPrompt).toContain('t_sec|hr|cad|spd_kmh|act_pct');
  expect(userPrompt).toContain('СВОДКА ПО 30-СЕКУНДНЫМ ОКНАМ');
  expect(userPrompt).toContain('Дистанция: 7.81 км');

  await expect(page.locator('.write-panel')).toContainText('Подключите Google');

  await page.locator('.side-nav .nav-button', { hasText: 'Лента' }).click();
  await expect(page.locator('.empty-card')).toContainText('Таблица-получатель не выбрана');
});

test('настройки сохраняются после перезагрузки, а лента не требует Google без таблицы', async ({ page }) => {
  await page.goto('/');
  await page.locator('.side-nav .nav-button', { hasText: 'Настройки' }).click();
  await page.locator('input[type="password"]').fill('persisted-test-key');
  await page.getByRole('button', { name: 'Сохранить настройки' }).click();
  await expect(page.locator('.saved-note')).toBeVisible();

  await page.reload();
  await page.locator('.side-nav .nav-button', { hasText: 'Настройки' }).click();
  await expect(page.locator('input[type="password"]')).toHaveValue('persisted-test-key');

  await page.locator('.side-nav .nav-button', { hasText: 'Лента' }).click();
  await expect(page.locator('.empty-card')).toContainText('Таблица-получатель не выбрана');
});
