import { describe, expect, it } from "vitest";
import { renderPanel, type PanelState } from "../src/app/buildPanel";

/*
 * Вкладка «Флот»: проверяем то, что легко сломать незаметно — кнопки заказа и отмены
 * должны быть в разметке с правильными data-атрибутами, потому что обработчики
 * в main.ts ищут именно их.
 */

const base = (over: Partial<PanelState>): PanelState =>
  ({
    open: true,
    tab: "fleet",
    category: "all",
    items: [],
    research: null,
    fleet: null,
    problem: null,
    held: null,
    decor: [],
    resources: { wood: 1000, cloth: 1000, metal: 1000, provisions: 1000, gold: 1000 },
    gold: 1000,
    dubloons: 0,
    storageLimit: 600,
    storageBought: 0,
    builders: { used: 0, total: 3 },
    townhallLevel: 3,
    selected: null,
    buildMode: false,
    islandId: "classic",
    noBuilders: false,
    nextFreeAt: null,
    building: null,
    ...over,
  }) as PanelState;

/**
 * Заглушка панели: renderPanel пишет в innerHTML и трогает dataset.
 * Полноценный DOM не нужен — проверяем только разметку.
 */
const host = () => {
  const el = {
    innerHTML: "",
    dataset: {} as DOMStringMap,
    querySelector: () => null,
    querySelectorAll: () => [],
  };
  return el as unknown as HTMLElement;
};

describe("вкладка «Флот»", () => {
  it("пока загрузка — без падения", () => {
    const el = host();
    renderPanel(el, base({ fleet: null }));
    expect(el.innerHTML).toContain("Флот");
  });

  it("сбой запроса не выглядит как вечная загрузка", () => {
    const el = host();
    renderPanel(el, base({ fleet: null, fleetError: "не удалось получить данные с сервера" }));
    expect(el.innerHTML).not.toContain("Флот загружается");
    expect(el.innerHTML).toContain("не удалось получить данные");
  });

  it("карточка шлюпа кликабельна, когда всё готово", () => {
    const el = host();
    renderPanel(
      el,
      base({
        fleet: { ships: [], build: null, limit: 2, hasShipyard: true, townhallLevel: 6 },
      }),
    );
    expect(el.innerHTML).toContain('data-ship="sloop"');
    expect(el.innerHTML).not.toContain('aria-disabled="true"');
  });

  it("без верфи карточка заблокирована", () => {
    const el = host();
    renderPanel(
      el,
      base({
        fleet: { ships: [], build: null, limit: 2, hasShipyard: false, townhallLevel: 6 },
      }),
    );
    expect(el.innerHTML).toContain('aria-disabled="true"');
  });

  it("текущий заказ: кнопка отмены с id заказа", () => {
    const el = host();
    renderPanel(
      el,
      base({
        fleet: {
          ships: [],
          build: { id: "build-1", kind: "sloop", finishesAt: new Date(Date.now() + 60000).toISOString() },
          limit: 2,
          hasShipyard: true,
          townhallLevel: 6,
        },
      }),
    );
    expect(el.innerHTML).toContain('data-cancel-build="build-1"');
  });

  it("корабль в списке: имя, прочность, состояние", () => {
    const el = host();
    renderPanel(
      el,
      base({
        fleet: {
          ships: [{ id: "s1", kind: "sloop", name: null, status: "docked", hp: 100, cargo: 0 }],
          build: null,
          limit: 2,
          hasShipyard: true,
          townhallLevel: 6,
        },
      }),
    );
    expect(el.innerHTML).toContain("прочность 100/100");
    expect(el.innerHTML).toContain("в порту");
  });

  it("ошибка загрузки даёт кнопку повтора", () => {
    const el = host();
    renderPanel(el, base({ fleet: null, fleetError: "сервер не ответил за 8 секунд" }));
    expect(el.innerHTML).toContain("data-fleet-retry");
  });
});
