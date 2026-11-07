-- Никнейм игрока. Существующим записям подставляем временный ник из почты,
-- иначе NOT NULL не даст добавить колонку. Игроки с временным ником
-- смогут сменить его позже через профиль.
ALTER TABLE "app"."users" ADD COLUMN "nickname" text;
--> statement-breakpoint
UPDATE "app"."users" SET "nickname" = split_part("email", '@', 1) WHERE "nickname" IS NULL;
--> statement-breakpoint
ALTER TABLE "app"."users" ALTER COLUMN "nickname" SET NOT NULL;
--> statement-breakpoint
-- Уникальность без учёта регистра: «Капитан» и «капитан» — один и тот же ник.
CREATE UNIQUE INDEX "users_nickname_lower_idx" ON "app"."users" USING btree (lower("nickname"));
