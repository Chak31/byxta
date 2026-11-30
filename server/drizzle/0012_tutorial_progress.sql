-- Туториал-капитан (этап 1.8).
-- Одна строка на игрока: текущий шаг либо терминальное значение done/skipped.

CREATE TABLE "app"."tutorial_progress" (
	"user_id" uuid PRIMARY KEY NOT NULL,
	"step" text DEFAULT 'choose_island' NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"finished_at" timestamp with time zone,
	CONSTRAINT "tutorial_progress_step_check" CHECK ("step" IN ('choose_island','build_warehouse','build_shipyard','build_ship','claim_contract','done','skipped'))
);
--> statement-breakpoint
ALTER TABLE "app"."tutorial_progress" ADD CONSTRAINT "tutorial_progress_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "app"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint

-- Уже играющие не должны увидеть туториал с первого шага: догоняем их по данным.
-- События аналитики за прошлые шаги здесь не пишем — их время неизвестно, и воронка
-- новичков не должна их приписывать к текущей когорте.
INSERT INTO "app"."tutorial_progress" ("user_id", "step", "updated_at", "finished_at")
SELECT
	u."id",
	CASE
		WHEN EXISTS (SELECT 1 FROM "app"."contracts" c WHERE c."user_id" = u."id" AND c."claimed_at" IS NOT NULL) THEN 'done'
		WHEN EXISTS (SELECT 1 FROM "app"."ship_builds" b WHERE b."user_id" = u."id") THEN 'claim_contract'
		WHEN EXISTS (SELECT 1 FROM "app"."buildings" b WHERE b."user_id" = u."id" AND b."kind" = 'shipyard') THEN 'build_ship'
		WHEN EXISTS (SELECT 1 FROM "app"."buildings" b WHERE b."user_id" = u."id" AND b."kind" = 'warehouse') THEN 'build_shipyard'
		WHEN u."island_id" IS NOT NULL THEN 'build_warehouse'
		ELSE 'choose_island'
	END,
	now(),
	CASE WHEN EXISTS (SELECT 1 FROM "app"."contracts" c WHERE c."user_id" = u."id" AND c."claimed_at" IS NOT NULL) THEN now() ELSE NULL END
FROM "app"."users" u
ON CONFLICT ("user_id") DO NOTHING;
