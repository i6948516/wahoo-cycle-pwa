# 8. Публикация на GitHub Pages

PWA — статическое приложение. Для работы ему нужен только HTTPS-хостинг статических файлов; бэкенд, база данных и постоянно работающий сервер не требуются. GitHub Pages подходит для этого: после пуша в `main` workflow собирает `dist` и публикует его.

## 8.1. Что уже подготовлено в проекте

- `.github/workflows/deploy.yml` — сборка и деплой на GitHub Pages.
- `vite.config.ts` читает `VITE_BASE_PATH`; для project page workflow автоматически задаёт `/<repo>/`, для репозитория `<user>.github.io` — `/`.
- Manifest, service worker и ссылки на иконки собраны с учётом base-пути, чтобы PWA работала не только в корне домена.
- `.env.local` в `.gitignore`; в workflow Google-переменные передаются из GitHub Secrets.

## 8.2. Создать репозиторий и запушить код

На GitHub создай пустой репозиторий. Имя:

- **`wahoo-cycle-pwa`** (или любое другое) — тогда сайт будет доступен по адресу `https://<login>.github.io/<repo>/`;
- **`<login>.github.io`** — тогда сайт будет в корне `https://<login>.github.io/`.

В папке проекта (если git ещё не инициализирован):

```bash
cd /root/work_pc/wahoo-cycle-pwa
git init -b main
git add .
git commit -m "Initial commit: Cycle Wahoo FIT PWA"
git remote add origin https://github.com/<login>/<repo>.git
git push -u origin main
```

Если используешь SSH-ключ GitHub — замени URL remote на `git@github.com:<login>/<repo>.git`.

`node_modules`, `dist`, `.env.local`, тестовые артефакты в репозиторий не попадут — они в `.gitignore`.

## 8.3. Добавить Secrets

В GitHub: **Settings → Secrets and variables → Actions → New repository secret**.

Создай три секрета с теми же значениями, что в локальном `.env.local`:

| Имя secret | Значение |
|---|---|
| `VITE_GOOGLE_CLIENT_ID` | OAuth Client ID (Web application) |
| `VITE_GOOGLE_API_KEY` | API key, ограниченный Google Picker API |
| `VITE_GOOGLE_PROJECT_NUMBER` | номер проекта Google Cloud |

Это клиентские значения: после сборки они попадают в браузерный JS. Секреты защищают их от случайного коммита и отображения в логах, но не делают приватными.

**Ключи Gemini/DeepSeek в GitHub Secrets не добавляй.** Они вводятся в интерфейсе PWA и хранятся в `localStorage` браузера.

## 8.4. Включить GitHub Pages

В GitHub: **Settings → Pages → Build and deployment → Source: GitHub Actions**.

После пуша в `main` (или ручного запуска workflow) открой вкладку **Actions** и дождись завершения «Deploy PWA to GitHub Pages».

Workflow сам сделает:

1. `npm ci`;
2. вычислит base-путь по имени репозитория;
3. соберёт приложение с Google-переменными из Secrets;
4. загрузит `dist` как Pages artifact;
5. опубликует сайт.

## 8.5. Адрес PWA

- project page: `https://<login>.github.io/<repo>/`;
- user site (`<login>.github.io`): `https://<login>.github.io/`.

Точный URL для project page показывает job `deploy` в Actions (поле `page_url`).

## 8.6. Добавить origin в Google Cloud

Открой **OAuth Client ID → Authorized JavaScript origins** и добавь:

```text
https://<login>.github.io
```

Origin не содержит путь к репозиторию. Если используешь GitHub Pages с custom domain, добавь этот домен вместо `<login>.github.io`.

В **Picker API key → Website restrictions** добавь:

```text
https://<login>.github.io/*
```

При необходимости можно попробовать ограничить путь до репозитория (`https://<login>.github.io/<repo>/*`), но origin целиком надёжнее: ключ всё равно ограничен только Google Picker API. Не удаляй `https://docs.google.com/*` и существующие localhost-origin'ы, если они нужны для локальной разработки.

## 8.7. Первый запуск и установка

1. Открой `https://<login>.github.io/<repo>/` в браузере.
2. Нажми «Подключить Google», пройди consent.
3. В настройках выбери папку `Wahoo_Archive`, таблицу `Data_Wahoo_PWA`, лист `training_data`, режим `append`.
4. Введи ключ Gemini в настройках и проверь соединение.
5. Загрузи CSV, запусти анализ и запиши результат.
6. Установи PWA из меню браузера (Chrome/Edge: «Установить приложение»).

Никакого сервера на NAS для этого не нужно: браузер загружает статику с GitHub Pages и обращается к Google API и LLM напрямую.

## 8.8. Обновления

После изменения кода:

```bash
git add .
git commit -m "..."
git push
```

Workflow пересоберёт и опубликует новую версию. Service worker с `autoUpdate` подхватит обновление при следующем открытии/обновлении страницы.

## 8.9. О чём помнить

- GitHub Pages должен быть доступен по HTTPS; это обязательно для OAuth и service worker.
- Если репозиторий private, доступность Pages зависит от тарифа GitHub.
- Google OAuth origin не различает пути: один origin `https://<login>.github.io` открывает доступ всем страницам этого аккаунта; ограничение по конкретному репозиторию в OAuth невозможно.
- Base-путь вычисляется автоматически. Если позже подключишь custom domain или изменишь имя репозитория, workflow нужно будет поправить (например, задать `VITE_BASE_PATH=/` для custom domain).
- Никакие реальные CSV-файлы и `.env.local` в репозиторий не коммитятся.
