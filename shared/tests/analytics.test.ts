import { check } from "./check";
import { computeFunnel, isClientEvent, FUNNEL_STEPS } from "../src/analytics";

const close = (a: number, b: number) => Math.abs(a - b) < 1e-9;

{
  const rows = computeFunnel({ registered: 10, island_chosen: 8, first_building: 4 });
  check("воронка: порядок шагов совпадает с FUNNEL_STEPS", rows.map((r) => r.step).join() === FUNNEL_STEPS.join());
  check("воронка: регистрация — 100% от старта", close(rows[0]!.fromStart, 1) && rows[0]!.fromPrevious === null);
  check("воронка: доля от предыдущего шага", close(rows[1]!.fromPrevious!, 0.8) && close(rows[1]!.fromStart, 0.8));
  check("воронка: шаг без игроков даёт 0, а не NaN", rows[3]!.users === 0 && rows[3]!.fromPrevious === 0 && rows[3]!.fromStart === 0);
  check("воронка: шаг после пустого не даёт NaN", Number.isFinite(rows[5]!.fromStart) && rows[5]!.fromPrevious === 0);
}

{
  const rows = computeFunnel({});
  check("воронка без регистраций: все доли нулевые", rows.every((r) => r.fromStart === 0 && r.users === 0));
}

{
  const rows = computeFunnel({ registered: 5, returned_next_day: 2 });
  const ret = rows.find((r) => r.step === "returned_next_day");
  check("воронка: возврат считается отдельным шагом", ret?.users === 2 && close(ret.fromStart, 0.4));
}

check("клиентское событие: session_start допустимо", isClientEvent("session_start"));
check("клиентское событие: exit допустимо", isClientEvent("exit"));
check("клиентское событие: серверное имя отклоняется", !isClientEvent("registered"));
check("клиентское событие: произвольная строка отклоняется", !isClientEvent("drop table"));
check("клиентское событие: не строка отклоняется", !isClientEvent(42));
