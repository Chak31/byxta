import { PreviewScene } from "./scene/previewScene";
import { DEFAULT_ISLAND_ID, PREVIEW_ISLANDS } from "@buhta/shared/island";
import type { ColorPresetName, CoverMode } from "./core/waterSurface";
import { formatGameTime } from "@buhta/shared/gametime";
import type { SpectrumSize, WavePresetName } from "@buhta/shared/ocean";
import "./viewer.css";

const SIZE = 40;
const PLATEAU = 0.5;
const SEGMENTS = 1080;

const canvas = document.getElementById("app") as HTMLCanvasElement;
const scene = new PreviewScene(canvas, SIZE, PLATEAU, SEGMENTS);

const panel = document.createElement("div");
panel.className = "panel";
panel.innerHTML = `
  <div class="panel__title">Бухта · остров</div>
  <div class="panel__hint">ЛКМ — вращение · колесо — зум</div>

  <div class="group">
    <div class="group__label">Остров</div>
    <label class="check">Форма <select id="selIsland">
      ${PREVIEW_ISLANDS.map((i) => `<option value="${i.id}"${i.id === DEFAULT_ISLAND_ID ? " selected" : ""}>${i.name}</option>`).join("")}
    </select></label>
  </div>

  <div class="group">
    <div class="group__label">Вода</div>
    <label class="check">Волны <select id="selWave">
      <option value="calm">Штиль</option>
      <option value="choppy" selected>Волнение</option>
      <option value="storm">Шторм</option>
    </select></label>
    <label class="check">Спектр <select id="selSpectrum">
      <option value="10" selected>10 волн</option>
      <option value="13">13 волн</option>
      <option value="15">15 волн</option>
      <option value="18">18 волн</option>
      <option value="20">20 волн</option>
      <option value="23">23 волн</option>
      <option value="25">25 волн</option>
      <option value="28">28 волн</option>
      <option value="30">30 волн</option>
      <option value="33">33 волн</option>
      <option value="35">35 волн</option>
      <option value="38">38 волн</option>
      <option value="40">40 волн</option>
    </select></label>
    <label class="check">Цвет <select id="selColor">
      <option value="turquoise" selected>Бирюза</option>
      <option value="deepBlue">Глубокий синий</option>
      <option value="tropical">Тропики</option>
    </select></label>
  </div>

  <div class="group">
    <div class="group__label">Небо</div>
    <label class="check">Покрытие <select id="selCover">
      <option value="clear">Ясно</option>
      <option value="few" selected>Редкие</option>
      <option value="dense">Плотные</option>
    </select></label>
    <label class="check">Тени облаков <select id="selCloudShadow">
      <option value="off" selected>Нет</option>
      <option value="on">Да</option>
    </select></label>
    <label class="check">Время <input type="range" id="rngHours" min="0" max="24" step="0.1" value="12">
      <b id="outHours">12:00</b></label>
  </div>

  <div class="group">
    <div class="group__label">Показ</div>
    <label class="check"><input type="checkbox" id="cbGrid" checked> Сетка клеток</label>
    <label class="check"><input type="checkbox" id="cbBuild"> Где можно строить</label>
    <button class="btn" id="btnNewBuild">Новое здание</button>
    <button class="btn" id="btnClearBuild">Очистить постройки</button>
    <div class="panel__hint">Клик по зданию — перенести · R — поворот · Esc / ПКМ — отмена</div>
    <button class="btn" id="btnReset">Сбросить камеру</button>
  </div>

  <div class="stats" id="stats"></div>
`;
document.body.appendChild(panel);

const statsEl = document.getElementById("stats") as HTMLDivElement;

(document.getElementById("cbGrid") as HTMLInputElement).onchange = (e) =>
  scene.setGridVisible((e.target as HTMLInputElement).checked);
(document.getElementById("cbBuild") as HTMLInputElement).onchange = (e) =>
  scene.setBuildableVisible((e.target as HTMLInputElement).checked);
(document.getElementById("btnReset") as HTMLButtonElement).onclick = () => scene.resetCamera();
(document.getElementById("btnClearBuild") as HTMLButtonElement).onclick = () => scene.clearBuildings();
(document.getElementById("btnNewBuild") as HTMLButtonElement).onclick = () => scene.startNewBuilding();
(document.getElementById("selIsland") as HTMLSelectElement).onchange = (e) =>
  scene.setIsland((e.target as HTMLSelectElement).value);
(document.getElementById("selWave") as HTMLSelectElement).onchange = (e) =>
  scene.setWavePreset((e.target as HTMLSelectElement).value as WavePresetName);
(document.getElementById("selColor") as HTMLSelectElement).onchange = (e) =>
  scene.setColorPreset((e.target as HTMLSelectElement).value as ColorPresetName);
(document.getElementById("selSpectrum") as HTMLSelectElement).onchange = (e) =>
  scene.setSpectrumSize(Number((e.target as HTMLSelectElement).value) as SpectrumSize);
(document.getElementById("selCover") as HTMLSelectElement).onchange = (e) =>
  scene.setSky({ cover: (e.target as HTMLSelectElement).value as CoverMode });
(document.getElementById("selCloudShadow") as HTMLSelectElement).onchange = (e) =>
  scene.setSky({ cloudShadow: (e.target as HTMLSelectElement).value === "on" });
// Время теперь непрерывное: смотрим, как меняется цикл, без пресетов.
const rngHours = document.getElementById("rngHours") as HTMLInputElement;
const outHours = document.getElementById("outHours") as HTMLElement;
rngHours.oninput = () => {
  const hours = Number(rngHours.value);
  scene.setSky({ hours });
  outHours.textContent = formatGameTime(hours);
};

setInterval(() => {
  const s = scene.stats;
  const pct = Math.round((s.buildable / s.total) * 100);
  statsEl.innerHTML = `FPS <b>${s.fps.toFixed(0)}</b> · мешей ${s.meshes} · вершин ${s.vertices} · draw calls ${s.drawCalls}<br>
    клеток под застройку <b>${s.buildable}</b> из ${s.total} (${pct}%)`;
}, 400);

(window as unknown as { __scene: PreviewScene }).__scene = scene;
