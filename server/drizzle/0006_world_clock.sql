-- Мировые часы: одна строка на весь мир. Храним момент начала мира,
-- а не текущее время: часы вычисляются от него на сервере при каждом запросе.
-- Обновление страницы и перезапуск клиента на них не влияют.
CREATE TABLE "app"."world_clock" (
	"id" integer PRIMARY KEY NOT NULL,
	"started_at" timestamp with time zone NOT NULL,
	"start_hours" double precision NOT NULL,
	"speed" double precision NOT NULL
);
--> statement-breakpoint
ALTER TABLE "app"."world_clock" ADD CONSTRAINT "world_clock_single_row" CHECK ("id" = 1);
--> statement-breakpoint
-- Начальное состояние: 12:00, скорость ×1 (5 реальных часов на сутки).
INSERT INTO "app"."world_clock" ("id", "started_at", "start_hours", "speed") VALUES (1, now(), 12, 1);
