-- Воронка новичка (этап 1.10).
-- Одна строка на игрока, событие и день (UTC). Считаем уникальных игроков, поэтому повторные
-- события за день не дублируются (PRIMARY KEY + ON CONFLICT DO NOTHING в коде).

CREATE TABLE "app"."analytics_events" (
	"user_id" uuid NOT NULL,
	"event" text NOT NULL,
	"day" date NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "analytics_events_user_id_event_day_pk" PRIMARY KEY("user_id","event","day")
);
--> statement-breakpoint
ALTER TABLE "app"."analytics_events" ADD CONSTRAINT "analytics_events_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "app"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "analytics_events_event_day_idx" ON "app"."analytics_events" USING btree ("event","day");--> statement-breakpoint

-- Перенос уже существующих игроков. Точные моменты известны не для всех шагов, поэтому
-- берём ближайшие по данным: регистрация, выдача старта (выбор острова и первый корабль
-- происходят в одной транзакции), первая постройка, первый забранный контракт.
INSERT INTO "app"."analytics_events" ("user_id", "event", "day", "created_at")
SELECT "id", 'registered', ("created_at" AT TIME ZONE 'UTC')::date, "created_at"
FROM "app"."users"
ON CONFLICT DO NOTHING;--> statement-breakpoint
INSERT INTO "app"."analytics_events" ("user_id", "event", "day", "created_at")
SELECT "id", 'island_chosen', ("starter_granted_at" AT TIME ZONE 'UTC')::date, "starter_granted_at"
FROM "app"."users"
WHERE "starter_granted_at" IS NOT NULL
ON CONFLICT DO NOTHING;--> statement-breakpoint
INSERT INTO "app"."analytics_events" ("user_id", "event", "day", "created_at")
SELECT "id", 'first_ship', ("starter_granted_at" AT TIME ZONE 'UTC')::date, "starter_granted_at"
FROM "app"."users"
WHERE "starter_granted_at" IS NOT NULL
ON CONFLICT DO NOTHING;--> statement-breakpoint
INSERT INTO "app"."analytics_events" ("user_id", "event", "day", "created_at")
SELECT "user_id", 'first_building', ("created_at" AT TIME ZONE 'UTC')::date, "created_at"
FROM (
	SELECT DISTINCT ON ("user_id") "user_id", "created_at"
	FROM "app"."buildings"
	ORDER BY "user_id", "created_at"
) AS first_builds
ON CONFLICT DO NOTHING;--> statement-breakpoint
INSERT INTO "app"."analytics_events" ("user_id", "event", "day", "created_at")
SELECT "user_id", 'contract_completed', ("claimed_at" AT TIME ZONE 'UTC')::date, "claimed_at"
FROM (
	SELECT DISTINCT ON ("user_id") "user_id", "claimed_at"
	FROM "app"."contracts"
	WHERE "claimed_at" IS NOT NULL
	ORDER BY "user_id", "claimed_at"
) AS first_claims
ON CONFLICT DO NOTHING;
