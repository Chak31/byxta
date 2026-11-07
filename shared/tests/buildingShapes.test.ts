import { check } from "./check";
import { getIsland } from "../src/island";
import { footprintCells, Layout, type Rotation } from "../src/placement";
import { BUILDING_SHAPES, BUILDING_KINDS, shapeCells, shapeOf } from "../src/buildingKinds";

/*
 * Размеры построек. До этого размер был один на все виды — две клетки
 * вдоль поворота, поэтому башня занимала столько же места, сколько дом.
 */

const SIZE = 40;
const spec = getIsland("classic");
const key = (cells: { i: number; j: number }[]) =>
  cells
    .map((c) => `${c.i},${c.j}`)
    .sort()
    .join(" ");

const house = BUILDING_SHAPES.house;
const dock = BUILDING_SHAPES.dock;
const tower = BUILDING_SHAPES.tower;
const warehouse = BUILDING_SHAPES.warehouse;

check("дом занимает 2 клетки", shapeCells(house) === 2);
check("причал занимает 3 клетки", shapeCells(dock) === 3);
check("башня занимает 1 клетку", shapeCells(tower) === 1);
check("склад занимает 4 клетки", shapeCells(warehouse) === 4);
check("у каждого вида есть форма", BUILDING_KINDS.every((k) => BUILDING_SHAPES[k] !== undefined));
check("неизвестный вид считается домом", shapeOf("castle").along === house.along);

// --- форма по повороту ---
{
  const anchor = { i: 20, j: 20 };
  check("башня: одна клетка при любом повороте",
    [0, 1, 2, 3].every((r) => footprintCells(anchor, r as Rotation, tower).length === 1));

  check("дом вдоль +i", key(footprintCells(anchor, 0, house)) === key([{ i: 20, j: 20 }, { i: 21, j: 20 }]));
  check("дом вдоль +j", key(footprintCells(anchor, 1, house)) === key([{ i: 20, j: 20 }, { i: 20, j: 21 }]));

  // Причал: три клетки в линию.
  check("причал вдоль +i — три клетки",
    key(footprintCells(anchor, 0, dock)) === key([{ i: 20, j: 20 }, { i: 21, j: 20 }, { i: 22, j: 20 }]));
  check("причал вдоль +j — три клетки",
    key(footprintCells(anchor, 1, dock)) === key([{ i: 20, j: 20 }, { i: 20, j: 21 }, { i: 20, j: 22 }]));

  // Склад: квадрат 2x2, поворот его не меняет по площади, но меняет состав клеток.
  check("склад — четыре клетки", footprintCells(anchor, 0, warehouse).length === 4);
  check("склад занимает квадрат 2x2",
    key(footprintCells(anchor, 0, warehouse)) === key([
      { i: 20, j: 20 }, { i: 21, j: 20 }, { i: 20, j: 21 }, { i: 21, j: 21 },
    ]));
  // Якорь всегда угол склада, поэтому при повороте квадрат 2x2 смещается,
  // но остаётся квадратом: те же четыре клетки, другая сторона от якоря.
  const square1 = footprintCells(anchor, 1, warehouse);
  check("склад при повороте остаётся квадратом 2x2", square1.length === 4);
  check("склад при повороте встаёт по другую сторону от якоря",
    key(square1) === key([
      { i: 20, j: 20 }, { i: 19, j: 20 }, { i: 20, j: 21 }, { i: 19, j: 21 },
    ]));
}

// --- раскладка: форма влияет на проверку ---
{
  const layout = new Layout();
  const towerId = layout.place({ i: 20, j: 20 }, 0, SIZE, spec, tower);
  check("башня ставится", towerId !== null);
  // Раньше дом занимал две клетки, и соседняя была бы занята. Теперь башня — одна.
  check("рядом с башней можно поставить дом",
    layout.place({ i: 21, j: 20 }, 0, SIZE, spec, house) !== null);

  const layout2 = new Layout();
  check("причал ставится", layout2.place({ i: 20, j: 20 }, 0, SIZE, spec, dock) !== null);
  check("третья клетка причала занята",
    layout2.place({ i: 22, j: 20 }, 0, SIZE, spec, tower) === null);
  check("четвёртая клетка причала свободна",
    layout2.place({ i: 23, j: 20 }, 0, SIZE, spec, tower) !== null);

  const layout3 = new Layout();
  check("склад ставится", layout3.place({ i: 20, j: 20 }, 0, SIZE, spec, warehouse) !== null);
  check("склад занимает диагональную клетку",
    layout3.place({ i: 21, j: 21 }, 0, SIZE, spec, tower) === null);

  // У воды: длинный причал может не влезть там, где башня влезает.
  const layout4 = new Layout();
  const id = layout4.place({ i: 20, j: 20 }, 0, SIZE, spec, dock);
  check("причал переносится целиком", layout4.move(id!, { i: 22, j: 22 }, 0, SIZE, spec));
  check("после переноса причал занимает три клетки",
    key(footprintCells(layout4.get(id!)!.anchor, layout4.get(id!)!.rot, layout4.get(id!)!.shape)).length > 0 &&
    footprintCells(layout4.get(id!)!.anchor, layout4.get(id!)!.rot, layout4.get(id!)!.shape).length === 3);
  check("форма сохраняется при переносе", layout4.get(id!)!.shape.along === dock.along);
  check("первая клетка освободилась",
    layout4.place({ i: 20, j: 20 }, 0, SIZE, spec, tower) !== null);
}

// --- удаление освобождает все клетки формы ---
{
  const layout = new Layout();
  const id = layout.place({ i: 20, j: 20 }, 0, SIZE, spec, warehouse);
  layout.remove(id!);
  check("после удаления склада свободны все четыре клетки",
    layout.place({ i: 20, j: 20 }, 0, SIZE, spec, tower) !== null &&
    layout.place({ i: 21, j: 21 }, 0, SIZE, spec, tower) !== null);
}
