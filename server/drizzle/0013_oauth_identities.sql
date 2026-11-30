-- Вход через VK ID, Яндекс ID и Google (этап 1.2).
--
-- Пароль больше не обязателен: аккаунт, созданный входом через провайдера, может существовать
-- вообще без пароля. Пока пароль не задан (восстановлением или явной установкой), вход по паролю
-- для такого аккаунта запрещён — иначе пустой хеш превратился бы в универсальный ключ.

ALTER TABLE "app"."users" ALTER COLUMN "password_hash" DROP NOT NULL;--> statement-breakpoint

CREATE TABLE "app"."oauth_identities" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" uuid NOT NULL,
	"provider" text NOT NULL,
	"subject" text NOT NULL,
	"email" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "app"."oauth_identities" ADD CONSTRAINT "oauth_identities_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "app"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
-- Один и тот же внешний аккаунт не может быть привязан к двум игрокам.
CREATE UNIQUE INDEX "oauth_identities_provider_subject_key" ON "app"."oauth_identities" USING btree ("provider","subject");--> statement-breakpoint
CREATE INDEX "oauth_identities_user_idx" ON "app"."oauth_identities" USING btree ("user_id");
