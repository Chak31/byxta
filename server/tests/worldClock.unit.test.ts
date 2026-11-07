import { describe, expect, it } from "vitest";
import { advanceClock, GAME_HOURS_PER_REAL_SECOND } from "@buhta/shared/gametime";
import { computeWorldTime } from "../src/worldClock";

/**
 * Расчёт мирового времени — чистая функция, движок ей не нужен.
 *
 * Именно здесь сидел баг: setSpeed сохранял часы суток вместо часов от
 * начала мира, и номер дня сбрасывался при каждой смене скорости.
 *
 * Игровые сутки длятся 5 реальных часов, то есть 18000 реальных секунд:
 * один игровой час — 750 секунд.
 */

const START = new Date("2026-01-01T00:00:00Z");

/** Секунд реального времени на один игровой час. */
const SECONDS_PER_GAME_HOUR = 1 / GAME_HOURS_PER_REAL_SECOND;

/** Сдвинуть точку отсчёта на заданное число реальных секунд. */
function atRealSeconds(seconds: number): Date {
  return new Date(START.getTime() + seconds * 1000);
}

/** Сколько реальных секунд длится заданное число игровых часов. */
function realSecondsFor(gameHours: number): number {
  return gameHours * SECONDS_PER_GAME_HOUR;
}

describe("шаг времени", () => {
  it("игровые сутки длятся 18000 реальных секунд", () => {
    expect(SECONDS_PER_GAME_HOUR).toBeCloseTo(750, 6);
    expect(realSecondsFor(24)).toBeCloseTo(18000, 6);
  });
});

describe("computeWorldTime", () => {
  it("в момент старта возвращает стартовые часы и нулевой день", () => {
    const t = computeWorldTime({ startedAt: START, startHours: 12, speed: 1 }, START);
    expect(t.hours).toBe(12);
    expect(t.days).toBe(0);
    expect(t.worldHours).toBe(12);
    expect(t.speed).toBe(1);
  });

  it("часы идут сами, без запросов от клиента", () => {
    const t = computeWorldTime({ startedAt: START, startHours: 0, speed: 1 }, atRealSeconds(realSecondsFor(12)));
    expect(t.hours).toBeCloseTo(12, 6);
    expect(t.days).toBe(0);
  });

  it("переход через полночь увеличивает номер дня, а часы остаются в 0-24", () => {
    const t = computeWorldTime({ startedAt: START, startHours: 0, speed: 1 }, atRealSeconds(realSecondsFor(24)));
    expect(t.hours).toBeCloseTo(0, 6);
    expect(t.days).toBe(1);
    expect(t.worldHours).toBeCloseTo(24, 6);
  });

  it("скорость умножает ход времени", () => {
    const seconds = realSecondsFor(6);
    const slow = computeWorldTime({ startedAt: START, startHours: 0, speed: 1 }, atRealSeconds(seconds));
    const fast = computeWorldTime({ startedAt: START, startHours: 0, speed: 60 }, atRealSeconds(seconds));
    expect(fast.worldHours).toBeCloseTo(slow.worldHours * 60, 6);
  });

  it("при нулевой скорости время стоит", () => {
    const t = computeWorldTime({ startedAt: START, startHours: 7, speed: 0 }, atRealSeconds(100_000));
    expect(t.hours).toBe(7);
    expect(t.days).toBe(0);
    expect(t.speed).toBe(0);
  });

  it("часы от начала мира включают прошедшие дни", () => {
    // Старт в 18:00 плюс трое полных суток.
    const t = computeWorldTime(
      { startedAt: START, startHours: 18, speed: 1 },
      atRealSeconds(realSecondsFor(24 * 3)),
    );
    expect(t.days).toBe(3);
    expect(t.worldHours).toBeCloseTo(3 * 24 + 18, 6);
  });

  it("отрицательное прошедшее время не откатывает часы назад", () => {
    // Часы сервера ушли назад: реальное время отрицательное.
    const t = computeWorldTime({ startedAt: START, startHours: 9, speed: 1 }, new Date(START.getTime() - 60_000));
    expect(t.hours).toBe(9);
    expect(t.days).toBe(0);
  });

  it("стартовые часы больше суток раскладываются на дни", () => {
    // Так хранит setSpeed: часы от начала мира, а не часы суток.
    const t = computeWorldTime({ startedAt: START, startHours: 5 * 24 + 6, speed: 0 }, START);
    expect(t.days).toBe(5);
    expect(t.hours).toBeCloseTo(6, 6);
    expect(t.worldHours).toBeCloseTo(5 * 24 + 6, 6);
  });

  it("смена скорости не сбрасывает номер дня", () => {
    // Прошло двое суток и 6 часов — это 54 игровых часа от начала мира.
    const passed = realSecondsFor(54);
    const before = computeWorldTime({ startedAt: START, startHours: 0, speed: 1 }, atRealSeconds(passed));
    expect(before.days).toBe(2);
    expect(before.hours).toBeCloseTo(6, 6);

    // setSpeed фиксирует текущее положение как новую точку старта и хранит
    // часы от начала мира. Дни при этом не должны обнулиться.
    const after = computeWorldTime(
      { startedAt: atRealSeconds(passed), startHours: before.days * 24 + before.hours, speed: 60 },
      atRealSeconds(passed),
    );
    expect(after.days).toBe(2);
    expect(after.hours).toBeCloseTo(6, 6);
    expect(after.speed).toBe(60);
  });
});

describe("advanceClock", () => {
  it("возвращает часы внутри суток и число полных дней", () => {
    expect(advanceClock(0, 0, 18000 * 1000, 1)).toEqual({ hours: 0, days: 1 });
  });

  it("дни считаются отдельным счётчиком, а не сбрасываются", () => {
    const step = advanceClock(12, 4, 18000 * 1000, 1);
    expect(step.days).toBe(5);
    expect(step.hours).toBeCloseTo(12, 6);
  });
});
