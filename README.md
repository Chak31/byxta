# Бухта

Проект игры: клиент на Babylon.js, сервер на Fastify, общая логика в `shared`.

## Требования

- Node.js 22 (`.nvmrc`)
- Docker (для PostgreSQL, Redis, Mailpit)

## Команды

```bash
npm ci                    # установка зависимостей
cp .env.example .env      # переменные окружения сервера
npm run db:up            # PostgreSQL, Redis, Mailpit в Docker
npm run migrate           # применить миграции
npm run dev               # клиент (Vite)
npm -w @buhta/server run start   # сервер, порт из PORT (по умолчанию 3000)
```

Проверка перед коммитом:

```bash
npm run check             # линт, типы, unit-тесты, сборка
npm run check:licenses    # реестр лицензий ассетов
npm run test:integration -w @buhta/server   # нужны запущенные PostgreSQL и Redis
```

Эндпоинт `GET /health` возвращает 200, когда доступны PostgreSQL и Redis, иначе 503.

## Структура

- `client/` — клиент (Vite, Babylon.js, превью острова, бой, постройки)
- `server/` — сервер (Fastify, Drizzle, миграции в `server/drizzle/`)
- `shared/` — логика, общая для клиента и сервера (море, остров, корабль, баллистика, мишень, размещение)
- `docs/` — GDD-выдержки, решения (`docs/adr/`), реестр лицензий ассетов
- `scripts/` — служебные проверки

Инструменты и причины выбора: `docs/adr/0001-инструменты-этапа-0.6.md`.
