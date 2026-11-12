-- Корабли и очередь постройки на верфи (этап 1.6).
-- Позиция корабля у причала не хранится: она выводится из расстановки порта и верфи,
-- чтобы клиент и сервер не разошлись. Здесь только то, что нельзя вычислить: вид,
-- состояние, прочность и груз.
-- Время окончания стройки — точка (finishes_at), а не счётчик: перезапуск сервера
-- и закрытый браузер не должны останавливать постройку корабля.

CREATE TABLE "app"."ships" (
	"id" uuid PRIMARY KEY NOT NULL,
	"user_id" uuid NOT NULL,
	"island_id" text NOT NULL,
	"kind" text NOT NULL,
	"name" text,
	"status" text DEFAULT 'docked' NOT NULL,
	"hp" integer DEFAULT 100 NOT NULL,
	"cargo" integer DEFAULT 0 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "app"."ships" ADD CONSTRAINT "ships_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "app"."users"("id") ON DELETE cascade ON UPDATE no action;
--> statement-breakpoint
CREATE INDEX "ships_user_idx" ON "app"."ships" USING btree ("user_id");
--> statement-breakpoint

CREATE TABLE "app"."ship_builds" (
	"id" uuid PRIMARY KEY NOT NULL,
	"user_id" uuid NOT NULL,
	"shipyard_id" uuid NOT NULL,
	"kind" text NOT NULL,
	"started_at" timestamp with time zone NOT NULL,
	"finishes_at" timestamp with time zone NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "app"."ship_builds" ADD CONSTRAINT "ship_builds_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "app"."users"("id") ON DELETE cascade ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "app"."ship_builds" ADD CONSTRAINT "ship_builds_shipyard_id_buildings_id_fk" FOREIGN KEY ("shipyard_id") REFERENCES "app"."buildings"("id") ON DELETE cascade ON UPDATE no action;
--> statement-breakpoint
CREATE INDEX "ship_builds_user_idx" ON "app"."ship_builds" USING btree ("user_id");
--> statement-breakpoint
CREATE INDEX "ship_builds_yard_idx" ON "app"."ship_builds" USING btree ("shipyard_id");
