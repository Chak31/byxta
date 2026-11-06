import { PreviewScene } from "./scene/previewScene";
import { DEFAULT_ISLAND_ID, PREVIEW_ISLANDS } from "@buhta/shared/island";
import type { ColorPresetName, CoverMode, TimeMode } from "./core/waterSurface";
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
    <label class="check">Время <select id="selTime">
      <option value="noon" selected>Полдень</option>
      <option value="morning">Утро</option>
      <option value="sunset">Закат</option>
      <option value="night">Ночь</option>
    </select></label>
  </div>

  <div class="group">
    <div class="group__label">Бой</div>
    <label class="check"><input type="checkbox" id="cbShip" checked> Корабль</label>
    <label class="check">Борт <select id="selSide">
      <option value="port" selected>Левый</option>
      <option value="starboard">Правый</option>
    </select></label>
    <label class="check">Ход <input type="range" id="rngThrottle" min="0" max="1" step="0.05" value="0"></label>
    <label class="check">Руль <input type="range" id="rngRudder" min="-1" max="1" step="0.1" value="0"></label>
    <label class="check">Угол <input type="range" id="rngElev" min="5" max="70" step="1" value="35"></label>
    <label class="check">Азимут <input type="range" id="rngAz" min="-60" max="60" step="5" value="0"></label>
    <label class="check">Сила <input type="range" id="rngPower" min="8" max="30" step="1" value="18"></label>
    <button class="btn" id="btnFire">Выстрел</button>
    <button class="btn" id="btnShipReset">Сброс корабля</button>
    <button class="btn" id="btnTargetReset">Сброс мишени</button>
    <pre class="combat-readout" id="outCombat"></pre>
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
(document.getElementById("cbShip") as HTMLInputElement).onchange = (e) =>
  scene.combat.setVisible((e.target as HTMLInputElement).checked);
(document.getElementById("selSide") as HTMLSelectElement).onchange = (e) =>
  (scene.combat.fire.side = (e.target as HTMLSelectElement).value as "port" | "starboard");
(document.getElementById("rngThrottle") as HTMLInputElement).oninput = (e) =>
  scene.combat.setInput({ throttle: Number((e.target as HTMLInputElement).value) });
(document.getElementById("rngRudder") as HTMLInputElement).oninput = (e) =>
  scene.combat.setInput({ rudder: Number((e.target as HTMLInputElement).value) });
(document.getElementById("rngElev") as HTMLInputElement).oninput = (e) =>
  (scene.combat.fire.elevationDeg = Number((e.target as HTMLInputElement).value));
(document.getElementById("rngAz") as HTMLInputElement).oninput = (e) =>
  (scene.combat.fire.azimuthDeg = Number((e.target as HTMLInputElement).value));
(document.getElementById("rngPower") as HTMLInputElement).oninput = (e) =>
  (scene.combat.fire.power = Number((e.target as HTMLInputElement).value));
(document.getElementById("btnFire") as HTMLButtonElement).onclick = () => scene.combat.shoot();
(document.getElementById("btnShipReset") as HTMLButtonElement).onclick = () => {
  scene.combat.reset();
  (document.getElementById("rngThrottle") as HTMLInputElement).value = "0";
  (document.getElementById("rngRudder") as HTMLInputElement).value = "0";
  scene.combat.setInput({ throttle: 0, rudder: 0 });
};
(document.getElementById("btnTargetReset") as HTMLButtonElement).onclick = () => scene.combat.resetTarget();
const outCombat = document.getElementById("outCombat") as HTMLElement;
setInterval(() => {
  outCombat.textContent = scene.combat.readout();
}, 150);
window.addEventListener("keydown", (e) => {
  if (e.code === "Space" && e.target === document.body) {
    e.preventDefault();
    scene.combat.shoot();
  }
});
(document.getElementById("selTime") as HTMLSelectElement).onchange = (e) =>
  scene.setSky({ time: (e.target as HTMLSelectElement).value as TimeMode });

setInterval(() => {
  const s = scene.stats;
  const pct = Math.round((s.buildable / s.total) * 100);
  statsEl.innerHTML = `FPS <b>${s.fps.toFixed(0)}</b> · мешей ${s.meshes} · вершин ${s.vertices} · draw calls ${s.drawCalls}<br>
    клеток под застройку <b>${s.buildable}</b> из ${s.total} (${pct}%)`;
}, 400);

(window as unknown as { __scene: PreviewScene }).__scene = scene;
