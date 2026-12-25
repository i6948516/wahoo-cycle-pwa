# Cycle Wahoo FIT

PWA для анализа кардио-тренировок на сайкле по CSV-экспорту Wahoo FIT → CSV.

Приложение **не зависит от n8n**: Google Drive и Google Sheets используются напрямую через OAuth, а LLM вызывается через адаптер Gemini или OpenAI-compatible (DeepSeek). Бэкенда нет: PWA — статическая сборка, подготовленная для публикации на GitHub Pages; работает напрямую с Google и LLM из браузера.

## Статус

MVP-код реализован и проверен локально:

- React 19 + TypeScript + Vite 8, устанавливаемая PWA (`vite-plugin-pwa`, manifest, service worker, иконки).
- Ручная загрузка CSV, последний CSV из выбранной папки Google Drive.
- Расчёт 24 метрик, 30-секундные окна, готовый промпт для LLM.
- Gemini (`responseMimeType` + `responseSchema`) и OpenAI-compatible адаптер.
- Три режима записи в Google Sheets: `separate_sheet` (по умолчанию), `append`, `update`.
- Лента последних тренировок и детальный просмотр с AI-резюме.
- 44 unit-теста и 3 Playwright-сценария (локально, с моками Gemini), production build и проверка service worker.
- GitHub Actions workflow для сборки и публикации на GitHub Pages.

**Что ещё не проверено live:** реальный Google OAuth, Google Picker, чтение папки Drive, запись в реальную таблицу и живой Gemini/DeepSeek. Для этого нужны твои Google Cloud настройки, тестовый CSV/таблица и твой вход в браузере. Пошаговый чек-лист — в [docs/06-google-cloud-setup.md](docs/06-google-cloud-setup.md).

**Публикация на GitHub Pages ещё не выполнена:** в проекте подготовлены workflow, base-путь и инструкция; нужны создание репозитория, три repository secret и включение Pages.

## Быстрый старт

Требуется Node.js (проверено на 24) и npm.

```bash
cd wahoo-cycle-pwa
npm install

# OAuth Client ID, Picker API key и номер проекта Google Cloud
cp .env.example .env.local
# заполни .env.local

npm run dev
```

Открой ровно **http://127.0.0.1:5173** — этот origin должен быть разрешён в OAuth Client ID и в ограничениях Picker API key (вместе с `https://docs.google.com/*`). Для `npm run preview` (порт 4173) origin тоже нужно добавить отдельно.

**Для работы готовой PWA сервер не нужен.** `dev`/`preview` используются только для локальной разработки и проверки; production-сборка публикуется как статика на GitHub Pages. API-ключ LLM и выбор папки/таблицы/листа выполняются уже в интерфейсе PWA. Ключи Gemini/DeepSeek не нужно класть в `.env.local` и тем более присылать в чат.

Без `.env.local` приложение запускается, но Google-функции отключены: доступны ручная загрузка CSV, расчёт метрик и LLM-анализ.

## Возможности

### Анализ

1. «Загрузить из Drive» — последний `.csv` по `createdTime desc` в выбранной папке.
2. «Выбрать CSV» — файл с устройства; работает без Google.
3. Предпросмотр метрик до обращения к LLM: длительности, пульс, каденс, скорость, паузы, зоны.
4. «Анализировать» — в LLM уходят только итоговые метрики и агрегаты 30-секундных окон.
5. Предпросмотр `summary` и `interval_notes`, затем явная запись в Google Sheets.

Особенности расчёта:

- `power` игнорируется; пустое поле — штатная ситуация и не равно нулю.
- Ручка магнитной нагрузки, лаг пульса 30–60 с и короткие интервалы (< 3 мин) учтены в промпте.
- Минуты в Google Sheets пишутся долями суток: `минуты / 1440`.
- В двух реальных файлах, на которых проверялся парсер, `timestamp` в UTC с суффиксом `Z`, а `speed`/`distance` — в км/ч и км. PWA показывает `date`/`start_time` в выбранном часовом поясе; для `update` в лист n8n этот часовой пояс должен совпадать с форматом таблицы.
- Единицы `speed`/`distance`, часовой пояс, границы HR-зон и минимальная пауза настраиваются. По умолчанию стоят `км/ч` и `км` — как в реальном экспорте sport-calculator.com; для FIT-экспорта с `м/с` и метрами переключите в настройках.
- При подозрительных скорости/дистанции показываются предупреждения о возможной ошибке единиц.

### Настройки

- Папка Drive: Google Picker, поиск папки по имени `Wahoo_Archive` или ручной ID.
- Таблица: Google Picker или ручной ID/ссылка; список листов подтягивается через Sheets API.
- Режим записи:
  - `separate_sheet` — лист «Тренировки_AI» создаётся при необходимости, заголовок пишется только в новый/пустой лист;
  - `append` — добавить строку в существующий лист (нужен столбец `summary`);
  - `update` — найти строку по `date + start_time` и обновить `summary`; пересчёт метрик — только по явному чекбоксу.
- LLM: провайдер, Base URL, модель, API-ключ, проверка соединения с задержкой.
- Предупреждение: **ключ хранится на этом устройстве; не используйте на общих устройствах**.

Структура существующего листа без явного действия не меняется. Состояние OAuth-токена живёт только в памяти вкладки; после перезагрузки страницы может потребоваться повторное подключение Google.

### Лента

Последние 20 тренировок из целевого листа, с summary и детальными метриками. Локальной БД нет; данные читаются из Google Sheets при открытии ленты.

## Google Cloud

Нужны:

- Google Drive API, Google Sheets API, Google Picker API;
- OAuth Client ID (Web application) с JavaScript origins `http://localhost:5173` и `http://127.0.0.1:5173`;
- OAuth consent screen (Testing + test user) со scopes:
  - `https://www.googleapis.com/auth/drive.readonly`
  - `https://www.googleapis.com/auth/spreadsheets`;
- Picker API key с ограничением HTTP referrer:
  - `http://localhost:5173/*`, `http://127.0.0.1:5173/*`;
  - `https://docs.google.com/*` — обязательно, Picker работает в iframe на docs.google.com;
- project number для `setAppId` Picker.

Подробная инструкция: [docs/06-google-cloud-setup.md](docs/06-google-cloud-setup.md). Заготовка переменных: [.env.example](.env.example).

Почему `drive.readonly`, а не `drive.file`: PWA должна находить CSV в выбранной папке, а файлы там созданы не ею; `drive.file` не гарантирует листинг содержимого папки. Если нужен только `drive.file`, автоматический поиск последнего CSV убирается, остаётся ручная загрузка/выбор файла.

## Публикация на GitHub Pages

1. Создай репозиторий на GitHub и запушь проект.
2. Добавь repository secrets `VITE_GOOGLE_CLIENT_ID`, `VITE_GOOGLE_API_KEY`, `VITE_GOOGLE_PROJECT_NUMBER`.
3. В **Settings → Pages** выбери **Source: GitHub Actions**.
4. Workflow [.github/workflows/deploy.yml](.github/workflows/deploy.yml) соберёт и опубликует PWA.
5. Добавь origin `https://<login>.github.io` в OAuth Client ID и `https://<login>.github.io/*` в ограничения Picker API key.

Подробная пошаговая инструкция: [docs/08-github-pages.md](docs/08-github-pages.md).

## Команды

```bash
npm run dev          # dev-сервер на 127.0.0.1:5173
npm run build        # tsc --noEmit + production build + service worker
npm run preview      # preview на 127.0.0.1:4173
npm test             # unit-тесты (Vitest)
npm run test:e2e     # Playwright; нужен npx playwright install chromium
npm run icons        # перегенерировать PNG-иконки PWA
npm run typecheck
```

Тесты:

- unit: парсинг CSV, метрики, 30-секундные окна, схема LLM, запросы Gemini/OpenAI, Google Sheets (мок), лента, настройки;
- e2e: ручная загрузка CSV → предпросмотр → проверка соединения (мок Gemini) → AI-резюме; сохранение настроек; мобильная навигация.

## Синтетический пример

[samples/synthetic-indoor-cycling.csv](samples/synthetic-indoor-cycling.csv) — 20 минут, 1200 строк, пустая мощность, пауза 30 секунд и три вероятных интервала. Используется в e2e-тестах и подходит для проверки приложения без реальных данных.

## Структура

```text
src/
  App.tsx
  pages/AnalyzePage.tsx
  pages/SettingsPage.tsx
  pages/FeedPage.tsx
  .github/workflows/deploy.yml
  components/Icons.tsx
  components/AuthButton.tsx
  hooks/useAuth.ts
  lib/csv.ts, metrics.ts, summary.ts
  lib/settings.ts, display.ts, errors.ts
  lib/google/{auth,scripts,picker,drive,config}.ts
  lib/googleFetch.ts
  lib/sheets.ts, feed.ts
  lib/llm/{contract,schema,gemini,openai,factory,prompts}.ts
  lib/*.test.ts
e2e/
scripts/generate-icons.mjs
scripts/generate-sample-csv.mjs
public/icons/
samples/
docs/
```

## Документация проекта

- [README](README.md) — этот файл.
- [Архитектура и стек](docs/01-architecture-and-stack.md)
- [Данные, метрики и запись в Sheets](docs/02-data-and-metrics.md)
- [LLM-контракт, промпт и схема ответа](docs/03-llm-prompt-and-contract.md)
- [Код: OAuth, Picker, Drive](docs/04a-code-google.md)
- [Код: CSV и метрики](docs/04b-code-csv-metrics.md)
- [Код: LLM](docs/04c-code-llm.md)
- [Код: Google Sheets](docs/04d-code-sheets.md)
- [План MVP → улучшения и риски](docs/05-roadmap-and-risks.md)
- [Что нужно для live-проверки](docs/06-google-cloud-setup.md)
- [Таблица Google Sheets: заголовки, расположение и форматы](docs/07-sheet-setup.md)
- [Публикация на GitHub Pages](docs/08-github-pages.md)

## Безопасность и ограничения

- API-ключ LLM хранится в `localStorage`; ограничение HTTP referrer снижает риск, но не делает ключ секретным. Для публичного использования рекомендуется прокси.
- OAuth-токен не сохраняется в `localStorage` и не пишется в логи; GIS token model не даёт refresh token.
- Service worker кэширует только оболочку PWA, API-запросы и OAuth не кэшируются. Офлайн-анализ не поддерживается.
- Существующий лист без столбца `summary` не изменяется; запись в `append/update` блокируется.
- `update` не выбирает «первую попавшуюся» строку: при 0 или нескольких совпадениях запись отменяется.
- LLM-резюме — не медицинская рекомендация. Пульс — чувствительные данные; они отправляются выбранному провайдеру LLM.
