-- Уровни и стройка по таймеру, ресурсы, строители, инвентарь декора, исследования.
-- Время хранится точкой окончания (finishes_at), а не счётчиком: перезапуск
-- сервера и закрытый браузер не должны останавливать стройку.

ALTER TABLE "app"."buildings" ADD COLUMN "level" integer DEFAULT 1 NOT NULL;
--> statement-breakpoint
ALTER TABLE "app"."buildings" ADD COLUMN "status" text DEFAULT 'ready' NOT NULL;
--> statement-breakpoint
ALTER TABLE "app"."buildings" ADD COLUMN "started_at" timestamp with time zone;
--> statement-breakpoint
ALTER TABLE "app"."buildings" ADD COLUMN "finishes_at" timestamp with time zone;
--> statement-breakpoint

-- Существующие постройки уже стоят: уровень 1, статус "готово".
UPDATE "app"."buildings" SET "level" = 1, "status" = 'ready' WHERE "level" IS NULL;
--> statement-breakpoint

CREATE TABLE "app"."resources" (
	"user_id" uuid PRIMARY KEY NOT NULL,
	"wood" integer DEFAULT 0 NOT NULL,
	"cloth" integer DEFAULT 0 NOT NULL,
	"metal" integer DEFAULT 0 NOT NULL,
	"provisions" integer DEFAULT 0 NOT NULL,
	"gold" integer DEFAULT 0 NOT NULL,
	"dubloons" integer DEFAULT 0 NOT NULL
);
--> statement-breakpoint
ALTER TABLE "app"."resources" ADD CONSTRAINT "resources_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "app"."users"("id") ON DELETE cascade ON UPDATE no action;
--> statement-breakpoint

CREATE TABLE "app"."builders" (
	"user_id" uuid PRIMARY KEY NOT NULL,
	"total" integer DEFAULT 3 NOT NULL
);
--> statement-breakpoint
ALTER TABLE "app"."builders" ADD CONSTRAINT "builders_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "app"."users"("id") ON DELETE cascade ON UPDATE no action;
--> statement-breakpoint

-- Купленный декор: purchased только растёт, продажи нет.
-- Купленное может лежать в панели и нигде на острове не стоять,
-- поэтому хранится отдельно от buildings.
CREATE TABLE "app"."decor_inventory" (
	"user_id" uuid NOT NULL,
	"kind" text NOT NULL,
	"purchased" integer DEFAULT 0 NOT NULL,
	CONSTRAINT "decor_inventory_user_id_kind_pk" PRIMARY KEY("user_id","kind")
);
--> statement-breakpoint
ALTER TABLE "app"."decor_inventory" ADD CONSTRAINT "decor_inventory_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "app"."users"("id") ON DELETE cascade ON UPDATE no action;
--> statement-breakpoint

CREATE TABLE "app"."research" (
	"user_id" uuid NOT NULL,
	"branch" text NOT NULL,
	"step" integer NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "research_user_id_branch_step_pk" PRIMARY KEY("user_id","branch","step")
);
--> statement-breakpoint
ALTER TABLE "app"."research" ADD CONSTRAINT "research_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "app"."users"("id") ON DELETE cascade ON UPDATE no action;
--> statement-breakpoint

-- Стартовые ресурсы из плана (этап 1.7): хватает на первые постройки
-- и второй корабль. Новым игрокам строка создаётся при регистрации;
-- существующим — здесь, чтобы не остались с нулём.
INSERT INTO "app"."resources" ("user_id", "wood", "cloth", "metal", "provisions", "gold", "dubloons")
SELECT "id", 800, 300, 150, 200, 500, 50 FROM "app"."users"
ON CONFLICT ("user_id") DO NOTHING;
--> statement-breakpoint
INSERT INTO "app"."builders" ("user_id", "total")
SELECT "id", 3 FROM "app"."users"
ON CONFLICT ("user_id") DO NOTHING;
