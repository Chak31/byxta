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

const SQUARE_SPAN = 160;
const SQUARE_SUBDIVISIONS = 480;
export const POLAR_RADIUS = 300;
const POLAR_SEGMENTS = 512;
const SKY_RADIUS = 500;
const SUN_COLOR: [number, number, number] = [1.0, 0.96, 0.86];

export type ShoreMode = "analytic" | "depth";
export type TransparencyMode = "none" | "fresnel" | "depth";
export type FogMode = "linear" | "exp";
export type EdgeMode = "square" | "polar";
export type HorizonMode = "seabed" | "trim" | "fade";
export type SpotMode = "plain" | "soft" | "foamLine" | "crisp";
export type CloudMode = "off" | "shader";
export type CoverMode = "clear" | "few" | "dense";
export type TimeMode = "noon" | "morning" | "sunset" | "night";

export interface SkyOptions {
  cloud: CloudMode;
  cover: CoverMode;
  time: TimeMode;
  cloudShadow: boolean;
  /** Угловой радиус диска солнца в радианах. 0.038 ≈ 2.2°, как было до правок. */
  sunDisk: number;
  /** Яркость диска. Выше — заметнее ореол и пересвет. */
  sunIntensity: number;
}

export const DEFAULT_SKY: SkyOptions = {
  cloud: "shader",
  cover: "few",
  time: "noon",
  cloudShadow: false,
  sunDisk: 0.038,
  sunIntensity: 12,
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
  fog: "exp",
  edge: "polar",
  horizon: "trim",
  spot: "soft",
};

const EDGE_FOG_END: Record<EdgeMode, number> = { square: SQUARE_SPAN / 2, polar: POLAR_RADIUS };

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
const SKY_GLSL = `
${NOISE_GLSL}
uniform vec3 zenithColor;
uniform vec3 horizonColor;
uniform vec3 sunColor;
uniform vec3 sunTo;
uniform float cloudCover;
uniform float nightMix;
uniform float sunDisk;
uniform float sunIntensity;

vec3 skyAt(vec3 d) {
  float y = clamp(d.y, 0.0, 1.0);
  vec3 sky = mix(horizonColor, zenithColor, pow(y, 0.4));

  vec3 dir = normalize(d);
  float ang = acos(clamp(dot(dir, sunTo), -1.0, 1.0));

  // Порядок важен: сначала небо и облака, солнце — последним, поверх них.
  // Иначе облака затирают диск, и он выглядит бледным пятном даже на максимуме яркости.
  float dens = 0.0;
  if (cloudCover > 0.0 && d.y > 0.01) {
    vec2 uv = d.xz / (d.y + 0.12) * 0.9 + vec2(time * 0.012, time * 0.006);
    dens = smoothstep(1.0 - cloudCover, 1.0 - cloudCover + 0.25, fbm(uv)) * smoothstep(0.01, 0.2, d.y);
  }

  if (dens > 0.0) {
    vec3 cloudCol = mix(sky, vec3(1.0), 0.62) * mix(vec3(1.0), sunColor, 0.22);
    sky = mix(sky, cloudCol, dens * 0.9);
  }

  // Диск солнца: плотное ядро и короткий мягкий край.
  float disk = smoothstep(sunDisk, sunDisk * 0.72, ang);
  float halo = pow(max(dot(dir, sunTo), 0.0), 8.0) * 0.18;
  // Облака ослабляют свет, но не гасят его: сквозь плотные тучи солнце всё равно видно.
  float through = 1.0 - dens * 0.30;

  sky += sunColor * (disk * sunIntensity + halo) * through;
  if (nightMix > 0.0) {
    vec3 nightSky = mix(vec3(0.012, 0.02, 0.05), vec3(0.03, 0.05, 0.1), clamp(y, 0.0, 1.0));
    vec3 sp = normalize(d) * 90.0;
    vec3 cell = floor(sp);
    vec3 f = fract(sp);
    float h = ocHash3(cell);
    vec3 c = vec3(ocHash3(cell + 7.1), ocHash3(cell + 3.7), ocHash3(cell + 11.3));
    float star = step(0.97, h) * smoothstep(0.09, 0.0, length(f - c));
    star *= (0.75 + 0.25 * sin(time * 2.0 + h * 40.0)) * smoothstep(0.03, 0.2, d.y);
    nightSky += vec3(0.85, 0.9, 1.0) * star;
    sky = mix(sky, nightSky, nightMix);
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
  vec3 fogColor = skyAt(normalize(vWorld - cameraPosition));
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
  sunDirection: Vector3,
  islandSize: number,
  depthMap: BaseTexture,
  initialIsland: IslandSpec,
): WaterHandle {
  const skyOpts: SkyOptions = { ...DEFAULT_SKY };
  let timeSeconds = 0;
  let island = initialIsland;
  let waveName: WavePresetName = "choppy";
  let spectrumSize: SpectrumSize = 10;
  let colorName: ColorPresetName = "reference";
  let variants: WaterVariants = { ...DEFAULT_VARIANTS };
  let material: ShaderMaterial | null = null;
  const meshes: Partial<Record<EdgeMode, Mesh>> = {};

  const sunFor = (t: TimeMode): { to: Vector3; color: Color3 } => {
    if (t === "morning") return { to: new Vector3(0.75, 0.22, -0.6).normalize(), color: new Color3(1, 0.78, 0.55) };
    if (t === "sunset") return { to: new Vector3(-0.2, 0.14, -0.97).normalize(), color: new Color3(1, 0.55, 0.32) };
    if (t === "night") return { to: new Vector3(0.35, 0.6, -0.5).normalize(), color: new Color3(0.42, 0.52, 0.78) };
    return { to: sunDirection.scale(-1).normalize(), color: new Color3(...SUN_COLOR) };
  };

  const sky = MeshBuilder.CreateSphere("sky", { diameter: SKY_RADIUS * 2, segments: 24 }, scene);
  sky.infiniteDistance = true;
  sky.isPickable = false;
  const skyMaterial = new ShaderMaterial("skyMat", scene, { vertex: "buhtaSky", fragment: "buhtaSky" }, {
    attributes: ["position"],
    uniforms: ["worldViewProjection", "zenithColor", "horizonColor", "sunColor", "sunTo", "cloudCover", "nightMix", "sunDisk", "sunIntensity", "time"],
  });
  skyMaterial.backFaceCulling = false;
  sky.material = skyMaterial;

  const applySun = (mat: ShaderMaterial) => {
    const sun = sunFor(skyOpts.time);
    mat.setVector3("sunTo", sun.to);
    mat.setColor3("sunColor", sun.color);
    mat.setFloat("cloudCover", skyOpts.cloud === "shader" ? COVER_VALUE[skyOpts.cover] : 0);
    mat.setFloat("nightMix", skyOpts.time === "night" ? 1 : 0);
    mat.setFloat("cloudShadow", skyOpts.cloudShadow && skyOpts.cloud === "shader" ? 1 : 0);
    mat.setFloat("sunDisk", skyOpts.sunDisk);
    mat.setFloat("sunIntensity", skyOpts.sunIntensity);
  };

  const applySky = () => {
    applySun(skyMaterial);
    skyMaterial.setFloat("time", timeSeconds);
    if (material) applySun(material);
  };

  const setSkyColors = (name: ColorPresetName) => {
    const c = COLOR_PRESETS[name];
    skyMaterial.setColor3("zenithColor", new Color3(...c.zenith));
    skyMaterial.setColor3("horizonColor", new Color3(...c.horizon));
    scene.clearColor = new Color3(...c.horizon).toColor4();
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
        "fogStart",
        "fogEnd",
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
    const fogEnd = EDGE_FOG_END[variants.edge];
    next.setFloat("fogStart", fogEnd * 0.3);
    next.setFloat("fogEnd", fogEnd);
    next.setFloat("fogDensity", 2.15 / fogEnd);
    next.setTexture("depthMap", depthMap);
    applyColors(next, COLOR_PRESETS[colorName]);

    material?.dispose();
    material = next;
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
  setSkyColors(colorName);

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
      setSkyColors(name);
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
