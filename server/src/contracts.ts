/**
 * Контракты (этап 1.7): проверка выполнения и выдача награды.
 *
 * Правила, на которых всё держится:
 * 1. Контракт не «принимают» — он просто есть. Выполнение считается по состоянию мира
 *    (постройки, корабли), а не по отдельному флагу, который может разойтись с миром.
 * 2. Награда выдаётся ровно один раз: UPDATE ... WHERE claimed_at IS NULL. Даже если
 *    клиент пришлёт два запроса подряд, второй ничего не получит и получит 409.
 * 3. Ресурсы меняет только сервер и только здесь: уйти в минус награда не может,
 *    потому что она всегда прибавление.
 */

import { and, eq, isNull, sql } from "drizzle-orm";
import {
  STARTER_CONTRACTS,
  contractDefOf,
  type ContractKind,
} from "@buhta/shared/contracts";
import type { Resource } from "@buhta/shared/buildingKinds";
import type { Db } from "./db";
import { trackEvent } from "./analytics";
import { buildings, contracts, resources, shipBuilds, ships, users } from "./schema";

export class ContractError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
  ) {
    super(code);
  }
}

export interface ContractView {
  kind: ContractKind;
  title: string;
  about: string;
  goal: string;
  reward: Partial<Record<Resource, number>>;
  /** Условие выполнено сейчас. */
  done: boolean;
  /** Награду уже забрали. */
  claimed: boolean;
  /** Можно нажать «Забрать»: выполнено и ещё не забрано. */
  claimable: boolean;
}

export interface ContractsState {
  contracts: ContractView[];
  /** Заглушка ежедневного поручения: задание появится вместе с рейсами. */
  daily: { title: string; about: string; lockedReason: string };
}

/** Что уже сделано игроком: постройки по видам, корабли, активный заказ на верфи. */
interface Progress {
  builtKinds: Set<string>;
  shipIds: string[];
  hasShipBuild: boolean;
  starterShipId: string | null;
}

export function createContractService(db: Db) {
  /** Строки контрактов создаются при первом обращении: старые аккаунты тоже получают их. */
  async function ensureRows(userId: string): Promise<void> {
    await db
      .insert(contracts)
      .values(STARTER_CONTRACTS.map((c) => ({ userId, kind: c.kind })))
      .onConflictDoNothing();
  }

  async function progressOf(userId: string): Promise<Progress> {
    const [kinds, shipRows, buildRows, userRow] = await Promise.all([
      db.select({ kind: buildings.kind }).from(buildings).where(eq(buildings.userId, userId)),
      db.select({ id: ships.id }).from(ships).where(eq(ships.userId, userId)),
      db.select({ id: shipBuilds.id }).from(shipBuilds).where(eq(shipBuilds.userId, userId)).limit(1),
      db.select({ starterShipId: users.starterShipId }).from(users).where(eq(users.id, userId)).limit(1),
    ]);
    return {
      builtKinds: new Set(kinds.map((k) => k.kind)),
      shipIds: shipRows.map((s) => s.id),
      hasShipBuild: buildRows.length > 0,
      starterShipId: userRow[0]?.starterShipId ?? null,
    };
  }

  function isDone(kind: ContractKind, p: Progress): boolean {
    switch (kind) {
      case "warehouse":
        return p.builtKinds.has("warehouse");
      case "shipyard":
        return p.builtKinds.has("shipyard");
      case "first_ship":
        // Подаренный шлюп не считается: контракт про свой, построенный заказ.
        return p.hasShipBuild || p.shipIds.some((id) => id !== p.starterShipId);
    }
  }

  return {
    async state(userId: string): Promise<ContractsState> {
      await ensureRows(userId);
      const [p, rows] = await Promise.all([
        progressOf(userId),
        db.select({ kind: contracts.kind, claimedAt: contracts.claimedAt }).from(contracts).where(eq(contracts.userId, userId)),
      ]);
      const claimed = new Set(rows.filter((r) => r.claimedAt !== null).map((r) => r.kind));

      return {
        contracts: STARTER_CONTRACTS.map((def) => {
          const done = isDone(def.kind, p);
          const isClaimed = claimed.has(def.kind);
          return {
            kind: def.kind,
            title: def.title,
            about: def.about,
            goal: def.goal,
            reward: def.reward,
            done,
            claimed: isClaimed,
            claimable: done && !isClaimed,
          };
        }),
        daily: {
          title: "Ежедневное поручение",
          about: "Одно дело в день, награда каждый раз новая.",
          lockedReason: "Откроется вместе с рейсами",
        },
      };
    },

    /** Забрать награду. Возвращает ресурсы после начисления — клиенту не нужно пересчитывать. */
    async claim(userId: string, kind: string): Promise<{ resources: Record<string, number>; kind: ContractKind }> {
      const def = contractDefOf(kind);
      if (!def) throw new ContractError(400, "unknown_contract");

      // Строку контракта создаёт чтение вкладки, но полагаться на это нельзя: игрок может
      // нажать «Забрать» с уже открытой страницы, ни разу не перезагрузив список.
      await ensureRows(userId);

      const [row] = await db
        .select({ claimedAt: contracts.claimedAt })
        .from(contracts)
        .where(and(eq(contracts.userId, userId), eq(contracts.kind, def.kind)))
        .limit(1);
      if (!row) throw new ContractError(404, "contract_not_found");
      if (row.claimedAt !== null) throw new ContractError(409, "already_claimed");

      const p = await progressOf(userId);
      if (!isDone(def.kind, p)) throw new ContractError(409, "not_done");

      await db.transaction(async (tx) => {
        // Отметку ставим условным UPDATE: если параллельный запрос успел раньше,
        // здесь вернётся пустой список, и награду второй раз никто не получит.
        const marked = await tx
          .update(contracts)
          .set({ claimedAt: new Date() })
          .where(and(eq(contracts.userId, userId), eq(contracts.kind, def.kind), isNull(contracts.claimedAt)))
          .returning({ kind: contracts.kind });
        if (marked.length === 0) throw new ContractError(409, "already_claimed");

        const patch: Record<string, unknown> = {};
        for (const [key, amount] of Object.entries(def.reward)) {
          if (!amount) continue;
          patch[key] = sql`${resources[key as Resource]} + ${amount}`;
        }
        if (Object.keys(patch).length > 0) {
          await tx.update(resources).set(patch).where(eq(resources.userId, userId));
        }
      });

      await trackEvent(db, userId, "contract_completed");
      const [res] = await db.select().from(resources).where(eq(resources.userId, userId)).limit(1);
      return {
        kind: def.kind,
        resources: {
          wood: res?.wood ?? 0,
          cloth: res?.cloth ?? 0,
          metal: res?.metal ?? 0,
          provisions: res?.provisions ?? 0,
          gold: res?.gold ?? 0,
          dubloons: res?.dubloons ?? 0,
        },
      };
    },
  };
}

export type ContractService = ReturnType<typeof createContractService>;
