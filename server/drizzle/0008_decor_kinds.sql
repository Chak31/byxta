-- Три вида декора вместо одного.
-- Старые записи с kind = 'decor' переводим в пальму, чтобы постройки
-- не потеряли вид: без известного вида они рисовались бы как дом.
UPDATE "app"."buildings" SET "kind" = 'decor_palm' WHERE "kind" = 'decor';
--> statement-breakpoint
UPDATE "app"."decor_inventory" SET "kind" = 'decor_palm' WHERE "kind" = 'decor';
