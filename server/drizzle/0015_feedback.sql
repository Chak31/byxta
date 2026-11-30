-- Обратная связь закрытого теста (этап 1.11).
-- Одна таблица на три вида записей: опрос после первого сеанса, опрос через три дня и жалоба
-- («сообщить о проблеме»). Жалобу игрок может отправить в любой момент и сколько угодно раз,
-- опрос — один раз на игрока: иначе картина «что говорят новички» перестаёт быть картиной.

CREATE TABLE "app"."feedback" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" uuid NOT NULL,
	"kind" text NOT NULL,
	"stars" integer,
	"answers" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"comment" text,
	"contact" text,
	"screen" text,
	"request_id" text,
	"client_version" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "app"."feedback" ADD CONSTRAINT "feedback_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "app"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint

-- Сводка «жалобы за период» читается по (kind, created_at), сводка «что ответил этот игрок» — по (user_id, ...).
CREATE INDEX "feedback_kind_created_idx" ON "app"."feedback" USING btree ("kind","created_at");--> statement-breakpoint
CREATE INDEX "feedback_user_idx" ON "app"."feedback" USING btree ("user_id","created_at");--> statement-breakpoint

-- Частичный уникальный индекс вместо ограничения на всю таблицу: report не ограничен, опросы — один раз.
CREATE UNIQUE INDEX "feedback_survey_once_idx" ON "app"."feedback" USING btree ("user_id","kind") WHERE "kind" <> 'report';
