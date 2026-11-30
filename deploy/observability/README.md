# Наблюдаемость Buhta

Сервер отдаёт метрики Prometheus на `GET /metrics` (префикс `buhta_`). Если задан `METRICS_TOKEN`, нужен заголовок `Authorization: Bearer <token>`.

## Запуск

```bash
# сервер на хосте (PORT=3000)
npm run dev

# Prometheus (:9090) и Grafana (:3001, логин admin / пароль buhta)
docker compose --profile observability up -d
```

Grafana автоматически подключает источник Prometheus и дашборд «Buhta — сервер и воронка новичка» (папка Buhta).

## Что на дашборде

- Запросы в секунду, доля 5xx, p95 задержки (всего и по маршрутам).
- События аналитики `buhta_analytics_events_total` по типам и за 24 часа.
- Память, heap, event loop lag, открытые дескрипторы.

Воронка новичка (конверсия по шагам, удержание на следующий день) считается из БД и доступна на `/admin/funnel` (нужен `ANALYTICS_ADMIN_TOKEN`, не короче 32 символов). В Prometheus попадают только счётчики принятых событий.

## Продакшн

- Задайте `METRICS_TOKEN` на сервере и раскомментируйте блок `authorization` в `prometheus/prometheus.yml`, положив токен в файл `/etc/prometheus/metrics_token`.
- Адрес скрейпа `host.docker.internal:3000` рассчитан на локальный запуск. В продакшне замените его на адрес сервера.
