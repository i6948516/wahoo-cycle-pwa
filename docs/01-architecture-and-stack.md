# 1. Архитектура и стек

## 1.1. Архитектурная схема

```
┌──────────────────────────── Браузер / устанавливаемая PWA ────────────────────────────┐
│                                                                                        │
│  UI (React)                                                                            │
│  ┌──────────────┐  ┌────────────────────┐  ┌──────────────────────┐                   │
│  │ Настройки    │  │ Анализ тренировки  │  │ Лента / детальный    │                   │
│  │ (Google, LLM,│  │ файл → метрики →   │  │ просмотр             │                   │
│  │ зоны, режим) │  │ LLM → предпросмотр │  │                      │                   │
│  └──────┬───────┘  └─────────┬──────────┘  └──────────┬───────────┘                   │
│         │                    │                        │                              │
│         ▼                    ▼                        ▼                              │
│  ┌──────────────────────── AnalysisOrchestrator ─────────────────────────────────┐    │
│  │ 1) ensureSettings  2) ensureGoogleToken  3) получить CSV                      │    │
│  │ 4) parse+metrics   5) buildSummary       6) LLM.analyze                       │    │
│  │ 7) validate        8) предпросмотр       9) записать по режиму → обновить ленту│   │
│  └───────┬──────────────────────┬───────────────────────────────┬───────────────┘    │
│          │                      │                               │                    │
│          ▼                      ▼                               ▼                    │
│  ┌───────────────┐      ┌────────────────┐              ┌──────────────────────┐      │
│  │ AuthManager   │      │ LLMService     │              │ SheetsService        │      │
│  │ GIS token     │      │ factory        │              │ чтение заголовка,    │      │
│  │ (память)      │      │ ┌────────────┐ │              │ append/update,       │      │
│  └───────┬───────┘      │ │Gemini      │ │              │ separate_sheet, лента│      │
│          │              │ │OpenAI-comp.│ │              └──────────┬───────────┘      │
│          │              │ └────────────┘ │                         │                  │
│  ┌───────▼───────┐      └───────┬────────┘              ┌──────────▼───────────┐      │
│  │ DriveService  │              │                       │ Ingest/CSV           │      │
│  │ files.list    │              │                       │ PapaParse → Sample[] │      │
│  │ files.get     │              │                       │ Metrics → 30s windows│      │
│  └───────┬───────┘              │                       └──────────────────────┘      │
│          │                      │                                                     │
│  localStorage: настройки, ID папки/таблицы, режим, зоны, API-ключ LLM. НЕ OAuth-токен. │
└──────────┼──────────────────────┼───────────────────────────┼─────────────────────────┘
           │                      │                           │
           ▼                      ▼                           ▼
   Google Drive API       Gemini API / DeepSeek API    Google Sheets API
   (OAuth access token)   (LLM API key)                (OAuth access token)

   n8n «Тренировки Wahoo» — отдельный контур. PWA не вызывает его и не читает его папки.
```

### Компоненты и ответственность

| Компонент | Ответственность |
|---|---|
| `AuthManager` | GIS token client, получение и хранение access token в памяти, попытка неинтерактивного обновления, явная повторная авторизация |
| `googleFetch` | Добавляет `Authorization: Bearer ...`; на 401 сбрасывает токен, пытается обновить и повторяет запрос один раз |
| `DriveService` | Поиск последнего CSV в папке (`files.list`), скачивание (`files.get?alt=media`), поиск папки `Wahoo_Archive` по имени для значения по умолчанию |
| `PickerService` | Google Picker для выбора папки и таблицы; при необходимости — собственный UI через Drive API |
| `CsvService` | `FileReader`/Drive → PapaParse → `Sample[]`; проверка колонок, единиц, timestamp |
| `MetricsEngine` | Длительности, паузы, HR-зоны, каденс, скорость, стабильность, дрейф пульса |
| `SummaryBuilder` | Агрегаты по 30-секундным окнам и компактный текст для LLM |
| `LLMService` | `LLMClient`, выбор адаптера по настройкам, промпты, парсинг и Zod-валидация |
| `SheetsService` | Метаданные таблицы, выбор/создание листа, проверка заголовков, запись, поиск строки по ключу, лента |
| `AnalysisOrchestrator` | Связывает шаги, управляет состояниями загрузки/ошибок, не даёт параллельно запускать одну и ту же операцию |
| `SettingsStore` | Валидация и сохранение настроек в `localStorage`; значения по умолчанию |
| Service worker | Кэширует только оболочку PWA; API-запросы и OAuth не кэшируются |

## 1.2. Поток данных от кнопки до записи

1. Пользователь нажимает **«Анализировать»**.
2. `AnalysisOrchestrator` проверяет наличие обязательных настроек (папка или ручной файл, таблица, лист, LLM).
3. `AuthManager` проверяет срок токена. Если токен истёк — пытается получить новый; при неудаче показывает «Сессия Google истекла. Подключите аккаунт снова».
4. Источник CSV:
   - **Drive:** `files.list` в выбранной папке, `orderBy=createdTime desc`, только `.csv`, берётся первый; показываются имя и время файла. Затем `files.get?alt=media`.
   - **Ручная загрузка:** `<input type="file" accept=".csv,text/csv">`, чтение через `file.text()`. Drive не нужен.
5. `CsvService` парсит CSV, нормализует timestamp, применяет единицы измерения, проверяет колонки. Показывается предупреждение, если `power` пуст (это штатная ситуация, а не ошибка), а также если есть пропуски HR, нерегулярные интервалы, подозрительные единицы.
6. `MetricsEngine` считает итоговые метрики; `SummaryBuilder` формирует 30-секундные окна. Сырые секундные данные дальше не идут.
7. `LLMService.analyze(systemPrompt, userPrompt)` вызывает выбранный адаптер:
   - Gemini: `responseMimeType: "application/json"` + `responseSchema`;
   - OpenAI-compatible: `response_format: { type: "json_object" }` + требование JSON в промпте.
8. Ответ парсится и проверяется Zod-схемой. Пользователь видит **предпросмотр**: вычисленные метрики, `summary`, `interval_notes`, предупреждения о качестве данных.
9. Пользователь нажимает **«Записать»**. `SheetsService` читает заголовок и, при необходимости, существующие строки; проверяет режим; выполняет:
   - `separate_sheet`: при первом запуске создаёт лист (если его нет) и заголовок, затем `values.append`;
   - `append`: добавляет строку в выбранный лист;
   - `update`: находит строку по `date + start_time` и обновляет `summary` (и метрики, только если включён явный чекбокс).
10. После успешной записи обновляется лента из целевого листа.

Запись выполняется **после подтверждения предпросмотра**, а не автоматически после LLM-вызова. Это снижает риск записать в чужой лист или с неверными единицами. Автозапись можно добавить позже как настройку.

## 1.3. OAuth, токены и scopes

### Почему `drive.readonly`, а не `drive.file`

Требование — брать последний CSV из выбранной пользователем папки. Файлы в этой папке, как правило, созданы не PWA (n8n, ручная загрузка, другой сервис). Scope `drive.file` даёт доступ к файлам, созданным/открытым приложением, и не гарантирует листинг всех дочерних CSV в выбранной папке. Поэтому для MVP:

```text
https://www.googleapis.com/auth/drive.readonly
https://www.googleapis.com/auth/spreadsheets
```

- `drive.readonly` — чтение метаданных и содержимого файлов Drive; нужен для `files.list` и скачивания.
- `spreadsheets` — чтение и запись таблиц Google Sheets.
- Если строго нужен `drive.file`, остаётся режим ручного `<input type="file">` и/или выбор конкретного файла через Picker, но автоматический «последний CSV в папке» при этом становится ненадёжным. Это осознанный trade-off.

`drive.readonly` — restricted scope, `spreadsheets` — sensitive. Для личного использования достаточно приложения в статусе Testing с добавлением себя в test users. Для публичного запуска потребуется верификация OAuth-приложения; это не задача MVP.

### Token model

```text
Пользователь нажал «Подключить Google»
        │
        ▼
google.accounts.oauth2.initTokenClient({ client_id, scope, callback })
        │
        ▼
requestAccessToken({ prompt })  ──GIS popup / consent──►  access_token + expires_in
        │
        ▼
AuthManager хранит { accessToken, expiresAt } ТОЛЬКО в памяти
        │
        ├─ до истечения: Bearer-токен в Drive/Sheets
        └─ истёк / 401: сброс, попытка requestAccessToken({ prompt: "" }),
                         при неудаче — явная повторная авторизация
```

Важно:

- GIS token model не выдаёт refresh token. Access token живёт около часа.
- После перезагрузки страницы токен исчезает. Полностью «молчаливое» восстановление не гарантируется: браузер может потребовать жест пользователя. Поэтому в интерфейсе всегда есть кнопка повторного подключения.
- `localStorage` не содержит access token; только настройки и API-ключ LLM.
- При 401 `googleFetch` один раз пробует обновить токен и повторяет запрос; ошибка `interaction_required` превращается в понятное сообщение о необходимости повторного входа.

## 1.4. Google Picker и выбор папки/таблицы

- **Папка** и **таблица** выбираются через Google Picker: `ViewId.FOLDERS` и `ViewId.SPREADSHEETS`. Для Picker нужны:
  - OAuth client ID (Web application) — тот же, что для GIS;
  - API key, ограниченный HTTP referrer (origin PWA и `https://docs.google.com/*`, т.к. Picker работает в iframe на docs.google.com) и Google Picker API;
  - `setAppId(<номер проекта Google Cloud>)`;
  - включённые Drive API, Sheets API, Picker API.
- **Лист** Picker выбрать не может: после выбора таблицы PWA запрашивает `spreadsheets.get` и показывает список листов. Пользователь выбирает лист для `append/update`; для `separate_sheet` задаёт имя отдельного листа (по умолчанию «Тренировки_AI») или выбирает существующий.
- **Значение по умолчанию `Wahoo_Archive`** не является захардкоженным ID: PWA ищет папки с именем `Wahoo_Archive` через Drive API. Если найдена ровно одна — предлагает её; если несколько — показывает варианты/открывает Picker. Выбранный ID сохраняется.
- **Собственный UI вместо Picker** возможен, потому что уже есть `drive.readonly`: поиск папок по имени, список таблиц через `files.list` с `mimeType='application/vnd.google-apps.spreadsheet'`, выбор листа через Sheets API. Это убирает зависимость от API key Picker, но требует больше UI-кода. Для MVP рекомендуется Picker; собственный UI — запасной вариант.

Перед вызовом Picker пользователь должен быть уже авторизован. Это позволяет не смешивать два всплывающих окна (OAuth и Picker) в одном клике.

## 1.5. Настройки

Настройки хранятся в `localStorage` одним JSON-объектом с версией:

```json
{
  "version": 1,
  "google": {
    "folderId": "…",
    "folderName": "Wahoo_Archive",
    "spreadsheetId": "…",
    "spreadsheetName": "Тренировки",
    "sheetName": "Тренировки",
    "separateSheetName": "Тренировки_AI",
    "mode": "separate_sheet",
    "updateMetrics": false
  },
  "data": {
    "speedUnit": "m/s",
    "distanceUnit": "m",
    "timeZone": "Europe/Moscow",
    "naiveTimestamp": "utc",
    "hrZones": { "z1Min": 100, "z1Max": 120, "z2Max": 140, "z3Max": 160 },
    "pauseMinSec": 10
  },
  "llm": {
    "provider": "gemini",
    "baseUrl": "https://generativelanguage.googleapis.com/v1beta",
    "model": "gemini-3.5-flash-lite",
    "apiKey": "…"
  }
}
```

Требования к экрану настроек:

- выбор папки, таблицы, листа; режим записи (`separate_sheet` по умолчанию);
- LLM: provider, base URL, model, API key (`type="password"`, `autocomplete="off"`);
- кнопка «Проверить соединение» с минимальным запросом, статусом и задержкой в мс;
- текст предупреждения: **«Ключ хранится на этом устройстве. Не используйте на общих устройствах»**;
- кнопка «Забыть ключ / очистить настройки»;
- понятные ошибки валидации;
- настройки единиц CSV, зон и времени — в отдельном раскрывающемся блоке «Расчёт и единицы», чтобы не перегружать основной экран.

При смене провайдера подставляются разумные значения по умолчанию:

| Provider | Base URL | Model |
|---|---|---|
| `gemini` | `https://generativelanguage.googleapis.com/v1beta` | `gemini-3.5-flash-lite` |
| `openai` | `https://api.deepseek.com` | `deepseek-chat` |

## 1.6. Рекомендуемый стек

| Область | Выбор | Почему |
|---|---|---|
| UI | React + TypeScript | распространённый стек, хорошая типизация, много примеров для GIS/Picker |
| Сборка | Vite | быстрый dev-server, простой static build |
| PWA | `vite-plugin-pwa` | manifest, иконки, service worker, precache app shell |
| Состояние | React Context или Zustand | Zustand удобнее для настроек и статусов асинхронных операций |
| CSV | PapaParse | устойчивый парсинг, автоопределение разделителя |
| Валидация | Zod | проверка ответа LLM и настроек |
| Google | GIS + Picker через `<script>`; Drive/Sheets через `fetch` | не тянет тяжёлые SDK; хорошо контролируются заголовки и ошибки |
| LLM | собственный REST-клиент, без обязательного SDK | проще менять `base_url`/провайдера; `@google/genai` можно добавить позже |
| Стили | CSS Modules / Tailwind | вкусовой выбор; на архитектуру не влияет |
| Графики | SVG/Recharts — опционально | в MVP достаточно таблицы и карточек |
| Тесты | Vitest + Playwright | метрики и схемы — unit, сценарии — e2e |
| Хостинг | статический HTTPS | OAuth и PWA требуют HTTPS (кроме localhost) |

Service worker:

- кэширует HTML/JS/CSS/иконки (app shell);
- **не кэширует** ответы Drive/Sheets/LLM и OAuth-попупы;
- не обещает офлайн-работу с тренировками;
- стратегия для API — `NetworkOnly`.

## 1.7. Структура проекта

```text
wahoo-cycle-pwa/
├─ public/
│  ├─ icons/
│  └─ manifest.webmanifest
├─ src/
│  ├─ app/
│  │  ├─ App.tsx
│  │  └─ routes.tsx
│  ├─ pages/
│  │  ├─ AnalyzePage.tsx
│  │  ├─ SettingsPage.tsx
│  │  └─ FeedPage.tsx
│  ├─ components/
│  │  ├─ AuthButton.tsx
│  │  ├─ AnalysisPreview.tsx
│  │  ├─ TrainingCard.tsx
│  │  └─ ZoneSettings.tsx
│  ├─ lib/
│  │  ├─ auth.ts
│  │  ├─ googleFetch.ts
│  │  ├─ picker.ts
│  │  ├─ drive.ts
│  │  ├─ sheets.ts
│  │  ├─ csv.ts
│  │  ├─ metrics.ts
│  │  ├─ summary.ts
│  │  ├─ settings.ts
│  │  ├─ errors.ts
│  │  └─ llm/
│  │     ├─ client.ts
│  │     ├─ factory.ts
│  │     ├─ gemini.ts
│  │     ├─ openai.ts
│  │     ├─ schema.ts
│  │     └─ prompts.ts
│  ├─ main.tsx
│  └─ styles.css
├─ .env.local
├─ index.html
├─ vite.config.ts
└─ package.json
```

Public-переменные Vite:

```env
VITE_GOOGLE_CLIENT_ID=...
VITE_GOOGLE_API_KEY=...          # только для Google Picker, ограничить referrer + Picker API
VITE_GOOGLE_PROJECT_NUMBER=...   # appId для Picker
```

Client secret в браузере не используется. API key Picker видим пользователю, поэтому ограничивается HTTP referrer и разрешённым API.

## 1.8. Состояния ошибок, которые обязательны в UI

- Не подключён Google / истёк токен / нет прав.
- Не выбраны папка/таблица/лист или LLM.
- В папке нет CSV; CSV конвертирован Drive в Google Таблицу.
- CSV без обязательных колонок, пустой, с некорректными timestamp.
- Нет `summary` в заголовке листа (для `append/update`) — запись заблокирована до явного действия.
- Строка для `update` не найдена или найдено несколько.
- 401/403 Google API, 404 модель/таблица, 429 LLM.
- LLM вернул невалидный JSON/не прошёл Zod.
- Параллельный запуск анализа или записи (кнопка блокируется на время операции).

## Источники по Google API

- [Google Identity Services: токен-модель](https://developers.google.com/identity/oauth2/web/guides/use-token-model)
- [Google Picker для веб-приложений](https://developers.google.com/workspace/drive/picker/guides/web-picker)
- [Drive API v3: files.list](https://developers.google.com/workspace/drive/api/reference/rest/v3/files/list)
- [Sheets API v4: spreadsheets.values](https://developers.google.com/workspace/sheets/api/reference/rest/v4/spreadsheets.values)
- [Gemini API: Generating content](https://ai.google.dev/api/generate-content)
- [Gemini platform: Structured output](https://docs.cloud.google.com/gemini/platform/models/capabilities/control-generated-output?hl=en)
