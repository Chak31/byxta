import { Color3 } from "@babylonjs/core/Maths/math.color.js";
import { Vector3 } from "@babylonjs/core/Maths/math.vector.js";
import { Effect } from "@babylonjs/core/Materials/effect.js";
import { ShaderMaterial } from "@babylonjs/core/Materials/shaderMaterial.js";
import type { BaseTexture } from "@babylonjs/core/Materials/Textures/baseTexture.js";
import { Mesh } from "@babylonjs/core/Meshes/mesh.js";
import { MeshBuilder } from "@babylonjs/core/Meshes/meshBuilder.js";
import { VertexData } from "@babylonjs/core/Meshes/mesh.vertexData.js";
import type { Scene } from "@babylonjs/core/scene.js";
import { makeWaves, oceanGlsl, type OceanParams, type SpectrumSize, type WavePresetName } from "@buhta/shared/ocean";
import { islandRadiusGlsl, type IslandSpec } from "@buhta/shared/island";
import { moonAt, sunAt } from "@buhta/shared/gametime";

const SQUARE_SPAN = 160;
const SQUARE_SUBDIVISIONS = 480;
/** Радиус воды. Меняется из отладочной панели, поэтому не const. */
export let POLAR_RADIUS = 12000;
/** Варианты радиуса для панели. */
export const RADIUS_CHOICES = [2500, 8000, 12000, 20000];
const POLAR_SEGMENTS = 512;
/**
 * Радиус купола неба. Купол — сфера вокруг камеры, и всё, что дальше него,
 * оказывается ЗА куполом: небо закрывает дальнюю воду. При 500 вода
 * обрывалась на 500 единицах, хотя сетка уходит на 12000 — отсюда «край
 * воды», который не двигался ни от радиуса, ни от тумана.
 */
let skyRadius = 500;
/** Варианты радиуса купола для панели. */
export const SKY_RADIUS_CHOICES = [500, 5000, 20000];

export type ShoreMode = "analytic" | "depth";
export type TransparencyMode = "none" | "fresnel" | "depth";
export type FogMode = "linear" | "exp";
export type EdgeMode = "square" | "polar";
export type HorizonMode = "seabed" | "trim" | "fade";
export type SpotMode = "plain" | "soft" | "foamLine" | "crisp";
export type CloudMode = "off" | "shader";
export type CoverMode = "clear" | "few" | "dense";

export interface SkyOptions {
  cloud: CloudMode;
  cover: CoverMode;
  /** Игровое время суток, 0–24. Из него считаются солнце, цвет и ночь. */
  hours: number;
  cloudShadow: boolean;
  /** Угловой радиус диска солнца в радианах. 0.038 ≈ 2.2°, как было до правок. */
  sunDisk: number;
  /** Яркость диска. Выше — заметнее ореол и пересвет. */
  sunIntensity: number;
  /**
   * Часы с начала мира. Нужны для фазы луны: она считается по номеру дня,
   * а не по времени внутри суток. Если не заданы, берутся просто часы.
   */
  worldHours?: number | undefined;
  /** Угловой радиус диска луны в радианах. Чуть меньше солнца. */
  moonDisk: number;
  /** Яркость луны при полном диске. */
  moonIntensity: number;
}

export const DEFAULT_SKY: SkyOptions = {
  cloud: "shader",
  cover: "few",
  hours: 12,
  cloudShadow: false,
  sunDisk: 0.038,
  sunIntensity: 12,
  // Луна чуть меньше солнца (0.07), а не вдвое: так просили.
  moonDisk: 0.062,
  moonIntensity: 3.2,
};

const COVER_VALUE: Record<CoverMode, number> = { clear: 0, few: 0.45, dense: 0.7 };

export interface WaterVariants {
  shore: ShoreMode;
  transparency: TransparencyMode;
  fog: FogMode;
  edge: EdgeMode;
  horizon: HorizonMode;
  spot: SpotMode;
}

export const DEFAULT_VARIANTS: WaterVariants = {
  shore: "analytic",
  transparency: "depth",
  // Линейный туман предсказуем: видно, где именно вода растворяется в небе.
  fog: "linear",
  edge: "polar",
  horizon: "trim",
  spot: "soft",
};

/**
 * Где начинается и кончается туман, как доли радиуса воды.
 * До fogStart вода чистая, на fogEnd растворяется в небе полностью.
 * Режим переключается из панели: подбираем, насколько далеко от острова
 * вода остаётся водой.
 */
const FOG_MODES: Array<{ start: number; end: number }> = [
  { start: 0.5, end: 0.99 },   // 0 — как было
  { start: 0.65, end: 0.99 },  // 1 — дальше
  { start: 0.75, end: 0.99 },  // 2 — ещё дальше
  { start: 0.85, end: 0.995 }, // 3 — почти без тумана
  { start: 0.35, end: 0.8 },   // 4 — ближе, для сравнения
];

/** Где заканчивается вода: у полярной сетки — её радиус, у квадратной — половина стороны. */
function edgeFogEnd(edge: EdgeMode): number {
  return edge === "square" ? SQUARE_SPAN / 2 : POLAR_RADIUS;
}

export interface ColorPreset {
  deep: [number, number, number];
  shallow: [number, number, number];
  zenith: [number, number, number];
  horizon: [number, number, number];
  foam: [number, number, number];
}

export const COLOR_PRESETS = {
  reference: {
    deep: [0.04, 0.22, 0.32],
    shallow: [0.1, 0.52, 0.56],
    zenith: [0.35, 0.58, 0.78],
    horizon: [0.78, 0.86, 0.9],
    foam: [0.95, 0.98, 1],
  },
  deepBlue: {
    deep: [0.02, 0.12, 0.24],
    shallow: [0.06, 0.36, 0.5],
    zenith: [0.28, 0.5, 0.75],
    horizon: [0.7, 0.8, 0.88],
    foam: [0.95, 0.98, 1],
  },
  turquoise: {
    deep: [0.02, 0.24, 0.3],
    shallow: [0.16, 0.72, 0.7],
    zenith: [0.45, 0.72, 0.88],
    horizon: [0.85, 0.93, 0.95],
    foam: [0.97, 1, 0.98],
  },
  tropical: {
    deep: [0.0, 0.36, 0.5],
    shallow: [0.22, 0.88, 0.8],
    zenith: [0.52, 0.78, 0.92],
    horizon: [0.86, 0.93, 0.95],
    foam: [1, 1, 1],
  },
} satisfies Record<string, ColorPreset>;

export type ColorPresetName = keyof typeof COLOR_PRESETS;

/** Плавная ступенька: 0 ниже edge0, 1 выше edge1. */
function smoothstep(edge0: number, edge1: number, x: number): number {
  const t = Math.min(1, Math.max(0, (x - edge0) / (edge1 - edge0 || 1e-6)));
  return t * t * (3 - 2 * t);
}

const FOAM_BIAS: Record<WavePresetName, number> = { calm: 0.88, choppy: 0.9, storm: 0.92 };
const FOAM_SCALE = 10;
const DETAIL_STRENGTH = 0.12;

const NOISE_GLSL = `
float ocHash(vec2 p) {
  return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453);
}

float ocHash3(vec3 p) {
  return fract(sin(dot(p, vec3(127.1, 311.7, 74.7))) * 43758.5453);
}

float ocNoise(vec2 p) {
  vec2 i = floor(p);
  vec2 f = fract(p);
  vec2 u = f * f * (3.0 - 2.0 * f);
  return mix(mix(ocHash(i), ocHash(i + vec2(1.0, 0.0)), u.x),
             mix(ocHash(i + vec2(0.0, 1.0)), ocHash(i + vec2(1.0, 1.0)), u.x), u.y);
}

float fbm(vec2 p) {
  float s = 0.0;
  float a = 0.5;
  for (int i = 0; i < 4; i++) {
    s += a * ocNoise(p);
    p *= 2.03;
    a *= 0.5;
  }
  return s;
}

vec2 detailSlope(vec2 p, float t) {
  vec2 s = vec2(0.0);
  float freq = 1.6;
  float w = 1.0;
  for (int i = 0; i < 4; i++) {
    vec2 drift = vec2(t * 0.35, t * 0.22) * (1.0 + float(i) * 0.6);
    vec2 q = p * freq + drift;
    float e = 0.04;
    float dx = ocNoise(q + vec2(e, 0.0)) - ocNoise(q - vec2(e, 0.0));
    float dz = ocNoise(q + vec2(0.0, e)) - ocNoise(q - vec2(0.0, e));
    s += vec2(dx, dz) / (2.0 * e) * freq * w;
    freq *= 2.03;
    w *= 0.5;
  }
  return s;
}
`;
// --- небо ---
// Один шейдер на два прохода: тот же skyAt считается для купола неба
// и для френелевского отражения воды, поэтому отражение неба всегда совпадает
// с тем, что видно наверху, и солнце не может «отражаться» сквозь остров.
const SKY_GLSL = `
${NOISE_GLSL}
uniform vec3 zenithColor;
uniform vec3 horizonColor;
uniform vec3 sunColor;
uniform vec3 sunTo;
uniform vec3 moonTo;
uniform float cloudCover;
uniform float nightMix;
uniform float sunDisk;
uniform float sunIntensity;
uniform float sunAbove;
// Гашение диска у горизонта: срез по высоте пикселя и общее потускнение.
uniform float sunEdgeOn;
uniform float sunEdgeStart;
uniform float sunEdgeEnd;
uniform float sunFade;
uniform float moonAbove;
uniform float moonIllumination;
uniform float moonPhase;
uniform float moonDisk;
uniform float moonIntensity;
uniform float dayAmount;

/**
 * Млечный Путь: очень слабая полоса шума поперёк неба.
 * Даёт ночному небу объём, но не спорит со звёздами.
 */
float milkyWay(vec3 d) {
  vec3 axis = normalize(vec3(0.45, 0.25, 0.86));
  float band = 1.0 - abs(dot(d, axis));
  float core = smoothstep(0.16, 0.0, band);
  if (core <= 0.0) return 0.0;
  float clouds = fbm(d.xz * 3.4 + d.y * 1.7);
  return core * (0.35 + 0.65 * clouds);
}

/**
 * Звёзды: решётка из кубиков направления, в каждом кубике точка со своим сдвигом.
 * Мерцание медленное, у горизонта гаснут — иначе небо выглядит плоским экраном.
 */
vec3 starField(vec3 d, float t) {
  vec3 sp = d * 120.0;
  vec3 cell = floor(sp);
  vec3 f = fract(sp);
  float h = ocHash3(cell);

  // Звезда в ячейке: точка со случайным сдвигом внутри клетки.
  vec3 c = vec3(ocHash3(cell + 7.1), ocHash3(cell + 3.7), ocHash3(cell + 11.3));
  float dist = length(f - c);
  // Радиус должен быть больше пикселя, иначе звезда попадает между сэмплами
  // и пропадает совсем — так и было при 0.09.
  float star = step(0.88, h) * smoothstep(0.30, 0.0, dist);

  // Яркость: редкие звёзды заметно ярче, большинство — тусклые точки.
  float bright = mix(0.35, 1.0, pow(ocHash3(cell + 19.7), 2.0));
  float twinkle = 0.7 + 0.3 * sin(t * 1.4 + h * 40.0);

  // У горизонта гасим: там воздух плотный.
  float fade = smoothstep(0.015, 0.18, d.y);

  // Крупные голубоватые, мелкие белые.
  vec3 tint = mix(vec3(1.0), vec3(0.76, 0.85, 1.0), step(0.985, h));
  return tint * star * bright * twinkle * fade * 1.6;
}

/**
 * Диск луны с фазой.
 *
 * Освещённость считается геометрически: в плоскости экрана берём нормаль
 * точки диска и сравниваем с направлением на свет. Получается серп любой
 * толщины без отдельной геометрии. Кратерность — мелкий шум, чтобы диск
 * не выглядел наклейкой.
 */
vec3 moonDiskColor(vec3 d, float ang) {
  float disk = smoothstep(moonDisk, moonDisk * 0.88, ang);
  if (disk <= 0.0) return vec3(0.0);

  // Собственный базис диска в плоскости неба.
  vec3 up = abs(moonTo.y) > 0.95 ? vec3(1.0, 0.0, 0.0) : vec3(0.0, 1.0, 0.0);
  vec3 right = normalize(cross(up, moonTo));
  vec3 top = cross(moonTo, right);

  vec2 local = vec2(dot(d, right), dot(d, top)) / max(moonDisk, 1e-4);
  float r = length(local);

  // Нормаль к сфере в этой точке диска.
  // Нормаль направлена к наблюдателю, то есть против moonTo. Со знаком «+»
  // диск в полнолуние оказывался тёмным: освещённость считалась с обратной
  // стороны, и фаза выходила перевёрнутой.
  vec3 normal = normalize(right * local.x + top * local.y - moonTo * sqrt(max(0.0, 1.0 - r * r)));

  // Направление на солнце: от луны к солнцу.
  // Фаза поворачивает направление света от полнолуния (свет строго за наблюдателем)
  // к новолунию (свет за диском). Так серп и полумесяц получаются из геометрии.
  float pa = moonPhase * 6.2831853;
  vec3 toSun = normalize(-moonTo * cos(pa) + right * sin(pa));
  // Освещённая доля: от полной (1) до нуля.
  float lit = dot(normal, toSun) * 0.5 + 0.5;
  // Сжимаем к краям, чтобы терминатор был мягкий, но серп читался.
  // Терминатор только по геометрии: полная луна — весь диск, половина —
  // ровно половина, новолуние — тёмный. Подмешивать сюда общую
  // освещённость нельзя: диск засвечивался целиком в любую ночь.
  float shade = smoothstep(0.46, 0.54, lit);

  // Кратеры: медленный шум, чуть темнее основа.
  float craters = 0.86 + 0.14 * fbm(local * 3.1 + 11.0);
  vec3 surface = vec3(0.93, 0.94, 0.88) * craters;

  // Потемнение к краю диска — луна выглядит шаром, а не кругом.
  float limb = 0.72 + 0.28 * sqrt(max(0.0, 1.0 - r * r));
  // Яркость диска падает вместе с освещённостью: серп не сияет как полная луна.
  // Яркость диска считается от освещённости: полумесяц заметно тусклее полнолуния.
  // Яркость не зависит от фазы: месяц светит так же ярко, как полная луна,
  // просто занимает меньшую часть диска.
  float brightness = 1.0;
  vec3 full = surface * limb * brightness;

  // Тёмная сторона не рисуется совсем: иначе вокруг месяца виден очерк круга.
  // Светится только освещённая часть — серп или полумесяц.
  return full * shade * disk;
}

vec3 skyAt(vec3 d) {
  float y = clamp(d.y, 0.0, 1.0);
  vec3 dir = normalize(d);

  // --- дневное небо: цвет зависит от высоты солнца, а не от пресета
  vec3 sky = mix(horizonColor, zenithColor, pow(y, 0.4));

  // Свечение вокруг солнца на небе: чем ниже солнце, тем оно теплее и шире.
  float sunProx = max(dot(dir, sunTo), 0.0);
  float lowSun = 1.0 - smoothstep(0.0, 0.45, sunTo.y);
  vec3 glowColor = mix(sunColor, vec3(1.0, 0.52, 0.26), lowSun * 0.55);
  // Ореол узкий и почти не зависит от высоты солнца. Было pow(...,8):
  // на 30° от диска свечение оставалось 0.32, и небо вокруг выбеливалось
  // до предела. Диск (sunIntensity 12, тоже белый) сливался с этим пятном —
  // поэтому солнце «исчезало» высоко над водой.
  float halo = pow(sunProx, 64.0) * (0.10 + 0.16 * lowSun) * sunAbove;
  sky += glowColor * halo;

  // У горизонта на закате — полоса оранжевого, даже в стороне от солнца.
  float horizonBand = smoothstep(0.45, 0.0, y) * lowSun * sunAbove;
  sky += vec3(1.0, 0.45, 0.2) * horizonBand * 0.22;

  // --- облака
  float dens = 0.0;
  if (cloudCover > 0.0 && d.y > 0.01) {
    vec2 uv = d.xz / (d.y + 0.12) * 0.9 + vec2(time * 0.012, time * 0.006);
    dens = smoothstep(1.0 - cloudCover, 1.0 - cloudCover + 0.25, fbm(uv)) * smoothstep(0.01, 0.2, d.y);
  }

  if (dens > 0.0) {
    // Освещённая сторона облака смотрит на солнце.
    vec3 lit = mix(vec3(0.72), vec3(1.0), dayAmount);
    vec3 cloudCol = mix(sky, lit, 0.58) * mix(vec3(1.0), sunColor, 0.2);

    // Закатный подсвет снизу: облака красятся оранжевым тем сильнее,
    // чем ближе к солнцу и чем ниже оно само.
    float towardSun = pow(sunProx, 3.0);
    float underlit = lowSun * sunAbove * towardSun;
    cloudCol += vec3(1.0, 0.46, 0.2) * underlit * 0.85 * dens;

    // Ночью облака тёмные, иначе они светятся как днём.
    cloudCol = mix(cloudCol, vec3(0.045, 0.055, 0.08), nightMix * 0.9);

    sky = mix(sky, cloudCol, dens * 0.9);
  }

  // --- ночное небо
  if (nightMix > 0.0) {
    // Ночь не чёрная: глубокий синий с градиентом к горизонту посветлее.
    // Светлое ночное небо — только в полнолуние. В остальные ночи темнее:
    // иначе ночь читается как пасмурный день.
    float moonLit = 0.35 + 0.65 * moonIllumination * moonAbove;
    vec3 nightSky = mix(vec3(0.055, 0.075, 0.14), vec3(0.02, 0.03, 0.07), pow(y, 0.6)) * moonLit;

    vec3 stars = starField(dir, time);
    // Млечный Путь почти невидим, включается только в полной темноте.
    float mw = milkyWay(dir) * smoothstep(0.55, 1.0, nightMix) * (1.0 - moonIllumination * 0.75 * moonAbove);
    nightSky += vec3(0.30, 0.34, 0.46) * mw * 0.09 * (1.0 - moonIllumination * moonAbove * 0.5);
    nightSky += stars;

    sky = mix(sky, nightSky, nightMix);
  }

  // --- луна: только над горизонтом, иначе она «просвечивала» бы сквозь воду
  if (moonAbove > 0.0) {
    float moonAng = acos(clamp(dot(dir, moonTo), -1.0, 1.0));
    float moonFalloff = smoothstep(0.0, 0.06, dir.y);
    if (moonFalloff > 0.0) {
      vec3 diskColor = moonDiskColor(dir, moonAng);
      // Свечение вокруг луны: у полной шире и ярче.
      // Свечение узкое и слабое: широкий ореол обводил диск кругом и выдавал
      // тёмную часть луны.
      float corona = pow(max(dot(dir, moonTo), 0.0), 130.0) * 0.30;
      // Ночью луна светит в полную силу, днём почти не видна.
      float through = (1.0 - dens * 0.75) * mix(0.12, 1.0, nightMix);
      // Диск держим близко к белому: на фоне тёмного неба он должен читаться
      // сразу, а не выглядеть серым пятном.
      vec3 diskLit = diskColor * moonIntensity * 2.2;
      sky += (diskLit + vec3(0.6, 0.68, 0.95) * corona) * through * moonFalloff * moonAbove;
    }
  }

  // --- солнце: только над горизонтом.
  // Раньше диск рисовался всегда, поэтому после заката солнце продолжало
  // висеть в небе и отражаться в воде. Теперь при заходе за горизонт оно гаснет.
  // Диск солнца. Как он гаснет у горизонта, задают униформы:
  // sunEdgeStart/End — построчный срез по высоте пикселя (при sunEdgeOn = 0 выключен),
  // sunFade — потускнение всего диска целиком. Наборы значений переключает панель.
  if (sunFade > 0.0) {
    float ang = acos(clamp(dot(dir, sunTo), -1.0, 1.0));
    float disk = smoothstep(sunDisk, sunDisk * 0.72, ang);
    float edgeRaw = smoothstep(sunEdgeStart, sunEdgeEnd, dir.y);
    float edge = mix(1.0, edgeRaw, sunEdgeOn);
    float through = 1.0 - dens * 0.30;
    sky += sunColor * disk * sunIntensity * through * edge * sunFade;
  }

  return sky;
}
`;



function islandGlsl(spec: IslandSpec, islandHalf: number, soft: boolean): string {
  return `
${islandRadiusGlsl(spec)}
float shoreFactor(vec2 p) {
  float edge = islandRadius(atan(p.y, p.x)) * ${islandHalf.toFixed(3)};
  return ${soft ? "smoothstep(edge - 0.1, edge + 3.0, length(p))" : "smoothstep(edge - 0.3, edge + 1.8, length(p))"};
}
`;
}

const SHORE_VERTEX: Record<ShoreMode, string> = {
  analytic: "disp *= shoreFactor(rest);",
  depth: "",
};

const SHORE_FRAG: Record<ShoreMode, string> = {
  analytic: "float shore = shoreFactor(vRest);",
  depth: "if (diff < 0.0) discard;\n  float shore = smoothstep(0.02, 0.9, diff);",
};

const SHORE_FOAM: Record<ShoreMode, string> = {
  analytic: "",
  depth:
    "float rim = (1.0 - smoothstep(0.0, 0.9, diff)) * smoothstep(0.3, 0.6, ocNoise(vRest * 2.2 + vec2(time * 0.4, 0.0)));\n  foam = max(foam, rim);",
};

const SPOT_DISCARD: Record<SpotMode, string> = {
  plain: "",
  soft: "",
  foamLine: "",
  crisp: "if (diff < 0.12) discard;",
};

const SPOT_FOAM: Record<SpotMode, string> = {
  plain: "",
  soft: "",
  foamLine: "foam = max(foam, (1.0 - smoothstep(0.0, 0.6, diff)) * 0.85);",
  crisp: "",
};

const ALPHA_FRAG: Record<TransparencyMode, string> = {
  none: "",
  fresnel: "alpha = mix(0.55, 0.97, fresnel);",
  depth: "alpha = mix(0.3, 0.97, smoothstep(0.0, 3.5, diff));",
};

const FOG_FRAG: Record<FogMode, string> = {
  linear: "float fog = smoothstep(fogStart, fogEnd, vRestDist);",
  exp: "float fog = 1.0 - exp(-pow(vRestDist * fogDensity, 2.0));",
};

function variantKey(v: WaterVariants): string {
  return `${v.shore}_${v.transparency}_${v.fog}_${v.spot}`;
}

function buildShaderPair(key: string, wave: OceanParams, v: WaterVariants, spec: IslandSpec, islandHalf: number) {
  const glsl = oceanGlsl(wave);
  const island = islandGlsl(spec, islandHalf, v.spot === "soft");

  Effect.ShadersStore[`${key}VertexShader`] = `
attribute vec3 position;
uniform mat4 world;
uniform mat4 viewProjection;
uniform mat4 view;
uniform float time;
uniform vec3 cameraPosition;
varying vec3 vWorld;
varying vec2 vRest;
varying float vRestDist;
varying float vHeight;
varying vec4 vClip;
varying float vViewZ;
${glsl}
${island}
void main(void) {
  vec3 base = (world * vec4(position, 1.0)).xyz;
  vec2 rest = base.xz;
  float dist = length(rest - cameraPosition.xz);
  vec3 n;
  float jac;
  vec3 disp = oceanSurface(rest, time, dist, n, jac);
  ${SHORE_VERTEX[v.shore]}
  vec3 p = vec3(rest.x + disp.x, disp.y, rest.y + disp.z);
  vWorld = p;
  vRest = rest;
  vRestDist = dist;
  vHeight = disp.y;
  vClip = viewProjection * vec4(p, 1.0);
  vViewZ = (view * vec4(p, 1.0)).z;
  gl_Position = vClip;
}
`;

  Effect.ShadersStore[`${key}FragmentShader`] = `
varying vec3 vWorld;
varying vec2 vRest;
varying float vRestDist;
varying float vHeight;
varying vec4 vClip;
varying float vViewZ;
uniform vec3 cameraPosition;
uniform vec3 deepColor;
uniform vec3 shallowColor;
uniform vec3 foamColor;
uniform float time;
uniform float waveHeight;
uniform float foamBias;
uniform float foamScale;
uniform float detailStrength;
uniform float fogStart;
uniform float fogEnd;
// Во сколько раз ослабить отражение неба на воде. 1 — как есть.
uniform float fresnelScale;
uniform float fogDensity;
uniform float cloudShadow;
uniform sampler2D depthMap;
${SKY_GLSL}
${glsl}
${island}
void main(void) {
  float sceneZ = texture2D(depthMap, vClip.xy / vClip.w * 0.5 + 0.5).r;
  if (sceneZ <= 0.0) sceneZ = 1e4;
  float diff = sceneZ - vViewZ;
  ${SPOT_DISCARD[v.spot]}

  vec3 gN;
  float jac;
  oceanSurface(vRest, time, vRestDist, gN, jac);
  vec2 gSlope = vec2(-gN.x / gN.y, -gN.z / gN.y);
  float near = 1.0 - smoothstep(20.0, 90.0, vRestDist);
  vec2 detail = detailSlope(vRest, time) * detailStrength * near;

  ${SHORE_FRAG[v.shore]}
  vec2 slope = (gSlope + detail) * shore;
  vec3 N = normalize(vec3(-slope.x, 1.0, -slope.y));

  vec3 V = normalize(cameraPosition - vWorld);
  float NdV = clamp(dot(N, V), 0.0, 1.0);
  float fresnel = 0.02 + 0.98 * pow(1.0 - NdV, 5.0);
  // Дальняя вода видна почти вдоль поверхности: fresnel стремится к 1, и вода
  // становится зеркалом неба — её собственный цвет исчезает, а с ним и граница
  // воды. Ослабление отражения возвращает воде цвет на всём протяжении.
  fresnel = clamp(fresnel * fresnelScale, 0.0, 1.0);

  float crest = clamp(vHeight / waveHeight * 0.5 + 0.5, 0.0, 1.0);
  vec3 body = mix(deepColor, shallowColor, crest * 0.7);
  float NdL = clamp(dot(N, sunTo), 0.0, 1.0);
  float cloudShade = 1.0;
  if (cloudShadow > 0.5 && cloudCover > 0.0) {
    float tPlane = (60.0 - vWorld.y) / max(sunTo.y, 0.05);
    vec2 sp = (vWorld.xz + sunTo.xz * tPlane) * 0.025 + vec2(time * 0.02, time * 0.01);
    float cd = smoothstep(1.0 - cloudCover, 1.0 - cloudCover + 0.25, fbm(sp));
    cloudShade = 1.0 - 0.55 * cd;
  }
  vec3 diffuse = body * (0.3 * (1.0 - 0.7 * nightMix) + sunColor * NdL * 0.9 * cloudShade);
  float transmit = pow(clamp(dot(V, -sunTo), 0.0, 1.0), 4.0) * crest;
  vec3 scatter = shallowColor * transmit * 0.8;

  vec3 reflected = skyAt(reflect(-V, N));
  vec3 col = mix(diffuse + scatter, reflected, fresnel);

  float distFade = 1.0 - smoothstep(0.35 * fogEnd, 0.7 * fogEnd, vRestDist);
  vec3 H = normalize(sunTo + V);
  float NdH = clamp(dot(N, H), 0.0, 1.0);
  col += sunColor * (pow(NdH, 260.0) * 1.05 + pow(NdH, 34.0) * 0.16) * distFade * cloudShade;

  float foamAmount = clamp((foamBias - jac) * foamScale, 0.0, 1.0);
  float breakup = smoothstep(0.35, 0.75, ocNoise(vRest * 1.3 + vec2(time * 0.25, -time * 0.18)));
  float foam = clamp(foamAmount * breakup * 1.4, 0.0, 1.0) * shore;
  ${SHORE_FOAM[v.shore]}
  ${SPOT_FOAM[v.spot]}
  foam *= distFade;
  col = mix(col, foamColor * (0.5 + 0.5 * NdL), clamp(foam, 0.0, 1.0));

  float alpha = 1.0;
  ${ALPHA_FRAG[v.transparency]}

  ${FOG_FRAG[v.fog]}
  // Направление к горизонту, без наклона вниз: иначе цвет тумана не совпадает
  // с небом у кромки и на стыке видна полоса.
  // Вода уходит к горизонту под нулевым углом, и цвет тумана должен быть
  // цветом неба РОВНО на кромке. Подъём до 0.012 брал небо выше горизонта —
  // оно темнее, и на стыке появлялась видимая полоса. Причина была не в
  // радиусе: поэтому 2.5к и 20к выглядели одинаково.
  vec3 toHorizon = normalize(vWorld - cameraPosition);
  toHorizon.y = max(toHorizon.y, 0.0);
  vec3 fogColor = skyAt(toHorizon);
  col = mix(col, fogColor, fog);
  alpha = mix(alpha, 1.0, fog);

  gl_FragColor = vec4(col, alpha);
}
`;
}

Effect.ShadersStore["buhtaSkyVertexShader"] = `
attribute vec3 position;
uniform mat4 worldViewProjection;
varying vec3 vDir;
void main(void) {
  vDir = position;
  gl_Position = worldViewProjection * vec4(position, 1.0);
}
`;

Effect.ShadersStore["buhtaSkyFragmentShader"] = `
varying vec3 vDir;
uniform float time;
${SKY_GLSL}
void main(void) {
  gl_FragColor = vec4(skyAt(normalize(vDir)), 1.0);
}
`;

Effect.ShadersStore["buhtaSeabedVertexShader"] = `
attribute vec3 position;
uniform mat4 world;
uniform mat4 worldViewProjection;
varying vec3 vWorld;
void main(void) {
  vWorld = (world * vec4(position, 1.0)).xyz;
  gl_Position = worldViewProjection * vec4(position, 1.0);
}
`;

Effect.ShadersStore["buhtaSeabedFragmentShader"] = `
varying vec3 vWorld;
uniform vec3 cameraPosition;
uniform vec3 seabedColor;
uniform vec3 horizonColor;
uniform float fadeStart;
uniform float fadeEnd;
void main(void) {
  float d = length(vWorld.xz - cameraPosition.xz);
  gl_FragColor = vec4(mix(seabedColor, horizonColor, smoothstep(fadeStart, fadeEnd, d)), 1.0);
}
`;

export function createSeabedFadeMaterial(scene: Scene, horizon: [number, number, number]): ShaderMaterial {
  const material = new ShaderMaterial("seabedFade", scene, { vertex: "buhtaSeabed", fragment: "buhtaSeabed" }, {
    attributes: ["position"],
    uniforms: ["world", "worldViewProjection", "cameraPosition", "seabedColor", "horizonColor", "fadeStart", "fadeEnd"],
  });
  material.setColor3("seabedColor", new Color3(0.07, 0.2, 0.27));
  material.setColor3("horizonColor", new Color3(...horizon));
  material.setFloat("fadeStart", 120);
  material.setFloat("fadeEnd", POLAR_RADIUS * 0.98);
  material.backFaceCulling = false;
  return material;
}

Effect.ShadersStore["buhtaFoamVertexShader"] = `
attribute vec3 position;
attribute vec4 color;
uniform mat4 worldViewProjection;
varying vec4 vColor;
void main(void) {
  vColor = color;
  gl_Position = worldViewProjection * vec4(position, 1.0);
}
`;

Effect.ShadersStore["buhtaFoamFragmentShader"] = `
varying vec4 vColor;
void main(void) {
  gl_FragColor = vColor;
}
`;

export interface WaterHandle {
  /** Сменить радиус воды: пересобирает сетку и перенастраивает туман. */
  setRadius: (radius: number) => void;
  /** Красить воду цветами неба вместо пресета. */
  setSkyTint: (on: boolean) => void;
  /** Режим гашения солнца у горизонта. */
  setSunFadeMode: (mode: number) => void;
  /** Насколько далеко вода остаётся водой: индекс в FOG_MODES. */
  setFogMode: (mode: number) => void;
  /** Ослабить отражение неба на воде: 1 — как было, 0 — только цвет воды. */
  setFresnelScale: (v: number) => void;
  /** Радиус купола неба: чем больше, тем дальше видна вода. */
  setSkyRadius: (radius: number) => void;
  update: (timeSeconds: number, cameraPosition: Vector3) => void;
  setColorPreset: (name: ColorPresetName) => void;
  setWavePreset: (name: WavePresetName) => void;
  setSpectrumSize: (count: SpectrumSize) => void;
  setVariants: (patch: Partial<WaterVariants>) => void;
  setSky: (patch: Partial<SkyOptions>) => void;
  setIsland: (spec: IslandSpec) => void;
}

function sumAmplitude(p: OceanParams): number {
  return p.waves.reduce((s, w) => s + w.amplitude, 0);
}

function applyColors(material: ShaderMaterial, c: ColorPreset) {
  material.setColor3("deepColor", new Color3(...c.deep));
  material.setColor3("shallowColor", new Color3(...c.shallow));
  material.setColor3("foamColor", new Color3(...c.foam));
  material.setColor3("zenithColor", new Color3(...c.zenith));
  material.setColor3("horizonColor", new Color3(...c.horizon));
}

function polarRadii(): number[] {
  const radii: number[] = [];
  for (let r = 0.25; r < 60; r += 0.25) radii.push(r);
  const ratio = Math.pow(POLAR_RADIUS / 60, 1 / 60);
  for (let i = 1; i <= 60; i++) radii.push(60 * Math.pow(ratio, i));
  return radii;
}

function buildPolarMesh(scene: Scene): Mesh {
  const radii = polarRadii();
  const seg = POLAR_SEGMENTS;
  const rings = radii.length;
  const center = rings * seg;
  const positions = new Float32Array((center + 1) * 3);
  for (let r = 0; r < rings; r++) {
    for (let s = 0; s < seg; s++) {
      const th = (s / seg) * Math.PI * 2;
      const i = r * seg + s;
      positions[i * 3] = Math.cos(th) * radii[r];
      positions[i * 3 + 2] = Math.sin(th) * radii[r];
    }
  }

  const indices = new Uint32Array(seg * 3 + (rings - 1) * seg * 6);
  let k = 0;
  for (let s = 0; s < seg; s++) {
    const s2 = (s + 1) % seg;
    indices[k++] = center;
    indices[k++] = s;
    indices[k++] = s2;
  }
  for (let r = 0; r < rings - 1; r++) {
    for (let s = 0; s < seg; s++) {
      const s2 = (s + 1) % seg;
      const a = r * seg + s;
      const b = r * seg + s2;
      const c = (r + 1) * seg + s;
      const d = (r + 1) * seg + s2;
      indices[k++] = a; indices[k++] = c; indices[k++] = b;
      indices[k++] = b; indices[k++] = c; indices[k++] = d;
    }
  }

  const mesh = new Mesh("waterPolar", scene);
  const vd = new VertexData();
  vd.positions = positions;
  vd.indices = indices;
  vd.applyToMesh(mesh);
  return mesh;
}

function buildSquareMesh(scene: Scene): Mesh {
  return MeshBuilder.CreateGround(
    "waterSquare",
    { width: SQUARE_SPAN, height: SQUARE_SPAN, subdivisions: SQUARE_SUBDIVISIONS },
    scene,
  );
}

export function buildWater(
  scene: Scene,
  _sunDirection: Vector3,
  islandSize: number,
  depthMap: BaseTexture,
  initialIsland: IslandSpec,
): WaterHandle {
  const skyOpts: SkyOptions = { ...DEFAULT_SKY };
  // Цвет воды берётся у неба, а не из пресета: убирает расхождение на закате.
  let skyTinted = false;
  /** Режим гашения диска солнца у горизонта: 0-3, см. applySun. */
  let sunFadeMode = 0;
  /** Режим тумана на краю воды: индекс в FOG_MODES. */
  let fogMode = 0;
  /** Множитель отражения неба на воде: 1 — как было, меньше — виднее цвет воды. */
  let fresnelScale = 1;
  /** Купол неба: при смене радиуса пересобирается. */
  let skyMesh: Mesh | null = null;
  let timeSeconds = 0;
  let island = initialIsland;
  let waveName: WavePresetName = "choppy";
  let spectrumSize: SpectrumSize = 10;
  let colorName: ColorPresetName = "reference";
  let variants: WaterVariants = { ...DEFAULT_VARIANTS };
  let material: ShaderMaterial | null = null;
  const meshes: Partial<Record<EdgeMode, Mesh>> = {};

  // Солнце больше не задаётся пресетами: одно вычисление по игровому времени.
  const sunNow = () => sunAt(skyOpts.hours);

  const makeSkyDome = () => {
    const dome = MeshBuilder.CreateSphere("sky", { diameter: skyRadius * 2, segments: 24 }, scene);
    dome.infiniteDistance = true;
    dome.isPickable = false;
    return dome;
  };
  const sky = makeSkyDome();
  skyMesh = sky;
  const skyMaterial = new ShaderMaterial("skyMat", scene, { vertex: "buhtaSky", fragment: "buhtaSky" }, {
    attributes: ["position"],
    uniforms: [
      "worldViewProjection",
      "zenithColor",
      "horizonColor",
      "sunColor",
      "sunTo",
      "moonTo",
      "cloudCover",
      "nightMix",
      "sunDisk",
      "sunIntensity",
      "sunAbove",
      "sunEdgeOn",
      "sunEdgeStart",
      "sunEdgeEnd",
      "sunFade",
      "moonAbove",
      "moonIllumination",
      "moonPhase",
      "moonDisk",
      "moonIntensity",
      "dayAmount",
      "time",
    ],
  });
  skyMaterial.backFaceCulling = false;
  sky.material = skyMaterial;

  const applySun = (mat: ShaderMaterial) => {
    const sun = sunNow();
    const moon = moonAt(skyOpts.worldHours ?? skyOpts.hours);

    mat.setVector3("sunTo", new Vector3(sun.to[0], sun.to[1], sun.to[2]));
    mat.setColor3("sunColor", new Color3(sun.color[0], sun.color[1], sun.color[2]));
    mat.setFloat("cloudCover", skyOpts.cloud === "shader" ? COVER_VALUE[skyOpts.cover] : 0);
    mat.setFloat("nightMix", sun.nightMix);
    mat.setFloat("cloudShadow", skyOpts.cloudShadow && skyOpts.cloud === "shader" ? 1 : 0);
    mat.setFloat("sunDisk", skyOpts.sunDisk);
    mat.setFloat("sunIntensity", skyOpts.sunIntensity);

    // Плавное появление и исчезновение светил у кромки горизонта.
    // Без этого диск гаснет рывком ровно в момент захода.
    mat.setFloat("sunAbove", smoothstep(-0.02, 0.02, sun.elevation));

    // Как гаснет диск у горизонта.
    //   0 — как было: построчный срез с 0.035 и потускнение с ±0.02.
    //   1 — мягко и ниже: диск остаётся круглым, гаснет целиком у самой воды.
    //   2 — срез по линии воды: диск не тускнеет, его срезает горизонт.
    //   3 — срез по воде плюс мягкое потускнение.
    let edgeOn = 1;
    let edgeStart = 0.0;
    let edgeEnd = 0.035;
    let fadeStart = -0.02;
    let fadeEnd = 0.02;
    if (sunFadeMode === 1) {
      edgeOn = 0;
      fadeStart = -0.045;
      fadeEnd = 0.01;
    } else if (sunFadeMode === 2) {
      edgeStart = -0.0015;
      edgeEnd = 0.0015;
      fadeStart = -0.004;
      fadeEnd = 0.001;
    } else if (sunFadeMode === 3) {
      edgeStart = -0.0015;
      edgeEnd = 0.0015;
      fadeStart = -0.01;
      fadeEnd = 0.03;
    } else if (sunFadeMode === 4) {
      // Совсем без гашения: диск рисуется всегда и уходит под воду сам,
      // вода перекрывает его как обычный объект сцены.
      edgeOn = 0;
      fadeStart = -2;
      fadeEnd = -1;
    }
    mat.setFloat("sunEdgeOn", edgeOn);
    mat.setFloat("sunEdgeStart", edgeStart);
    mat.setFloat("sunEdgeEnd", edgeEnd);
    mat.setFloat("sunFade", smoothstep(fadeStart, fadeEnd, sun.elevation));
    mat.setFloat("dayAmount", 1 - sun.nightMix);

    mat.setVector3("moonTo", new Vector3(moon.to[0], moon.to[1], moon.to[2]));
    mat.setFloat("moonAbove", smoothstep(-0.02, 0.03, moon.elevation));
    mat.setFloat("moonIllumination", moon.illumination);
    mat.setFloat("moonPhase", moon.phase);
    mat.setFloat("moonDisk", skyOpts.moonDisk);
    // Полная луна светит ярче тонкого серпа: иначе её не видно совсем.
    mat.setFloat("moonIntensity", skyOpts.moonIntensity * (0.45 + 0.55 * moon.illumination));
  };

  const applySky = () => {
    applySkyColors();
    applySun(skyMaterial);
    skyMaterial.setFloat("time", timeSeconds);
    if (material) applySun(material);
  };

  /**
   * Цвета неба. Пресет задаёт базовый день, но у горизонта небо красится
   * по высоте солнца: на закате полоса у воды оранжевая, ночью синяя.
   * Раньше цвет был фиксирован, и закат оставался голубым.
   */
  const applySkyColors = () => {
    const c = COLOR_PRESETS[colorName];
    const sun = sunNow();

    const dayHorizon: [number, number, number] = [c.horizon[0], c.horizon[1], c.horizon[2]];
    const dayZenith: [number, number, number] = [c.zenith[0], c.zenith[1], c.zenith[2]];

    // Насколько солнце низко: 1 — у самой воды, 0 — высоко.
    const low = 1 - smoothstep(0.0, 0.5, sun.elevation);
    // Насколько низко уже совсем: закатное усиление у кромки.
    const veryLow = 1 - smoothstep(0.0, 0.18, sun.elevation);

    const warmHorizon: [number, number, number] = [1.0, 0.52, 0.28];
    const warmZenith: [number, number, number] = [0.42, 0.46, 0.66];
    const nightHorizon: [number, number, number] = [0.06, 0.09, 0.17];
    const nightZenith: [number, number, number] = [0.015, 0.025, 0.06];

    const mix3 = (
      a: [number, number, number],
      b: [number, number, number],
      t: number,
    ): [number, number, number] => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];

    let horizon = mix3(dayHorizon, warmHorizon, low * 0.72 * (1 - sun.nightMix * 0.35));
    horizon = mix3(horizon, warmHorizon, veryLow * 0.32 * (1 - sun.nightMix));
    horizon = mix3(horizon, nightHorizon, sun.nightMix);

    let zenith = mix3(dayZenith, warmZenith, low * 0.4 * (1 - sun.nightMix));
    zenith = mix3(zenith, nightZenith, sun.nightMix);

    skyMaterial.setColor3("zenithColor", new Color3(...zenith));
    skyMaterial.setColor3("horizonColor", new Color3(...horizon));
    // Вода получает те же цвета, что и небо: иначе на закате небо тёплое,
    // а вода остаётся холодной, и стык у горизонта читается как обрыв.
    if (skyTinted && material) {
      material.setColor3("zenithColor", new Color3(...zenith));
      material.setColor3("horizonColor", new Color3(...horizon));
    }
    // Фон сцены за пределами купола — тот же горизонт, иначе видна кромка.
    scene.clearColor = new Color3(...horizon).toColor4();
    return horizon;
  };

  const rebuild = () => {
    const key = `buhtaWater_${waveName}_${spectrumSize}_${island.id}_${variantKey(variants)}`;
    const wave = makeWaves(waveName, spectrumSize);
    if (!Effect.ShadersStore[`${key}FragmentShader`]) buildShaderPair(key, wave, variants, island, islandSize / 2);

    const next = new ShaderMaterial(`waterMat_${key}`, scene, { vertex: key, fragment: key }, {
      attributes: ["position"],
      uniforms: [
        "world",
        "viewProjection",
        "view",
        "cameraPosition",
        "time",
        "waveHeight",
        "foamBias",
        "foamScale",
        "detailStrength",
        "deepColor",
        "shallowColor",
        "foamColor",
        "zenithColor",
        "horizonColor",
        "sunColor",
        "sunTo",
        "cloudCover",
        "nightMix",
        "cloudShadow",
        "sunDisk",
        "sunIntensity",
        "sunAbove",
        "sunEdgeOn",
        "sunEdgeStart",
        "sunEdgeEnd",
        "sunFade",
        "fogStart",
        "fogEnd",
        "fresnelScale",
        "fogDensity",
      ],
      samplers: ["depthMap"],
      needAlphaBlending: true,
    });
    next.backFaceCulling = false;
    next.setFloat("time", timeSeconds);
    next.setFloat("waveHeight", sumAmplitude(wave));
    next.setFloat("foamBias", FOAM_BIAS[waveName]);
    next.setFloat("foamScale", FOAM_SCALE);
    next.setFloat("detailStrength", DETAIL_STRENGTH);
    applySun(next);
    const radius = edgeFogEnd(variants.edge);
    // Вода чистая до половины радиуса, дальше плавно растворяется и на краю
    // сливается с небом полностью — граница круга не видна.
    const fogSpan = FOG_MODES[fogMode] ?? FOG_MODES[0]!;
    next.setFloat("fogStart", radius * fogSpan.start);
    next.setFloat("fogEnd", radius * fogSpan.end);
    // Плотность тумана от радиуса: раньше туман гасил воду примерно на трети радиуса,
    // поэтому круг казался маленьким при любом POLAR_RADIUS.
    next.setFloat("fogDensity", 2.15 / radius);
    next.setFloat("fresnelScale", fresnelScale);
    next.setTexture("depthMap", depthMap);
    applyColors(next, COLOR_PRESETS[colorName]);

    material?.dispose();
    material = next;
    if (skyTinted) applySkyColors();
    if (!meshes[variants.edge]) {
      meshes[variants.edge] = variants.edge === "square" ? buildSquareMesh(scene) : buildPolarMesh(scene);
      meshes[variants.edge]!.isPickable = false;
    }
    for (const edge of Object.keys(meshes) as EdgeMode[]) {
      const m = meshes[edge]!;
      m.setEnabled(edge === variants.edge);
      if (edge === variants.edge) m.material = next;
    }
  };

  rebuild();
  applySky();
  applySkyColors();

  return {
    update(t, cameraPosition) {
      timeSeconds = t;
      skyMaterial.setFloat("time", t);
      if (!material) return;
      material.setFloat("time", t);
      material.setVector3("cameraPosition", cameraPosition);
    },
    setColorPreset(name) {
      colorName = name;
      if (material) applyColors(material, COLOR_PRESETS[name]);
      applySkyColors();
    },
    setWavePreset(name) {
      waveName = name;
      rebuild();
    },
    setSpectrumSize(count) {
      spectrumSize = count;
      rebuild();
    },
    setVariants(patch) {
      variants = { ...variants, ...patch };
      rebuild();
    },
    setRadius(radius) {
      if (radius === POLAR_RADIUS) return;
      POLAR_RADIUS = radius;
      // Старая полярная сетка построена под прежний радиус — выбрасываем её,
      // иначе край воды останется на прежнем расстоянии.
      const stale = meshes.polar;
      delete meshes.polar;
      if (stale) {
        stale.material = null;
        stale.dispose();
      }
      rebuild();
    },
    setSkyTint(on) {
      skyTinted = on;
      if (material) applyColors(material, COLOR_PRESETS[colorName]);
      applySkyColors();
    },
    setSunFadeMode(mode) {
      sunFadeMode = mode;
      applySky();
    },

    setFogMode(mode) {
      fogMode = mode;
      rebuild();
    },

    setFresnelScale(v) {
      fresnelScale = v;
      // Униформа живёт в материале: пересобирать шейдер незачем.
      if (material) material.setFloat("fresnelScale", v);
    },

    setSkyRadius(r) {
      if (r === skyRadius) return;
      skyRadius = r;
      // Купол строится один раз по диаметру, поэтому пересобираем меш:
      // материал переносим как есть.
      const old = skyMesh;
      const dome = MeshBuilder.CreateSphere("sky", { diameter: r * 2, segments: 24 }, scene);
      dome.infiniteDistance = true;
      dome.isPickable = false;
      if (old) {
        dome.material = old.material;
        old.dispose();
      }
      skyMesh = dome;
    },
    setSky(patch) {
      Object.assign(skyOpts, patch);
      applySky();
    },
    setIsland(spec) {
      island = spec;
      rebuild();
    },
  };
}

export function buildFoam(scene: Scene, size: number, radiusAt: (theta: number) => number): Mesh {
  const half = size / 2;
  const segments = 512;
  const rings: Array<[number, number]> = [
    [1.05, 0.0],
    [1.036, 0.4],
    [1.022, 0.8],
    [1.01, 0.8],
    [0.998, 0.35],
    [0.985, 0.0],
  ];

  const positions = new Float32Array(rings.length * segments * 3);
  const colors = new Float32Array(rings.length * segments * 4);
  for (let r = 0; r < rings.length; r++) {
    const [f, a] = rings[r];
    for (let s = 0; s < segments; s++) {
      const theta = (s / segments) * Math.PI * 2;
      const rad = f * radiusAt(theta);
      const vi = r * segments + s;
      positions[vi * 3] = Math.cos(theta) * rad * half;
      positions[vi * 3 + 1] = 0.03;
      positions[vi * 3 + 2] = Math.sin(theta) * rad * half;
      colors[vi * 4] = 0.97;
      colors[vi * 4 + 1] = 1;
      colors[vi * 4 + 2] = 1;
      colors[vi * 4 + 3] = a;
    }
  }

  const indices = new Uint32Array((rings.length - 1) * segments * 6);
  let k = 0;
  for (let r = 0; r < rings.length - 1; r++) {
    for (let s = 0; s < segments; s++) {
      const s2 = (s + 1) % segments;
      const a = r * segments + s;
      const b = r * segments + s2;
      const c = (r + 1) * segments + s;
      const d = (r + 1) * segments + s2;
      indices[k++] = a; indices[k++] = c; indices[k++] = b;
      indices[k++] = b; indices[k++] = c; indices[k++] = d;
    }
  }

  const mesh = new Mesh("foam", scene);
  const vd = new VertexData();
  vd.positions = positions;
  vd.indices = indices;
  vd.colors = colors;
  vd.applyToMesh(mesh);

  const mat = new ShaderMaterial(
    "foamMat",
    scene,
    { vertex: "buhtaFoam", fragment: "buhtaFoam" },
    { attributes: ["position", "color"], uniforms: ["worldViewProjection"], needAlphaBlending: true },
  );
  mat.backFaceCulling = false;
  mesh.material = mat;
  mesh.isPickable = false;
  mesh.alphaIndex = 30;
  return mesh;
}
