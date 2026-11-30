import { check } from "./check";
import {
  DAY3_AFTER_DAYS,
  MAX_COMMENT_LENGTH,
  MAX_STARS,
  REPORT_PROBLEMS,
  SURVEYS,
  daysBetweenDays,
  nextSurvey,
  summarizeFeedback,
  validateFeedback,
  type FeedbackRecord,
} from "../src/feedback";

/*
 * Обратная связь закрытого теста (этап 1.11) — правила без базы.
 *
 * Проверяем то, что дороже всего ошибить: какие ответы принимаются, кому и когда показывать опрос
 * и как читается сводка. Всё это считается на сервере и на клиенте одними функциями, поэтому
 * ошибка здесь стоит дороже, чем в отдельном экране.
 */

// --- проверка ответа -------------------------------------------------------------------------

{
  const ok = validateFeedback({
    kind: "survey_first_session",
    stars: 4,
    answers: { understood: 5, obstacle: "waiting" },
    comment: "  долго строится склад  ",
  });
  check("опрос: правильный ответ принимается", ok.ok);
  if (ok.ok) {
    check("опрос: оценка сохраняется числом", ok.value.stars === 4, String(ok.value.stars));
    check("опрос: ответы сохраняются как есть", ok.value.answers.obstacle === "waiting");
    check("опрос: текст обрезан по краям", ok.value.comment === "долго строится склад", String(ok.value.comment));
    check("опрос: пустой контакт становится null", ok.value.contact === null);
  }
}

{
  const noStars = validateFeedback({ kind: "survey_day3", answers: { return: "yes", pace: "ok" } });
  check("опрос: без оценки не принимается", !noStars.ok && noStars.error === "invalid_stars");

  const badStars = validateFeedback({ kind: "survey_day3", stars: MAX_STARS + 1, answers: { return: "yes", pace: "ok" } });
  check("опрос: оценка выше пяти не принимается", !badStars.ok && badStars.error === "invalid_stars");

  const fraction = validateFeedback({ kind: "survey_day3", stars: 3.5, answers: { return: "yes", pace: "ok" } });
  check("опрос: дробная оценка не принимается", !fraction.ok && fraction.error === "invalid_stars");
}

{
  const missing = validateFeedback({ kind: "survey_first_session", stars: 3, answers: { understood: 4 } });
  check("опрос: ответ без вопроса не принимается", !missing.ok && missing.error === "missing_answer");

  const extra = validateFeedback({
    kind: "survey_first_session",
    stars: 3,
    answers: { understood: 4, obstacle: "waiting", чужое: "поле" },
  });
  check("опрос: незнакомый вопрос не принимается", !extra.ok && extra.error === "invalid_answers");

  const badChoice = validateFeedback({
    kind: "survey_first_session",
    stars: 3,
    answers: { understood: 4, obstacle: "метеорит" },
  });
  check("опрос: вариант не из списка не принимается", !badChoice.ok && badChoice.error === "invalid_answers");

  const badScale = validateFeedback({ kind: "survey_first_session", stars: 3, answers: { understood: 9, obstacle: "waiting" } });
  check("опрос: оценка вопроса вне шкалы не принимается", !badScale.ok && badScale.error === "invalid_answers");
}

{
  const noComment = validateFeedback({ kind: "report", answers: { problem: "bug" } });
  check("жалоба: без описания не принимается", !noComment.ok && noComment.error === "comment_required");

  const shortComment = validateFeedback({ kind: "report", comment: "ой" });
  check("жалоба: слишком короткое описание не принимается", !shortComment.ok && shortComment.error === "comment_required");

  const ok = validateFeedback({ kind: "report", comment: "Не открывается склад", answers: { problem: "bug" }, stars: null });
  check("жалоба: без оценки принимается", ok.ok);
  if (ok.ok) {
    check("жалоба: оценка остаётся null", ok.value.stars === null);
    check("жалоба: вид проблемы сохраняется", ok.value.answers.problem === "bug");
  }

  const badProblem = validateFeedback({ kind: "report", comment: "Что-то не так", answers: { problem: "инопланетяне" } });
  check("жалоба: вид проблемы из списка", !badProblem.ok && badProblem.error === "invalid_answers");
}

{
  const long = validateFeedback({ kind: "report", comment: "я".repeat(MAX_COMMENT_LENGTH + 1) });
  check("текст: слишком длинный не принимается", !long.ok && long.error === "invalid_comment");

  const unknown = validateFeedback({ kind: "похвала" });
  check("вид обращения проверяется", !unknown.ok && unknown.error === "invalid_kind");

  const notObject = validateFeedback("просто строка");
  check("тело запроса должно быть объектом", !notObject.ok && notObject.error === "invalid_input");

  const emptyComment = validateFeedback({ kind: "survey_first_session", stars: 5, answers: { understood: 5, obstacle: "nothing" }, comment: "   " });
  check("пустой текст опроса становится null", emptyComment.ok && emptyComment.value.comment === null);
}

// --- когда спрашивать ------------------------------------------------------------------------

{
  const state = { answered: {}, hasSession: false, registeredDay: "2026-01-01", today: "2026-01-01" };
  check("без единого входа в игру опрос не показываем", nextSurvey(state) === null);
}

{
  const base = { answered: {}, hasSession: true, registeredDay: "2026-01-01", today: "2026-01-01" };
  check("в первый день спрашиваем про первый сеанс", nextSurvey(base) === "survey_first_session");
}

{
  const answered = { survey_first_session: "2026-01-01" } as const;
  const early = { answered, hasSession: true, registeredDay: "2026-01-01", today: "2026-01-03" };
  check("на третий день ещё рано спрашивать второй опрос", nextSurvey(early) === null);

  const due = { answered, hasSession: true, registeredDay: "2026-01-01", today: "2026-01-04" };
  check(`через ${DAY3_AFTER_DAYS} суток спрашиваем второй опрос`, nextSurvey(due) === "survey_day3");

  const both = {
    answered: { survey_first_session: "2026-01-01", survey_day3: "2026-01-04" },
    hasSession: true,
    registeredDay: "2026-01-01",
    today: "2026-01-10",
  };
  check("после двух ответов больше не спрашиваем", nextSurvey(both) === null);
}

{
  const state = { answered: {}, hasSession: true, registeredDay: "2026-01-01", today: "2026-01-09" };
  check("первый опрос важнее второго", nextSurvey(state) === "survey_first_session");
}

check("дни между датами считаются по UTC", daysBetweenDays("2026-01-01", "2026-01-04") === 3);
check("один и тот же день — ноль", daysBetweenDays("2026-01-01", "2026-01-01") === 0);
check("мусор в дате не даёт NaN", daysBetweenDays("не дата", "2026-01-01") === 0);

// --- сводка ----------------------------------------------------------------------------------

function row(patch: Partial<FeedbackRecord> & { kind: FeedbackRecord["kind"] }): FeedbackRecord {
  return {
    stars: null,
    answers: {},
    comment: null,
    createdAt: "2026-01-01T10:00:00.000Z",
    ...patch,
  };
}

{
  const rows: FeedbackRecord[] = [
    row({ kind: "survey_first_session", stars: 5, answers: { understood: 5, obstacle: "nothing" }, comment: "всё ясно" }),
    row({ kind: "survey_first_session", stars: 3, answers: { understood: 2, obstacle: "waiting" } }),
    row({ kind: "survey_first_session", stars: 1, answers: { understood: 1, obstacle: "waiting" }, comment: "не понял, где верфь" }),
    row({ kind: "report", answers: { problem: "bug" }, comment: "не открывается склад", createdAt: "2026-01-02T09:00:00.000Z" }),
    row({ kind: "report", answers: {}, comment: "просто так", createdAt: "2026-01-03T09:00:00.000Z" }),
  ];
  const summary = summarizeFeedback(rows);

  check("сводка: считает все записи", summary.total === 5);
  check("сводка: раскладывает по видам", summary.byKind.survey_first_session === 3 && summary.byKind.report === 2);
  check("сводка: жалоб столько же, сколько строк вида report", summary.reports.count === 2);

  const first = summary.surveys.find((s) => s.kind === "survey_first_session")!;
  check("сводка: средняя оценка", first.averageStars === 3, String(first.averageStars));
  check("сводка: распределение звёзд", first.stars.join(",") === "1,0,1,0,1", first.stars.join(","));
  check("сводка: средний балл по вопросу-шкале", first.scales.understood === 2.67, String(first.scales.understood));
  check(
    "сводка: варианты идут в порядке описания вопроса",
    first.choices.obstacle.map((o) => o.value).join(",") === (SURVEYS.survey_first_session.questions[1]!.options ?? []).map((o) => o.value).join(","),
  );
  check("сводка: считает «долго ждать»", first.choices.obstacle.find((o) => o.value === "waiting")!.count === 2);
  check("сводка: доля ответов с текстом", first.commentRate === 0.67, String(first.commentRate));

  check("сводка: жалобы без выбора вида попадают в unspecified", summary.reports.problems.some((p) => p.value === "unspecified" && p.count === 1));
  check(
    "сводка: свежие жалобы идут первыми",
    summary.reports.latest[0]!.comment === "просто так" && summary.reports.latest[1]!.comment === "не открывается склад",
  );
  check("сводка: варианты жалобы перечислены все", summary.reports.problems.length >= REPORT_PROBLEMS.length);
}

{
  const summary = summarizeFeedback([]);
  check("сводка: пустой список не ломается", summary.total === 0 && summary.reports.latest.length === 0);
  check("сводка: без ответов средняя оценка null", summary.surveys.every((s) => s.averageStars === null && s.answers === 0));
}

{
  // Мусор в базе (запись с чужим kind) в сводку не попадает, но и не роняет её.
  const summary = summarizeFeedback([row({ kind: "survey_day3" as const, stars: 4, answers: { return: "yes", pace: "ok" } }), row({ kind: "неизвестно" })]);
  check("сводка: неизвестный вид пропускается", summary.total === 1 && summary.byKind.survey_day3 === 1);
  check("сводка: второй опрос считается отдельно", summary.surveys.find((s) => s.kind === "survey_day3")!.averageStars === 4);
}
