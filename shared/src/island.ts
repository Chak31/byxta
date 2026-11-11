export const PLATEAU_F = 0.8;
const BUILD_MARGIN = -0.02;

/**
 * Ширина полосы мелководья за берегом, в клетках. Водные здания (порт, верфь)
 * ставятся тут: часть клеток на суше, часть в воде. Запас на будущее — если
 * появятся большие причалы, полосу можно расширить одной правкой.
 */
export const SHALLOW_BAND = 6;

export interface IslandSpec {
  id: string;
  name: string;
  base: number;
  waves: Array<[number, number, number]>;
  bays: Array<[number, number, number]>;
  shop?: true;
}

export const ISLANDS: readonly IslandSpec[] = [
  {
    id: "classic",
    name: "Классический",
    base: 0.84,
    waves: [
      [3, 0.095, 1.5],
      [5, 0.05, 0.6],
      [9, 0.028, 3.1],
    ],
    bays: [[2.35, 0.42, 0.24]],
  },
  {
    id: "elongated",
    name: "Вытянутый",
    base: 0.83,
    waves: [
      [2, 0.16, 0.4],
      [3, 0.05, 1.1],
      [7, 0.02, 2.2],
    ],
    bays: [[4.4, 0.5, 0.12]],
  },
  {
    id: "twin",
    name: "Две бухты",
    base: 0.852,
    waves: [
      [3, 0.07, 2.0],
      [6, 0.03, 0.3],
    ],
    bays: [
      [0.9, 0.35, 0.22],
      [3.9, 0.4, 0.2],
    ],
  },
  {
    id: "rocky",
    name: "Изрезанный",
    base: 0.828,
    waves: [
      [3, 0.06, 0.5],
      [5, 0.05, 1.7],
      [8, 0.04, 2.8],
      [13, 0.025, 4.0],
      [17, 0.012, 0.9],
    ],
    bays: [[2.0, 0.25, 0.15]],
  },
  {
    id: "crescent",
    name: "Полумесяц",
    base: 0.88,
    waves: [[2, 0.05, 0.0]],
    bays: [[1.6, 0.9, 0.3]],
    shop: true,
  },
  {
    id: "peninsula",
    name: "Полуостров",
    base: 0.808,
    waves: [
      [3, 0.06, 1.5],
      [5, 0.03, 0.6],
    ],
    bays: [
      [4.7, 0.22, -0.32],
      [1.3, 0.5, 0.1],
    ],
    shop: true,
  },
  {
    id: "mountain",
    name: "Горный",
    base: 0.832,
    waves: [
      [2, 0.1, 2.2],
      [4, 0.05, 0.3],
      [7, 0.03, 1.4],
    ],
    bays: [[5.2, 0.35, 0.18]],
    shop: true,
  },
];

export type IslandId = (typeof ISLANDS)[number]["id"];

export const DEFAULT_ISLAND_ID: IslandId = "classic";

export const PREVIEW_ISLANDS: readonly IslandSpec[] = ISLANDS.filter((s) => !s.shop);

export function getIsland(id: string): IslandSpec {
  const spec = ISLANDS.find((s) => s.id === id);
  if (!spec) throw new Error(`unknown island: ${id}`);
  return spec;
}

export function angDiff(a: number, b: number): number {
  let d = a - b;
  while (d > Math.PI) d -= Math.PI * 2;
  while (d < -Math.PI) d += Math.PI * 2;
  return d;
}

export function islandRadius(spec: IslandSpec, theta: number): number {
  let r = spec.base;
  for (const [k, a, p] of spec.waves) r += a * Math.sin(k * theta + p);
  for (const [t, w, d] of spec.bays) r -= d * Math.exp(-Math.pow(angDiff(theta, t) / w, 2));
  return r;
}

export function islandRadiusGlsl(spec: IslandSpec): string {
  const lines = [`  float r = ${spec.base.toFixed(6)};`];
  for (const [k, a, p] of spec.waves) {
    lines.push(`  r += ${a.toFixed(6)} * sin(${k.toFixed(6)} * theta + ${p.toFixed(6)});`);
  }
  for (const [t, w, d] of spec.bays) {
    lines.push(
      `  { float d = theta - ${t.toFixed(6)}; d -= 6.2831853 * floor((d + 3.1415927) / 6.2831853);`,
      `    float u = d / ${w.toFixed(6)}; r -= ${d.toFixed(6)} * exp(-u * u); }`,
    );
  }
  return `float islandRadius(float theta) {\n${lines.join("\n")}\n  return r;\n}\n`;
}

function insidePlateau(x: number, z: number, size: number, spec: IslandSpec): boolean {
  const half = size / 2;
  const nx = x / half;
  const nz = z / half;
  const theta = Math.atan2(nz, nx);
  const r = Math.hypot(nx, nz);
  return r < PLATEAU_F * islandRadius(spec, theta) - BUILD_MARGIN;
}

/**
 * Глубина клетки в клетках: больше нуля — вода, меньше — суша. Считается по
 * расстоянию до береговой линии острова вдоль луча из центра.
 */
export function waterDepth(i: number, j: number, size: number, spec: IslandSpec): number {
  const half = size / 2;
  const cx = i + 0.5 - half;
  const cz = j + 0.5 - half;
  const theta = Math.atan2(cz, cx);
  const coast = islandRadius(spec, theta) * half;
  return Math.hypot(cx, cz) - coast;
}

/**
 * Клетка пригодна для водного здания: либо обычная суша под застройку, либо
 * береговая полоса и мелководье (там суша не строится, но причалу нужна).
 */
export function isCellForWaterBuilding(i: number, j: number, size: number, spec: IslandSpec): boolean {
  if (isCellBuildable(i, j, size, spec)) return true;
  const d = waterDepth(i, j, size, spec);
  return d > 0 && d <= SHALLOW_BAND;
}

/**
 * Песок — полоса пляжа: клетка вне суши, но ещё не в воде (глубина <= 0). Здесь
 * заканчивается остров и начинается вода; причал должен касаться именно её.
 */
export function isSandCell(i: number, j: number, size: number, spec: IslandSpec): boolean {
  if (isCellBuildable(i, j, size, spec)) return false;
  return waterDepth(i, j, size, spec) <= 0;
}

export function isCellBuildable(i: number, j: number, size: number, spec: IslandSpec): boolean {
  const half = size / 2;
  const cx = i + 0.5 - half;
  const cz = j + 0.5 - half;
  for (const dx of [-0.5, 0, 0.5]) {
    for (const dz of [-0.5, 0, 0.5]) {
      if (!insidePlateau(cx + dx, cz + dz, size, spec)) return false;
    }
  }
  return true;
}

export function buildableCells(size: number, spec: IslandSpec): Array<{ i: number; j: number }> {
  const out: Array<{ i: number; j: number }> = [];
  for (let j = 0; j < size; j++) {
    for (let i = 0; i < size; i++) {
      if (isCellBuildable(i, j, size, spec)) out.push({ i, j });
    }
  }
  return out;
}
