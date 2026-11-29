-- Контракты и стартовый набор (этап 1.7).
-- Состояние «выполнен» здесь не хранится: оно считается по постройкам и кораблям при чтении.
-- В таблице только то, что пересчитать нельзя: когда забрали награду.

ALTER TABLE "app"."users" ADD COLUMN "starter_granted_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "app"."users" ADD COLUMN "starter_ship_id" uuid;--> statement-breakpoint

CREATE TABLE "app"."contracts" (
	"user_id" uuid NOT NULL,
	"kind" text NOT NULL,
	"claimed_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "contracts_user_id_kind_pk" PRIMARY KEY("user_id","kind")
);
--> statement-breakpoint
ALTER TABLE "app"."contracts" ADD CONSTRAINT "contracts_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "app"."users"("id") ON DELETE cascade ON UPDATE no action;
