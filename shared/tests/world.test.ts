import { describe, it, expect } from "vitest";
import {
  DEFAULT_WORLD_SEED,
  ISLAND_KINDS,
  MIN_ISLAND_GAP,
  MIN_ISLAND_RADIUS,
  NEUTRAL_ISLAND_COUNT,
  PLAYER_ISLAND_GAP,
  PLAYER_ISLAND_RADIUS,
  WORLD_CHUNK,
  WORLD_CHUNKS,
  WORLD_EDGE,
  WORLD_SIZE,
  chunkBuckets,
  chunkOf,
  chunkRect,
  clampRect,
  findPlayerSpot,
  generateNeutralIslands,
  hashString,
  inWorld,
  islandsInRect,
  mulberry32,
  worldIslandRadius,
  worldRect,
  type Footprint,
} from "../src/world";

/*
 * Карта мира (этап 2.1). Проверяем то, на чём держится вся дальнейшая навигация:
 * — карта детерминирована: один seed — одна и та же расстановка у сервера и клиента;
 * — 50 нейтралов помещаются в мир, не выходят за край и не слипаются (флоту нужен проход);
 * — у островов есть вид, запас ресурсов и опасность в понятных пределах;
 * — выборки по окну и чанку возвращают ровно то, что видно, а не всё подряд;
 * — место игрока ищется в свободной зоне и не наезжает на существующие острова.
 */

const world = generateNeutralIslands(DEFAULT_WORLD_SEED);

const pairGap = (a: { x: number; y: number; r: number }, b: { x: number; y: number; r: number }) =>
  Math.hypot(a.x - b.x, a.y - b.y) - a.r - b.r;

describe("мир: размеры и сетка", () => {
  it("мир 200×200 клеток и 25×25 чанков по 8 клеток", () => {
    expect(WORLD_SIZE).toBe(200);
    expect(WORLD_CHUNK).toBe(8);
    expect(WORLD_CHUNKS).toBe(25);
    expect(WORLD_SIZE).toBe(WORLD_CHUNK * WORLD_CHUNKS);
  });

  it("чанк точки считается по клетке, а не по острову", () => {
    expect(chunkOf(0, 0)).toEqual({ cx: 0, cy: 0 });
    expect(chunkOf(7, 7)).toEqual({ cx: 0, cy: 0 });
    expect(chunkOf(8, 9)).toEqual({ cx: 1, cy: 1 });
    expect(chunkOf(WORLD_SIZE, WORLD_SIZE)).toEqual({ cx: WORLD_CHUNKS - 1, cy: WORLD_CHUNKS - 1 });
    expect(chunkOf(-5, -5)).toEqual({ cx: 0, cy: 0 });
  });

  it("прямоугольник чанка — ровно 8×8 клеток", () => {
    expect(chunkRect(3, 4)).toEqual({ x0: 24, y0: 32, x1: 32, y1: 40 });
  });

  it("прямоугольник окна клампится по миру и по порядку границ", () => {
    expect(clampRect({ x0: -40, y0: 10, x1: 5000, y1: 20 })).toEqual({ x0: 0, y0: 10, x1: WORLD_SIZE, y1: 20 });
    // Перепутанные границы не должны давать пустой прямоугольник: карта просто покажет окно.
    expect(clampRect({ x0: 60, y0: 70, x1: 40, y1: 50 })).toEqual({ x0: 40, y0: 50, x1: 60, y1: 70 });
  });

  it("точка мира проверяется по границам", () => {
    expect(inWorld(0, 0)).toBe(true);
    expect(inWorld(WORLD_SIZE, WORLD_SIZE)).toBe(true);
    expect(inWorld(-1, 50)).toBe(false);
    expect(inWorld(50, WORLD_SIZE + 1)).toBe(false);
  });
});

describe("генератор случайных чисел", () => {
  it("один seed — одна последовательность", () => {
    const a = mulberry32(12345);
    const b = mulberry32(12345);
    for (let i = 0; i < 32; i++) expect(a()).toBe(b());
  });

  it("разные seed расходятся", () => {
    const a = mulberry32(1);
    const b = mulberry32(2);
    expect(a()).not.toBe(b());
  });

  it("значения лежат в [0, 1)", () => {
    const rnd = mulberry32(hashString("бухта"));
    for (let i = 0; i < 500; i++) {
      const v = rnd();
      expect(v).toBeGreaterThanOrEqual(0);
      expect(v).toBeLessThan(1);
    }
  });
});

describe("нейтральные острова", () => {
  it("ровно 50 островов", () => {
    expect(world).toHaveLength(NEUTRAL_ISLAND_COUNT);
  });

  it("генерация детерминирована", () => {
    expect(generateNeutralIslands(DEFAULT_WORLD_SEED)).toEqual(world);
  });

  it("другой seed даёт другую карту, но тоже полную", () => {
    const other = generateNeutralIslands(777);
    expect(other).toHaveLength(NEUTRAL_ISLAND_COUNT);
    expect(other).not.toEqual(world);
  });

  it("идентификаторы и имена уникальны", () => {
    expect(new Set(world.map((i) => i.id)).size).toBe(world.length);
    expect(new Set(world.map((i) => i.name)).size).toBe(world.length);
  });

  it("острова не выходят за край мира", () => {
    for (const island of world) {
      expect(island.x - island.r).toBeGreaterThanOrEqual(WORLD_EDGE - 1);
      expect(island.y - island.r).toBeGreaterThanOrEqual(WORLD_EDGE - 1);
      expect(island.x + island.r).toBeLessThanOrEqual(WORLD_SIZE - WORLD_EDGE + 1);
      expect(island.y + island.r).toBeLessThanOrEqual(WORLD_SIZE - WORLD_EDGE + 1);
    }
  });

  it("между островами остаётся просвет не меньше MIN_ISLAND_GAP", () => {
    let minGap = Infinity;
    for (let i = 0; i < world.length; i++) {
      for (let j = i + 1; j < world.length; j++) minGap = Math.min(minGap, pairGap(world[i], world[j]));
    }
    expect(minGap).toBeGreaterThanOrEqual(MIN_ISLAND_GAP - 1);
  });

  it("радиусы в разумных пределах, есть крупные и мелкие", () => {
    const radii = world.map((i) => i.r);
    for (const r of radii) {
      expect(r).toBeGreaterThanOrEqual(MIN_ISLAND_RADIUS);
      expect(r).toBeLessThanOrEqual(12);
    }
    expect(Math.max(...radii) - Math.min(...radii)).toBeGreaterThanOrEqual(3);
  });

  it("встречаются все виды островов", () => {
    const seen = new Set(world.map((i) => i.kind));
    for (const kind of ISLAND_KINDS) expect(seen.has(kind)).toBe(true);
  });

  it("опасность в пределах 1–5 и не одинаковая у всех", () => {
    const dangers = new Set(world.map((i) => i.danger));
    for (const island of world) {
      expect(island.danger).toBeGreaterThanOrEqual(1);
      expect(island.danger).toBeLessThanOrEqual(5);
      expect(Number.isInteger(island.danger)).toBe(true);
    }
    expect(dangers.size).toBeGreaterThan(1);
  });

  it("запас ресурсов положителен и зависит от вида", () => {
    for (const island of world) {
      const total =
        island.resources.wood + island.resources.cloth + island.resources.metal + island.resources.provisions;
      expect(total).toBeGreaterThan(200);
      for (const value of Object.values(island.resources)) {
        expect(value).toBeGreaterThanOrEqual(0);
        expect(Number.isInteger(value)).toBe(true);
      }
    }
    // Рудный остров металла даёт больше, чем дерева; лесной — наоборот.
    const ore = world.find((i) => i.kind === "ore")!;
    const forest = world.find((i) => i.kind === "forest")!;
    expect(ore.resources.metal).toBeGreaterThan(ore.resources.wood);
    expect(forest.resources.wood).toBeGreaterThan(forest.resources.metal);
  });
});

describe("формы островов для отрисовки", () => {
  it("радиус берега положителен по всему кругу и соразмерен острову", () => {
    for (const island of world.slice(0, 10)) {
      let max = 0;
      for (let i = 0; i < 64; i++) {
        const r = worldIslandRadius(island, (i / 64) * Math.PI * 2 - Math.PI);
        expect(r).toBeGreaterThan(0);
        max = Math.max(max, r);
      }
      // Силуэт не должен отличаться от радиуса острова больше чем в полтора раза.
      expect(max).toBeLessThan(island.r * 1.5);
    }
  });
});

describe("выборки по карте", () => {
  it("полный мир возвращает все острова", () => {
    expect(islandsInRect(world, worldRect())).toHaveLength(world.length);
  });

  it("маленькое окно возвращает только то, что в него попадает", () => {
    const island = world[0];
    const small = { x0: island.x - 1, y0: island.y - 1, x1: island.x + 1, y1: island.y + 1 };
    const found = islandsInRect(world, small);
    expect(found.map((i) => i.id)).toContain(island.id);
    for (const item of found) {
      expect(Math.hypot(item.x - island.x, item.y - island.y)).toBeLessThanOrEqual(item.r + island.r + 2);
    }
  });

  it("остров, который торчит за границу окна, всё равно возвращается", () => {
    const island = world[0];
    // Окно задевает только край острова.
    const edge = { x0: island.x + island.r - 1, y0: island.y, x1: island.x + island.r + 1, y1: island.y + 1 };
    expect(islandsInRect(world, edge).map((i) => i.id)).toContain(island.id);
  });

  it("раскладка по чанкам покрывает выборку и не выходит за сетку", () => {
    const buckets = chunkBuckets(world);
    const seen = new Set<string>();
    for (const [key, list] of buckets) {
      const [cx, cy] = key.split(",").map(Number);
      expect(cx).toBeGreaterThanOrEqual(0);
      expect(cy).toBeGreaterThanOrEqual(0);
      expect(cx).toBeLessThan(WORLD_CHUNKS);
      expect(cy).toBeLessThan(WORLD_CHUNKS);
      for (const island of list) seen.add(island.id);
      // Всё, что реально видно в чанке, обязано быть в его корзине: корзина — надмножество выборки.
      const visible = islandsInRect(world, chunkRect(cx, cy));
      for (const island of visible) expect(list).toContain(island);
    }
    expect(seen.size).toBe(world.length);
  });
});

describe("место для острова игрока", () => {
  it("находится в свободной зоне и не наезжает на острова", () => {
    const spot = findPlayerSpot(DEFAULT_WORLD_SEED, world);
    expect(spot).not.toBeNull();
    const { x, y } = spot!;
    expect(inWorld(x, y)).toBe(true);
    expect(x - PLAYER_ISLAND_RADIUS).toBeGreaterThanOrEqual(WORLD_EDGE - 1);
    expect(y - PLAYER_ISLAND_RADIUS).toBeGreaterThanOrEqual(WORLD_EDGE - 1);
    for (const island of world) {
      const gap = Math.hypot(island.x - x, island.y - y) - island.r - PLAYER_ISLAND_RADIUS;
      // Плотный архипелаг: место ищется с максимально возможным просветом, но не меньше двух клеток.
      expect(gap).toBeGreaterThanOrEqual(2);
    }
  });

  it("на пустой карте место берётся с желаемым просветом", () => {
    const spot = findPlayerSpot(DEFAULT_WORLD_SEED, [], hashString("lonely"))!;
    const center = Math.hypot(spot.x - WORLD_SIZE / 2, spot.y - WORLD_SIZE / 2);
    // Свободный мир — значит остров встаёт рядом с центром, а не жмётся к краю.
    expect(center).toBeLessThan(PLAYER_ISLAND_GAP + 12);
  });

  it("детерминировано для игрока и расходится у разных игроков", () => {
    const saltA = hashString("user-a");
    const saltB = hashString("user-b");
    expect(findPlayerSpot(DEFAULT_WORLD_SEED, world, saltA)).toEqual(findPlayerSpot(DEFAULT_WORLD_SEED, world, saltA));
    expect(findPlayerSpot(DEFAULT_WORLD_SEED, world, saltA)).not.toEqual(
      findPlayerSpot(DEFAULT_WORLD_SEED, world, saltB),
    );
  });

  it("второй игрок не встаёт на место первого", () => {
    const first = findPlayerSpot(DEFAULT_WORLD_SEED, world, hashString("user-a"))!;
    const occupied = [...world, { x: first.x, y: first.y, r: PLAYER_ISLAND_RADIUS }];
    const second = findPlayerSpot(DEFAULT_WORLD_SEED, occupied, hashString("user-b"))!;
    expect(Math.hypot(second.x - first.x, second.y - first.y)).toBeGreaterThanOrEqual(
      PLAYER_ISLAND_RADIUS * 2 + 2,
    );
  });

  it("при плотной карте место всё равно находится", () => {
    const occupied: Footprint[] = [...world];
    for (let i = 0; i < 20; i++) {
      const spot = findPlayerSpot(DEFAULT_WORLD_SEED, occupied, i * 7919);
      expect(spot).not.toBeNull();
      occupied.push({ x: spot!.x, y: spot!.y, r: PLAYER_ISLAND_RADIUS });
    }
    expect(new Set(occupied.map((p) => `${p.x},${p.y}`)).size).toBe(occupied.length);
  });
});
