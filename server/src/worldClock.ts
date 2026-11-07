import { eq } from "drizzle-orm";
import type { Db } from "./db";
import { worldClock } from "./schema";
import { advanceClock } from "@buhta/shared/gametime";

/** Состояние часов, которое получает клиент. */
export interface WorldTime {
  /** Игровые часы 0–24. */
  hours: number;
  /** Номер игрового дня с начала мира. */
  days: number;
  /** Часы с начала мира — нужны для фазы луны. */
  worldHours: number;
  /** Скорость хода времени. 0 — стоп. */
  speed: number;
}

/**
 * Часы считаются от момента старта, а не хранятся как «текущие».
 * Поэтому они идут сами, и перезапуск клиента их не сбрасывает.
 * Скорость меняется только через setSpeed: при смене пересчитываем
 * стартовую точку, чтобы время не прыгнуло.
 */
export function computeWorldTime(row: { startedAt: Date; startHours: number; speed: number }, now: Date): WorldTime {
  const realMs = Math.max(0, now.getTime() - row.startedAt.getTime());
  const advanced = advanceClock(row.startHours, 0, realMs, row.speed);
  const hours = advanced.hours;
  const days = advanced.days;
  return { hours, days, worldHours: days * 24 + hours, speed: row.speed };
}

export function createWorldClock(db: Db) {
  async function load() {
    const [row] = await db.select().from(worldClock).where(eq(worldClock.id, 1)).limit(1);
    if (!row) throw new Error("world_clock is not initialised");
    return row;
  }

  return {
    async now(): Promise<WorldTime> {
      const row = await load();
      return computeWorldTime(
        { startedAt: row.startedAt, startHours: row.startHours, speed: row.speed },
        new Date(),
      );
    },

    /**
     * Сменить скорость. Перед сменой фиксируем текущие часы как новую точку
     * старта: иначе вся прошедшая часть пересчиталась бы по новой скорости.
     */
    async setSpeed(speed: number): Promise<WorldTime> {
      const row = await load();
      const current = computeWorldTime(
        { startedAt: row.startedAt, startHours: row.startHours, speed: row.speed },
        new Date(),
      );
      const now = new Date();
      // Сохраняем часы ОТ НАЧАЛА МИРА, а не часы суток: иначе номер дня
      // сбрасывался на нулевой при каждой смене скорости.
      await db
        .update(worldClock)
        .set({ startedAt: now, startHours: current.days * 24 + current.hours, speed })
        .where(eq(worldClock.id, 1));
      return { ...current, speed };
    },

    /** Перемотать на конкретные часы суток (0–24). Дни не трогаем. */
    async setHours(hours: number): Promise<WorldTime> {
      const row = await load();
      const current = computeWorldTime(
        { startedAt: row.startedAt, startHours: row.startHours, speed: row.speed },
        new Date(),
      );
      const h = ((hours % 24) + 24) % 24;
      const now = new Date();
      await db
        .update(worldClock)
        .set({ startedAt: now, startHours: current.days * 24 + h, speed: row.speed })
        .where(eq(worldClock.id, 1));
      return { hours: h, days: current.days, worldHours: current.days * 24 + h, speed: row.speed };
    },
  };
}

export type WorldClock = ReturnType<typeof createWorldClock>;
