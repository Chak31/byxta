CREATE TABLE "app"."buildings" (
	"id" uuid PRIMARY KEY NOT NULL,
	"user_id" uuid NOT NULL,
	"island_id" text NOT NULL,
	"kind" text NOT NULL,
	"anchor_i" integer NOT NULL,
	"anchor_j" integer NOT NULL,
	"rot" integer NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "app"."buildings" ADD CONSTRAINT "buildings_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "app"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "buildings_user_idx" ON "app"."buildings" USING btree ("user_id");