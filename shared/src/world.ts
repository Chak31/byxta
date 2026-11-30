/**
 * Карта мира (этап 2.1): общий для клиента и сервера мир 200×200 клеток, разбитый на чанки 8×8, с процедурной
 * расстановкой 50 нейтральных островов и поиском свободного места под остров игрока.
 *
 * Зачем отдельный модуль. Острова нейтралей не хранятся в базе: они целиком выводятся из seed мира, и сервер
 * с клиентом обязаны получить один и тот же результат. Поэтому генерация детерминированная (mulberry32) и живёт
 * в shared, а база хранит только то, что нельзя вывести из seed — координаты островов игроков.
 *
 * Что важно помнить при правках:
 * — любое изменение алгоритма или констант сдвигает всю карту для уже существующих игроков; для таких правок
 *   нужен новый seed мира, а не тихая замена генератора;
 * — координаты — центры островов в клетках, (0, 0) — левый верхний угол мира;
 * — радиус острова в клетках, а не в доле мира: расстояния на карте считаются в клетках.
 */

import { ISLANDS, islandRadius, type IslandSpec } from "./island";

/** Сторона мира в клетках. */
export const WORLD_SIZE = 200;
/** Сторона чанка в клетках: мир делится на 25×25 чанков. */
export const WORLD_CHUNK = 8;
/** Чанков по каждой оси. */
export const WORLD_CHUNKS = WORLD_SIZE / WORLD_CHUNK;
/** Сколько нейтральных островов расставляет генератор. */
export const NEUTRAL_ISLAND_COUNT = 50;
/** Seed мира по умолчанию. Меняется конфигом сервера (WORLD_SEED) и попадает в ответ карты. */
export const DEFAULT_WORLD_SEED = 0x5eed;
/** Минимальный просвет между краями двух островов, в клетках: чтобы между ними проходил флот. */
export const MIN_ISLAND_GAP = 6;
/** Потолок радиуса нейтрального острова. */
export const MAX_ISLAND_RADIUS = 9;
/** Пол радиуса: мельче остров не даёт берега под стройку и теряется на карте. */
export const MIN_ISLAND_RADIUS = 4;
/**
 * Шаг расстановки: минимальное расстояние между центрами нейтралов при генерации. Радиус каждого острова
 * подрезается под фактического соседа, поэтому пара «крупный рядом с крупным» не съедает просвет.
 */
export const NEUTRAL_SPACING = 20;
/** Желаемый просвет между островом игрока и соседями: столько нужно под причал и стройку. */
export const PLAYER_ISLAND_GAP = 14;
/**
 * Просветы, которые перебирает поиск места игрока: сначала просторный, потом всё теснее.
 * Архипелаг нейтралов плотный, и «идеальных» мест на всех не хватит — но остров игрока обязан встать
 * в любом случае, поэтому последний уровень — «лишь бы не наезжать».
 */
export const PLAYER_GAP_LEVELS: readonly number[] = [14, 12, 10, 8, 6, 4, 2];
/** Радиус острова игрока в мире, в клетках. */
export const PLAYER_ISLAND_RADIUS = 7;
/** Отступ от края мира: остров не должен упираться в границу карты. */
export const WORLD_EDGE = 6;

export const ISLAND_KINDS = ["rocky", "coral", "ore", "desert", "forest"] as const;
export type IslandKind = (typeof ISLAND_KINDS)[number];

/** Ресурсы, которые лежат на нейтральном острове. Золото — награда за контракт, а не запас на карте. */
export type StockResource = "wood" | "cloth" | "metal" | "provisions";
export const STOCK_RESOURCES: readonly StockResource[] = ["wood", "cloth", "metal", "provisions"];

/** Нейтральный остров мира. */
export interface WorldIsland {
  /** Устойчивый идентификатор: neutral-01 … neutral-50. В базу не пишется, выводится из порядка генерации. */
  readonly id: string;
  readonly name: string;
  readonly kind: IslandKind;
  /** Центр острова в клетках мира. */
  readonly x: number;
  readonly y: number;
  /** Радиус острова в клетках. */
  readonly r: number;
  /** Seed острова: из него строятся форма берега и запас ресурсов. */
  readonly seed: number;
  /** Уровень опасности 1–5: чем выше, тем злее пираты на подходах (этап 2.4). */
  readonly danger: number;
  /** Запас ресурсов на острове. */
  readonly resources: Readonly<Record<StockResource, number>>;
}

/** Остров игрока: то, что сервер достаёт из базы. */
export interface PlayerIsland {
  readonly userId: string;
  readonly nickname: string;
  readonly islandId: string | null;
  readonly x: number;
  readonly y: number;
  readonly r: number;
}

/** Прямоугольник мира в клетках. Границы включительно слева и сверху. */
export interface WorldRect {
  readonly x0: number;
  readonly y0: number;
  readonly x1: number;
  readonly y1: number;
}

export interface Spot {
  readonly x: number;
  readonly y: number;
}

/** Всё, что занимает место на карте: и нейтралы, и острова игроков. */
export interface Footprint {
  readonly x: number;
  readonly y: number;
  readonly r: number;
}

// ------------------------------------------------------------------ случайные числа

/**
 * Детерминированный генератор на 32 битах. Один и тот же seed всегда даёт одну и ту же
 * последовательность — на этом держится совпадение карты у сервера и клиента.
 */
export function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** FNV-1a: строка в 32-битное число. Нужна, чтобы у каждого игрока был свой детерминированный сдвиг. */
export function hashString(value: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < value.length; i++) {
    h ^= value.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return h >>> 0;
}

function pick<T>(rnd: () => number, items: readonly T[]): T {
  return items[Math.min(items.length - 1, Math.floor(rnd() * items.length))];
}

// ------------------------------------------------------------------ параметры видов

/** Радиусы островов по видам. Потолок общий — MAX_ISLAND_RADIUS: его держит расстановка. */
const KIND_RADIUS: Record<IslandKind, readonly [number, number]> = {
  rocky: [5, 9],
  coral: [4, 8],
  ore: [6, 9],
  desert: [5, 9],
  forest: [6, 9],
};

/** Доля вида при расстановке. Сумма = 1. */
const KIND_WEIGHT: Record<IslandKind, number> = {
  rocky: 0.22,
  coral: 0.2,
  ore: 0.2,
  desert: 0.16,
  forest: 0.22,
};

/** Из чего состоит запас острова каждого вида. Нормируется при генерации. */
const KIND_STOCK: Record<IslandKind, Partial<Record<StockResource, number>>> = {
  rocky: { metal: 0.5, provisions: 0.2, wood: 0.1, cloth: 0.05 },
  coral: { provisions: 0.6, cloth: 0.2, wood: 0.1, metal: 0.05 },
  ore: { metal: 0.7, provisions: 0.1, cloth: 0.05, wood: 0.05 },
  desert: { cloth: 0.45, metal: 0.2, provisions: 0.15, wood: 0.05 },
  forest: { wood: 0.6, provisions: 0.25, cloth: 0.1, metal: 0.05 },
};

/** Опасность по видам: дикий пустынный берег опаснее обжитого кораллового. */
const KIND_DANGER: Record<IslandKind, number> = {
  rocky: 1.1,
  coral: -0.4,
  ore: 0.4,
  desert: 0.9,
  forest: 0.2,
};

function pickKind(rnd: () => number): IslandKind {
  let roll = rnd();
  for (const kind of ISLAND_KINDS) {
    roll -= KIND_WEIGHT[kind];
    if (roll <= 0) return kind;
  }
  return ISLAND_KINDS[ISLAND_KINDS.length - 1];
}

// ------------------------------------------------------------------ имена

const NAME_ADJECTIVES = [
  "Тихий",
  "Солёный",
  "Красный",
  "Тёмный",
  "Зелёный",
  "Каменный",
  "Ветреный",
  "Забытый",
  "Золотой",
  "Сонный",
  "Дикий",
  "Дальний",
  "Медовый",
  "Синий",
  "Угрюмый",
  "Рыжий",
] as const;

const NAME_NOUNS = [
  "Утёс",
  "Риф",
  "Мыс",
  "Берег",
  "Хребет",
  "Залив",
  "Клин",
  "Остров",
  "Гребень",
  "Порог",
] as const;

const ROMAN = ["", " II", " III", " IV", " V", " VI"] as const;

function makeName(rnd: () => number, taken: Set<string>): string {
  const base = `${pick(rnd, NAME_ADJECTIVES)} ${pick(rnd, NAME_NOUNS)}`;
  if (!taken.has(base)) return base;
  for (const suffix of ROMAN) {
    if (!suffix) continue;
    const candidate = base + suffix;
    if (!taken.has(candidate)) return candidate;
  }
  return `${base} ${taken.size}`;
}

// ------------------------------------------------------------------ расстановка

function overlaps(x: number, y: number, r: number, others: readonly Footprint[], gap: number): boolean {
  for (const other of others) {
    // Сравнение по квадратам: корень на каждой паре при 50 островах не нужен.
    const dx = other.x - x;
    const dy = other.y - y;
    const limit = other.r + r + gap;
    if (dx * dx + dy * dy < limit * limit) return true;
  }
  return false;
}

function inBounds(x: number, y: number, r: number): boolean {
  const margin = r + WORLD_EDGE;
  return x >= margin && y >= margin && x <= WORLD_SIZE - margin && y <= WORLD_SIZE - margin;
}

/**
 * Расстановка точек по миру методом пуассоновского диска (Bridson): у любой пары точек расстояние не меньше
 * minDistance. Простая случайная «стрельба» с проверкой так не умеет — к концу она застревает, и последние
 * острова приходится впихивать с нарушением просвета. Здесь застревания нет: точка держится активной, пока
 * вокруг неё есть место.
 */
function poissonSpots(rnd: () => number, want: number, minDistance: number): Spot[] {
  // Ячейка вдвое меньше диска: тогда в одной ячейке гарантированно не больше одной точки,
  // и проверки соседей в радиусе двух ячеек достаточно.
  const cell = minDistance / 2;
  const cols = Math.ceil(WORLD_SIZE / cell) + 1;
  const grid = new Int32Array(cols * cols).fill(-1);
  const points: Spot[] = [];
  const active: number[] = [];
  const margin = MAX_ISLAND_RADIUS + WORLD_EDGE + 1;

  const cellOf = (v: number) => Math.max(0, Math.min(cols - 1, Math.floor(v / cell)));
  const fits = (x: number, y: number): boolean => {
    if (x < margin || y < margin || x > WORLD_SIZE - margin || y > WORLD_SIZE - margin) return false;
    const gx = cellOf(x);
    const gy = cellOf(y);
    for (let cy = Math.max(0, gy - 2); cy <= Math.min(cols - 1, gy + 2); cy++) {
      for (let cx = Math.max(0, gx - 2); cx <= Math.min(cols - 1, gx + 2); cx++) {
        const idx = grid[cy * cols + cx];
        if (idx < 0) continue;
        const p = points[idx];
        // Округление до клетки срезает доли — допускаем запас в одну клетку.
        if (Math.hypot(p.x - x, p.y - y) < minDistance - 1) return false;
      }
    }
    return true;
  };
  const push = (x: number, y: number) => {
    points.push({ x, y });
    active.push(points.length - 1);
    grid[cellOf(y) * cols + cellOf(x)] = points.length - 1;
  };

  for (let attempt = 0; attempt < 200 && points.length === 0; attempt++) {
    const x = Math.round(margin + rnd() * (WORLD_SIZE - margin * 2));
    const y = Math.round(margin + rnd() * (WORLD_SIZE - margin * 2));
    if (fits(x, y)) push(x, y);
  }

  while (active.length > 0 && points.length < want) {
    const pick = Math.floor(rnd() * active.length);
    const origin = points[active[pick]];
    let placed = false;
    for (let attempt = 0; attempt < 30 && !placed; attempt++) {
      const angle = rnd() * Math.PI * 2;
      const distance = minDistance * (1 + rnd());
      const x = Math.round(origin.x + Math.cos(angle) * distance);
      const y = Math.round(origin.y + Math.sin(angle) * distance);
      if (fits(x, y)) {
        push(x, y);
        placed = true;
      }
    }
    if (!placed) {
      // Точка исчерпана: убираем обменом с последней, чтобы не сдвигать весь список.
      active[pick] = active[active.length - 1];
      active.pop();
    }
  }

  // Страховка: если диск не набрал нужное число, добиваем случайными попытками.
  for (let attempt = 0; points.length < want && attempt < 5000; attempt++) {
    const x = Math.round(margin + rnd() * (WORLD_SIZE - margin * 2));
    const y = Math.round(margin + rnd() * (WORLD_SIZE - margin * 2));
    if (fits(x, y)) push(x, y);
  }

  return points;
}

function makeStock(rnd: () => number, kind: IslandKind, r: number): Record<StockResource, number> {
  const scale = Math.max(0.5, (r * r) / 81);
  const total = Math.round((700 + rnd() * 900) * scale);
  const weights = KIND_STOCK[kind];
  let sum = 0;
  for (const key of STOCK_RESOURCES) sum += weights[key] ?? 0;
  const out = { wood: 0, cloth: 0, metal: 0, provisions: 0 };
  for (const key of STOCK_RESOURCES) {
    const share = (weights[key] ?? 0) / sum;
    // Разброс ±20%, чтобы два острова одного вида не выглядели близнецами.
    out[key] = Math.round((total * share * (0.8 + rnd() * 0.4)) / 10) * 10;
  }
  return out;
}

/**
 * Расстановка центров островов. Основной путь — пуассоновский диск: точки выходят нерегулярными, как острова
 * на настоящей карте. Если диск почему-то не набрал 50 точек, берём решётку — она даёт нужное число всегда,
 * и карта остаётся непустой, пусть и более регулярной.
 */
function layoutSpots(rnd: () => number): Spot[] {
  const spots = poissonSpots(rnd, NEUTRAL_ISLAND_COUNT, NEUTRAL_SPACING);
  if (spots.length >= NEUTRAL_ISLAND_COUNT) return spots.slice(0, NEUTRAL_ISLAND_COUNT);
  return latticeSpots(rnd, NEUTRAL_ISLAND_COUNT, NEUTRAL_SPACING);
}

/** Гексагональная решётка с запасом точек: расстояние между соседями ровно spacing. */
function latticeSpots(rnd: () => number, want: number, spacing: number): Spot[] {
  const margin = MAX_ISLAND_RADIUS + WORLD_EDGE + 2;
  const rowStep = (spacing * Math.sqrt(3)) / 2;
  const slots: Spot[] = [];
  for (let row = 0; ; row++) {
    const y = margin + row * rowStep;
    if (y > WORLD_SIZE - margin) break;
    const shift = row % 2 === 0 ? 0 : spacing / 2;
    for (let col = 0; ; col++) {
      const x = margin + shift + col * spacing;
      if (x > WORLD_SIZE - margin) break;
      slots.push({ x: Math.round(x), y: Math.round(y) });
    }
  }
  // Детерминированно перемешиваем: иначе выбранные 50 точек выстроятся в заметную решётку.
  for (let i = slots.length - 1; i > 0; i--) {
    const j = Math.floor(rnd() * (i + 1));
    const tmp = slots[i];
    slots[i] = slots[j];
    slots[j] = tmp;
  }
  return slots.slice(0, want);
}

/** Расстояние до ближайшего соседа для каждой точки: по нему выбирается радиус острова. */
function nearestDistances(spots: readonly Spot[]): number[] {
  return spots.map((p, i) => {
    let best = Infinity;
    for (let j = 0; j < spots.length; j++) {
      if (j === i) continue;
      best = Math.min(best, Math.hypot(spots[j].x - p.x, spots[j].y - p.y));
    }
    return best;
  });
}

/**
 * Нейтральные острова мира. Результат стабилен для одного seed: сервер и клиент получают одинаковую карту,
 * в базе ничего не хранится.
 */
export function generateNeutralIslands(seed: number = DEFAULT_WORLD_SEED): WorldIsland[] {
  const rnd = mulberry32(seed);
  const spots = layoutSpots(rnd);
  const gaps = nearestDistances(spots);
  const placed: WorldIsland[] = [];
  const names = new Set<string>();

  for (let index = 0; index < spots.length; index++) {
    const kind = pickKind(rnd);
    const [lo, hi] = KIND_RADIUS[kind];
    // Радиус подрезается под фактического соседа: крупный остров встаёт только там, где есть место.
    const cap = Math.floor((gaps[index] - MIN_ISLAND_GAP) / 2);
    const r = Math.max(MIN_ISLAND_RADIUS, Math.min(MAX_ISLAND_RADIUS, cap, Math.round(lo + rnd() * (hi - lo))));
    const islandSeed = Math.floor(rnd() * 2 ** 31);
    const name = makeName(rnd, names);
    names.add(name);
    const danger = Math.max(1, Math.min(5, Math.round(1 + rnd() * 3 + KIND_DANGER[kind])));

    placed.push({
      id: `neutral-${String(index + 1).padStart(2, "0")}`,
      name,
      kind,
      x: spots[index].x,
      y: spots[index].y,
      r,
      seed: islandSeed,
      danger,
      resources: makeStock(rnd, kind, r),
    });
  }
  return placed;
}

// ------------------------------------------------------------------ формы для отрисовки

/**
 * Форма берега для отрисовки: берём один из готовых силуэтов островов и растягиваем под радиус острова.
 * Так нейтралы на карте выглядят как острова, а не как круги, и не требуют отдельной геометрии.
 */
export function worldIslandShape(island: { readonly r: number; readonly seed: number }): {
  spec: IslandSpec;
  scale: number;
} {
  const spec = ISLANDS[island.seed % ISLANDS.length];
  return { spec, scale: island.r / spec.base };
}

/** Радиус береговой линии острова мира по углу: доля от центра, умноженная на scale. */
export function worldIslandRadius(island: { readonly r: number; readonly seed: number }, theta: number): number {
  const { spec, scale } = worldIslandShape(island);
  return islandRadius(spec, theta) * scale;
}

// ------------------------------------------------------------------ чанки и выборки

export function chunkOf(x: number, y: number): { cx: number; cy: number } {
  const clamp = (v: number) => Math.max(0, Math.min(WORLD_CHUNKS - 1, Math.floor(v / WORLD_CHUNK)));
  return { cx: clamp(x), cy: clamp(y) };
}

export function chunkKey(cx: number, cy: number): string {
  return `${cx},${cy}`;
}

export function chunkRect(cx: number, cy: number): WorldRect {
  return {
    x0: cx * WORLD_CHUNK,
    y0: cy * WORLD_CHUNK,
    x1: (cx + 1) * WORLD_CHUNK,
    y1: (cy + 1) * WORLD_CHUNK,
  };
}

/** Полный прямоугольник мира. */
export function worldRect(): WorldRect {
  return { x0: 0, y0: 0, x1: WORLD_SIZE, y1: WORLD_SIZE };
}

/** Приводит прямоугольник к границам мира и к целым клеткам. */
export function clampRect(rect: WorldRect): WorldRect {
  const fix = (v: number, fallback: number) => Math.round(Number.isFinite(v) ? v : fallback);
  const x0 = Math.max(0, Math.min(WORLD_SIZE, fix(rect.x0, 0)));
  const y0 = Math.max(0, Math.min(WORLD_SIZE, fix(rect.y0, 0)));
  const x1 = Math.max(0, Math.min(WORLD_SIZE, fix(rect.x1, WORLD_SIZE)));
  const y1 = Math.max(0, Math.min(WORLD_SIZE, fix(rect.y1, WORLD_SIZE)));
  return { x0: Math.min(x0, x1), y0: Math.min(y0, y1), x1: Math.max(x0, x1), y1: Math.max(y0, y1) };
}

/** Пересекается ли круг острова с прямоугольником (остров может торчать за границу окна). */
function circleHitsRect(item: Footprint, rect: WorldRect): boolean {
  const nearestX = Math.max(rect.x0, Math.min(rect.x1, item.x));
  const nearestY = Math.max(rect.y0, Math.min(rect.y1, item.y));
  const dx = item.x - nearestX;
  const dy = item.y - nearestY;
  return dx * dx + dy * dy <= item.r * item.r;
}

/** Острова, которые видно в прямоугольнике. */
export function islandsInRect<T extends Footprint>(islands: readonly T[], rect: WorldRect): T[] {
  const box = clampRect(rect);
  return islands.filter((item) => circleHitsRect(item, box));
}

/**
 * Раскладка островов по чанкам. Нужна, чтобы карта отдавалась окном без перебора всех 50 островов:
 * при росте мира (этап 4) перебор станет заметным.
 */
export function chunkBuckets<T extends Footprint>(islands: readonly T[]): Map<string, T[]> {
  const buckets = new Map<string, T[]>();
  for (const item of islands) {
    // Корзина — надмножество выборки: круг, касающийся границы чанка, тоже считается видимым,
    // поэтому рамка расширена на клетку, иначе касание на стыке чанков терялось.
    const left = chunkOf(item.x - item.r - 1, item.y - item.r - 1);
    const right = chunkOf(item.x + item.r + 1, item.y + item.r + 1);
    for (let cy = left.cy; cy <= right.cy; cy++) {
      for (let cx = left.cx; cx <= right.cx; cx++) {
        const key = chunkKey(cx, cy);
        const list = buckets.get(key);
        if (list) list.push(item);
        else buckets.set(key, [item]);
      }
    }
  }
  return buckets;
}

// ------------------------------------------------------------------ место игрока

/**
 * Ищет свободное место под остров игрока: кольца от центра мира наружу, на каждом кольце — 16 направлений.
 * Сдвиг по игроку (salt) детерминирован, поэтому повторный вызов без изменений на карте даёт то же место,
 * а разные игроки расходятся по разным кольцам.
 *
 * Занятость проверяется с просветом PLAYER_ISLAND_GAP: новому острову нужен причал и место под стройку.
 */
export function findPlayerSpot(
  seed: number,
  occupied: readonly Footprint[],
  salt = 0,
): Spot | null {
  const rnd = mulberry32((seed ^ Math.imul(salt + 1, 0x9e3779b1)) >>> 0);
  const start = rnd() * Math.PI * 2;
  const center = WORLD_SIZE / 2;
  const limit = WORLD_SIZE / 2 - PLAYER_ISLAND_RADIUS - WORLD_EDGE;
  // Сетка поиска достаточно плотная: иначе свободные карманы между островами просто не просматриваются
  // и карта «кончается» задолго до того, как в ней реально не остаётся места.
  const directions = 32;

  for (const gap of PLAYER_GAP_LEVELS) {
    const step = 3;
    for (let ring = 0; ring <= limit; ring += step) {
      for (let i = 0; i < directions; i++) {
        const theta = start + (i / directions) * Math.PI * 2;
        const x = Math.round(center + Math.cos(theta) * ring);
        const y = Math.round(center + Math.sin(theta) * ring);
        if (!inBounds(x, y, PLAYER_ISLAND_RADIUS)) continue;
        if (!overlaps(x, y, PLAYER_ISLAND_RADIUS, occupied, gap)) return { x, y };
      }
    }
  }
  return null;
}

export function worldDistance(a: Spot, b: Spot): number {
  return Math.hypot(a.x - b.x, a.y - b.y);
}

/** Находится ли точка внутри мира (для проверок параметров запроса и клика по карте). */
export function inWorld(x: number, y: number): boolean {
  return x >= 0 && y >= 0 && x <= WORLD_SIZE && y <= WORLD_SIZE;
}
