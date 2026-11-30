/**
 * Обратная связь закрытого теста (этап 1.11).
 *
 * Два опроса и жалоба живут в одном модуле, потому что у них общее главное: набор вопросов,
 * правила «когда спрашивать» и разбор ответов. Клиент рисует форму по описанию отсюда, сервер
 * по этому же описанию проверяет ответ, отчёт по тесту считается теми же функциями. Иначе
 * вопросы пришлось бы держать в трёх копиях и сверять руками.
 *
 * Что важно для теста с людьми: опрос нельзя навязывать. Поэтому спрашиваем один раз
 * (`feedback_survey_once_idx` в базе), не сразу при входе (задержка на клиенте), и только
 * у того, кто действительно играл, — то есть у кого есть событие `session_start`.
 */

export const SURVEY_KINDS = ["survey_first_session", "survey_day3"] as const;
export const FEEDBACK_KINDS = [...SURVEY_KINDS, "report"] as const;

export type SurveyKind = (typeof SURVEY_KINDS)[number];
export type FeedbackKind = (typeof FEEDBACK_KINDS)[number];

/** Оценка по пятибалльной шкале: 1 — совсем плохо, 5 — отлично. */
export const MAX_STARS = 5;
export const MIN_STARS = 1;

/** Пределы на свободный текст. Длиннее — не читаем, а обрезать молча хуже, чем отказать. */
export const MAX_COMMENT_LENGTH = 2000;
export const MIN_REPORT_COMMENT_LENGTH = 5;
export const MAX_CONTACT_LENGTH = 200;
export const MAX_SCREEN_LENGTH = 64;
export const MAX_REQUEST_ID_LENGTH = 64;
export const MAX_CLIENT_VERSION_LENGTH = 32;
export const MAX_ANSWER_KEYS = 12;

/** Через сколько суток после регистрации спрашиваем второй опрос. */
export const DAY3_AFTER_DAYS = 3;

/** Сколько жалоб один игрок может оставить за сутки: защита от «всё сломалось!!!» по десять раз. */
export const REPORTS_PER_DAY = 5;

/**
 * Через сколько после входа показываем карточку опроса. Держим в общем модуле, чтобы клиент и
 * документация теста называли одно число. Правило живёт на клиенте: на сервере нет сеансов,
 * только события по дням.
 */
export const SURVEY_DELAY_MS = 10 * 60 * 1000;

/** Ответ на один вопрос опроса: число по шкале, вариант из списка или строка. */
export type AnswerValue = string | number | boolean;

export interface ChoiceOption {
  readonly value: string;
  /** Ключ словаря для подписи варианта. */
  readonly labelKey: string;
}

export interface SurveyQuestion {
  /** Ключ в `answers`. */
  readonly key: string;
  readonly labelKey: string;
  readonly type: "scale" | "choice";
  readonly options?: readonly ChoiceOption[];
}

export interface SurveyDefinition {
  readonly kind: SurveyKind;
  readonly titleKey: string;
  /** Подпись к оценке звёздами. */
  readonly starsKey: string;
  readonly questions: readonly SurveyQuestion[];
  /** Подпись к полю свободного текста. */
  readonly commentKey: string;
  readonly commentPlaceholderKey: string;
}

/**
 * Вопросы первого опроса. Их два, а не десять: человек только что вышел из игры, и каждый лишний
 * вопрос — это ещё один повод закрыть карточку. Общая оценка + «понятно ли было, что делать»
 * отвечают на главный вопрос этапа: не отваливается ли новичок на первых шагах.
 */
const FIRST_SESSION_SURVEY: SurveyDefinition = {
  kind: "survey_first_session",
  titleKey: "fb.first.title",
  starsKey: "fb.first.stars",
  questions: [
    { key: "understood", labelKey: "fb.first.understood", type: "scale" },
    {
      key: "obstacle",
      labelKey: "fb.first.obstacle",
      type: "choice",
      options: [
        { value: "nothing", labelKey: "fb.obstacle.nothing" },
        { value: "unclear_ui", labelKey: "fb.obstacle.unclear_ui" },
        { value: "waiting", labelKey: "fb.obstacle.waiting" },
        { value: "resources", labelKey: "fb.obstacle.resources" },
        { value: "other", labelKey: "fb.obstacle.other" },
      ],
    },
  ],
  commentKey: "fb.comment",
  commentPlaceholderKey: "fb.first.comment.placeholder",
};

/**
 * Вопросы опроса на третий день. Здесь важен не первый шаг, а интерес: вернётся ли человек завтра
 * и что ему мешает. Это прямой вход в цели этапа (30% возвращаются на второй день).
 */
const DAY3_SURVEY: SurveyDefinition = {
  kind: "survey_day3",
  titleKey: "fb.day3.title",
  starsKey: "fb.day3.stars",
  questions: [
    {
      key: "return",
      labelKey: "fb.day3.return",
      type: "choice",
      options: [
        { value: "yes", labelKey: "fb.day3.return.yes" },
        { value: "maybe", labelKey: "fb.day3.return.maybe" },
        { value: "no", labelKey: "fb.day3.return.no" },
      ],
    },
    {
      key: "pace",
      labelKey: "fb.day3.pace",
      type: "choice",
      options: [
        { value: "slow", labelKey: "fb.day3.pace.slow" },
        { value: "ok", labelKey: "fb.day3.pace.ok" },
        { value: "fast", labelKey: "fb.day3.pace.fast" },
      ],
    },
  ],
  commentKey: "fb.comment",
  commentPlaceholderKey: "fb.day3.comment.placeholder",
};

export const SURVEYS: Readonly<Record<SurveyKind, SurveyDefinition>> = {
  survey_first_session: FIRST_SESSION_SURVEY,
  survey_day3: DAY3_SURVEY,
};

/** Варианты для жалобы: по ним видно, на что жалуются чаще — на баг, на ожидание или на непонятность. */
export const REPORT_PROBLEMS = [
  { value: "bug", labelKey: "fb.report.bug" },
  { value: "lag", labelKey: "fb.report.lag" },
  { value: "cant_proceed", labelKey: "fb.report.cant_proceed" },
  { value: "unclear", labelKey: "fb.report.unclear" },
  { value: "other", labelKey: "fb.report.other" },
] as const;

export function isFeedbackKind(value: unknown): value is FeedbackKind {
  return typeof value === "string" && (FEEDBACK_KINDS as readonly string[]).includes(value);
}

export function isSurveyKind(value: unknown): value is SurveyKind {
  return typeof value === "string" && (SURVEY_KINDS as readonly string[]).includes(value);
}

/** Проверенный и приведённый к виду базы ответ. */
export interface NormalizedFeedback {
  kind: FeedbackKind;
  stars: number | null;
  answers: Record<string, AnswerValue>;
  comment: string | null;
  contact: string | null;
  screen: string | null;
  requestId: string | null;
  clientVersion: string | null;
}

export type ValidationResult =
  | { ok: true; value: NormalizedFeedback }
  | { ok: false; error: string };

function fail(error: string): ValidationResult {
  return { ok: false, error };
}

function optionalString(raw: unknown, max: number): string | null | undefined {
  if (raw === undefined || raw === null) return null;
  if (typeof raw !== "string") return undefined;
  const trimmed = raw.trim();
  if (!trimmed) return null;
  return trimmed.length > max ? undefined : trimmed;
}

/**
 * Проверка того, что прислал клиент. Отдельная функция, а не схема fastify, потому что правила
 * про вопросы опроса зависят от вида опроса, а часть проверок («жалоба без текста») — наша логика,
 * о которой нужно вернуть понятную ошибку, а не 400 от сериализатора.
 */
export function validateFeedback(raw: unknown): ValidationResult {
  if (typeof raw !== "object" || raw === null) return fail("invalid_input");
  const body = raw as Record<string, unknown>;

  if (!isFeedbackKind(body.kind)) return fail("invalid_kind");
  const kind = body.kind;

  // Оценка. В опросе она обязательна: без неё от ответа остаются только галочки.
  let stars: number | null = null;
  if (body.stars !== undefined && body.stars !== null) {
    if (!Number.isInteger(body.stars)) return fail("invalid_stars");
    const value = body.stars as number;
    if (value < MIN_STARS || value > MAX_STARS) return fail("invalid_stars");
    stars = value;
  } else if (isSurveyKind(kind)) {
    return fail("invalid_stars");
  }

  // Ответы на вопросы: набор ключей и допустимые значения задаёт описание опроса.
  const answers: Record<string, AnswerValue> = {};
  if (body.answers !== undefined && body.answers !== null) {
    if (typeof body.answers !== "object" || Array.isArray(body.answers)) return fail("invalid_answers");
    const entries = Object.entries(body.answers as Record<string, unknown>);
    if (entries.length > MAX_ANSWER_KEYS) return fail("invalid_answers");

    const definition = isSurveyKind(kind) ? SURVEYS[kind] : null;
    for (const [key, value] of entries) {
      if (typeof value !== "string" && typeof value !== "number" && typeof value !== "boolean") {
        return fail("invalid_answers");
      }
      if (typeof value === "string" && value.length > MAX_CONTACT_LENGTH) return fail("invalid_answers");
      if (definition) {
        const question = definition.questions.find((q) => q.key === key);
        if (!question) return fail("invalid_answers");
        if (question.type === "scale") {
          if (!Number.isInteger(value) || (value as number) < MIN_STARS || (value as number) > MAX_STARS) {
            return fail("invalid_answers");
          }
        } else {
          const allowed = (question.options ?? []).map((o) => o.value);
          if (typeof value !== "string" || !allowed.includes(value)) return fail("invalid_answers");
        }
      }
      answers[key] = value as AnswerValue;
    }
  }

  for (const question of isSurveyKind(kind) ? SURVEYS[kind].questions : []) {
    if (!(question.key in answers)) return fail("missing_answer");
  }

  const comment = optionalString(body.comment, MAX_COMMENT_LENGTH);
  if (comment === undefined) return fail("invalid_comment");
  if (kind === "report" && (!comment || comment.length < MIN_REPORT_COMMENT_LENGTH)) {
    return fail("comment_required");
  }

  const contact = optionalString(body.contact, MAX_CONTACT_LENGTH);
  if (contact === undefined) return fail("invalid_contact");

  const screen = optionalString(body.screen, MAX_SCREEN_LENGTH);
  if (screen === undefined) return fail("invalid_input");

  const requestId = optionalString(body.requestId, MAX_REQUEST_ID_LENGTH);
  if (requestId === undefined) return fail("invalid_input");

  const clientVersion = optionalString(body.clientVersion, MAX_CLIENT_VERSION_LENGTH);
  if (clientVersion === undefined) return fail("invalid_input");

  // В жалобе выбор «на что жалуются» необязателен, но если он есть — должен быть из списка.
  if (kind === "report" && answers.problem !== undefined && answers.problem !== null) {
    const allowed = REPORT_PROBLEMS.map((p) => p.value as string);
    if (typeof answers.problem !== "string" || !allowed.includes(answers.problem)) {
      return fail("invalid_answers");
    }
  }

  return {
    ok: true,
    value: { kind, stars, answers, comment, contact, screen, requestId, clientVersion },
  };
}

/** День в UTC в формате YYYY-MM-DD — тот же, что в колонке `day` событий воронки. */
export function utcDayOf(date: Date): string {
  return date.toISOString().slice(0, 10);
}

/** Сколько календарных суток (по UTC) между двумя днями YYYY-MM-DD. Второй день позже первого. */
export function daysBetweenDays(from: string, to: string): number {
  const start = Date.parse(`${from}T00:00:00Z`);
  const end = Date.parse(`${to}T00:00:00Z`);
  if (Number.isNaN(start) || Number.isNaN(end)) return 0;
  return Math.round((end - start) / 86_400_000);
}

export interface SurveyState {
  /** Уже отвеченные опросы: вид → день ответа (YYYY-MM-DD). */
  answered: Partial<Record<SurveyKind, string>>;
  /** Был ли у игрока хотя бы один вход в игру: событие `session_start`. */
  hasSession: boolean;
  /** День регистрации игрока (UTC, YYYY-MM-DD). */
  registeredDay: string;
  /** Сегодняшний день (UTC, YYYY-MM-DD). */
  today: string;
}

/**
 * Какой опрос показать этому игроку сейчас. null — никакой.
 *
 * Порядок неслучаен: первый опрос главнее. Если человек за три дня так и не ответил на первый
 * вопрос, спрашивать его про «вернётесь ли завтра» рано — он до этого «завтра» ещё не дошёл.
 */
export function nextSurvey(state: SurveyState): SurveyKind | null {
  if (!state.hasSession) return null;
  if (!state.answered.survey_first_session) return "survey_first_session";
  if (state.answered.survey_day3) return null;
  return daysBetweenDays(state.registeredDay, state.today) >= DAY3_AFTER_DAYS ? "survey_day3" : null;
}

/** Строка ответа в том виде, в каком она приходит из базы. */
export interface FeedbackRecord {
  kind: string;
  stars: number | null;
  answers: Record<string, AnswerValue>;
  comment: string | null;
  createdAt: string;
}

export interface ChoiceTally {
  value: string;
  count: number;
}

export interface SurveySummary {
  kind: SurveyKind;
  answers: number;
  /** Средняя оценка по пятибалльной шкале, 0..5. null — оценок нет. */
  averageStars: number | null;
  /** Сколько раз поставили 1, 2, 3, 4, 5 звёзд. Индекс 0 — одна звезда. */
  stars: number[];
  /** Распределение вариантов по каждому вопросу с выбором. */
  choices: Record<string, ChoiceTally[]>;
  /** Среднее по вопросам со шкалой. */
  scales: Record<string, number | null>;
  /** Доля ответов, где игрок написал текст, 0..1. */
  commentRate: number;
}

export interface FeedbackSummary {
  total: number;
  byKind: Record<FeedbackKind, number>;
  surveys: SurveySummary[];
  reports: {
    count: number;
    /** Распределение по виду проблемы; жалобы без выбора попадают в "unspecified". */
    problems: ChoiceTally[];
    /** Последние жалобы: их читают глазами, поэтому они идут в сводку целиком. */
    latest: FeedbackRecord[];
  };
}

function round(value: number, digits = 2): number {
  const factor = 10 ** digits;
  return Math.round(value * factor) / factor;
}

function summarizeSurvey(kind: SurveyKind, rows: FeedbackRecord[]): SurveySummary {
  const definition = SURVEYS[kind];
  const stars = [0, 0, 0, 0, 0];
  let starSum = 0;
  let starCount = 0;
  const choiceCounts: Record<string, Map<string, number>> = {};
  const scaleSums: Record<string, { sum: number; count: number }> = {};

  for (const question of definition.questions) {
    if (question.type === "choice") choiceCounts[question.key] = new Map();
    else scaleSums[question.key] = { sum: 0, count: 0 };
  }

  for (const row of rows) {
    if (typeof row.stars === "number" && row.stars >= MIN_STARS && row.stars <= MAX_STARS) {
      stars[row.stars - 1] += 1;
      starSum += row.stars;
      starCount += 1;
    }
    for (const question of definition.questions) {
      const value = row.answers[question.key];
      if (value === undefined) continue;
      if (question.type === "scale" && typeof value === "number") {
        scaleSums[question.key].sum += value;
        scaleSums[question.key].count += 1;
      } else if (question.type === "choice" && typeof value === "string") {
        const map = choiceCounts[question.key];
        map.set(value, (map.get(value) ?? 0) + 1);
      }
    }
  }

  const choices: Record<string, ChoiceTally[]> = {};
  for (const question of definition.questions) {
    if (question.type !== "choice") continue;
    const map = choiceCounts[question.key];
    // Порядок вариантов берём из описания вопроса, чтобы в отчёте он не прыгал от запуска к запуску.
    choices[question.key] = (question.options ?? []).map((option) => ({
      value: option.value,
      count: map.get(option.value) ?? 0,
    }));
  }

  const scales: Record<string, number | null> = {};
  for (const question of definition.questions) {
    if (question.type !== "scale") continue;
    const { sum, count } = scaleSums[question.key];
    scales[question.key] = count > 0 ? round(sum / count) : null;
  }

  return {
    kind,
    answers: rows.length,
    averageStars: starCount > 0 ? round(starSum / starCount) : null,
    stars,
    choices,
    scales,
    commentRate: rows.length > 0 ? round(rows.filter((r) => (r.comment ?? "").trim().length > 0).length / rows.length) : 0,
  };
}

/**
 * Сводка по ответам закрытого теста. Считается в памяти, а не запросом: тест — это 50–100 человек,
 * и на таких объёмах читать строки проще и честнее, чем держать пять агрегатных SQL-запросов.
 */
export function summarizeFeedback(rows: FeedbackRecord[]): FeedbackSummary {
  const byKind: Record<FeedbackKind, number> = {
    survey_first_session: 0,
    survey_day3: 0,
    report: 0,
  };
  const surveyRows: Record<SurveyKind, FeedbackRecord[]> = {
    survey_first_session: [],
    survey_day3: [],
  };
  const reportRows: FeedbackRecord[] = [];

  for (const row of rows) {
    if (!isFeedbackKind(row.kind)) continue;
    byKind[row.kind] += 1;
    if (isSurveyKind(row.kind)) surveyRows[row.kind].push(row);
    else reportRows.push(row);
  }

  const problemCounts = new Map<string, number>();
  for (const row of reportRows) {
    const problem = typeof row.answers.problem === "string" ? row.answers.problem : "unspecified";
    problemCounts.set(problem, (problemCounts.get(problem) ?? 0) + 1);
  }
  const problems: ChoiceTally[] = REPORT_PROBLEMS.map((p) => ({
    value: p.value,
    count: problemCounts.get(p.value) ?? 0,
  }));
  const unspecified = problemCounts.get("unspecified") ?? 0;
  if (unspecified > 0) problems.push({ value: "unspecified", count: unspecified });

  // Свежие сверху: сводку читают сразу после дня теста, старые жалобы в конце.
  const latest = [...reportRows]
    .sort((a, b) => (a.createdAt < b.createdAt ? 1 : a.createdAt > b.createdAt ? -1 : 0))
    .slice(0, 50);

  // total считаем по известным видам: строки с чужим kind в базе быть не может, но если они
  // попадут (старая миграция, ручная правка), сводка не должна раздуваться.
  const total = SURVEY_KINDS.reduce((sum, kind) => sum + byKind[kind], 0) + byKind.report;

  return {
    total,
    byKind,
    surveys: SURVEY_KINDS.map((kind) => summarizeSurvey(kind, surveyRows[kind])),
    reports: { count: reportRows.length, problems, latest },
  };
}
