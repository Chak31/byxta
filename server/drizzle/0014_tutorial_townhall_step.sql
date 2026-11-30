-- Туториал: добавляем шаг build_townhall (первый шаг после выбора острова).
-- Ратуша строится игроком, стартовый набор её не выдаёт (docs/buildings.md, «Старт»).

ALTER TABLE "app"."tutorial_progress" DROP CONSTRAINT "tutorial_progress_step_check";--> statement-breakpoint
ALTER TABLE "app"."tutorial_progress" ADD CONSTRAINT "tutorial_progress_step_check" CHECK ("step" IN ('choose_island','build_townhall','build_warehouse','build_shipyard','build_ship','claim_contract','done','skipped'));--> statement-breakpoint

-- Игроки, которые застряли на складе без ратуши, возвращаются на шаг ратуши.
UPDATE "app"."tutorial_progress" t
SET "step" = 'build_townhall', "updated_at" = now()
WHERE t."step" = 'build_warehouse'
  AND NOT EXISTS (SELECT 1 FROM "app"."buildings" b WHERE b."user_id" = t."user_id" AND b."kind" = 'townhall');
