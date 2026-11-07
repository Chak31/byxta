import { check } from "./check";
import { getIsland } from "../src/island";
import { footprintCells, Layout, type Rotation } from "../src/placement";
import type { BuildingShape } from "../src/buildingKinds";

/*
 * Раскладка: занятость клеток, перенос, границы острова.
 * Форма передаётся явно — неявного размера по умолчанию больше нет,
 * потому что он молча менялся вслед за конфигом зданий.
 */

const SIZE = 40;
const spec = getIsland("classic");
const key = (cells: { i: number; j: number }[]) => cells.map((c) => `${c.i},${c.j}`).join(" ");

/** Две клетки вдоль поворота — форма по умолчанию для этих проверок. */
const PAIR: BuildingShape = { along: 2, across: 1 };

check("rot 0 footprint runs along +i", key(footprintCells({ i: 20, j: 20 }, 0, PAIR)) === "20,20 21,20");
check("rot 1 footprint runs along +j", key(footprintCells({ i: 20, j: 20 }, 1, PAIR)) === "20,20 20,21");
check("rot 2 footprint runs along -i", key(footprintCells({ i: 20, j: 20 }, 2, PAIR)) === "20,20 19,20");
check("rot 3 footprint runs along -j", key(footprintCells({ i: 20, j: 20 }, 3, PAIR)) === "20,20 20,19");

{
  const layout = new Layout();
  const id = layout.place({ i: 20, j: 20 }, 0, SIZE, spec, PAIR);
  check("place on buildable land", id !== null);
  check("overlap refused", layout.place({ i: 21, j: 20 }, 1, SIZE, spec, PAIR) === null);
  check("adjacent without overlap allowed", layout.place({ i: 22, j: 20 }, 0, SIZE, spec, PAIR) !== null);
  check("water refused", layout.place({ i: 0, j: 0 }, 0, SIZE, spec, PAIR) === null);
  check("out of bounds refused", layout.place({ i: 39, j: 20 }, 0, SIZE, spec, PAIR) === null);
  check("rotated into water refused", layout.place({ i: 20, j: 0 }, 1, SIZE, spec, PAIR) === null);

  check("move onto own cells allowed", layout.move(id!, { i: 20, j: 20 }, 1, SIZE, spec));
  check(
    "moved footprint recorded",
    key(footprintCells(layout.get(id!)!.anchor, layout.get(id!)!.rot, layout.get(id!)!.shape)) === "20,20 20,21",
  );
  check("old cell freed after move", layout.place({ i: 21, j: 20 }, 3, SIZE, spec, PAIR) !== null);
  check("move onto occupied refused", !layout.move(id!, { i: 22, j: 20 }, 0, SIZE, spec));
  check(
    "refused move keeps building in place",
    key(footprintCells(layout.get(id!)!.anchor, layout.get(id!)!.rot, layout.get(id!)!.shape)) === "20,20 20,21",
  );

  layout.remove(id!);
  check("remove frees its cells", layout.place({ i: 20, j: 21 }, 0, SIZE, spec, PAIR) !== null);
  layout.clear();
  check("clear empties the layout", layout.list().length === 0);
}

{
  const layout = new Layout();
  const rots: Rotation[] = [0, 1, 2, 3];
  for (const r of rots) {
    const id = layout.place({ i: 20, j: 20 }, r, SIZE, spec, PAIR);
    check(`rotation ${r} places on open land`, id !== null);
    layout.clear();
  }
}

// --- форма хранится в самой постройке ---

{
  const layout = new Layout();
  const big: BuildingShape = { along: 3, across: 3 };
  const id = layout.place({ i: 18, j: 18 }, 0, SIZE, spec, big)!;
  check("большая форма запоминается", layout.get(id)!.shape.along === 3);
  // Перенос не должен менять размер: он берётся у постройки, а не из аргументов.
  check("перенос сохраняет форму", layout.move(id, { i: 20, j: 20 }, 0, SIZE, spec));
  check("после переноса форма прежняя", layout.get(id)!.shape.along === 3);
  check("после переноса занято девять клеток",
    layout.place({ i: 22, j: 22 }, 0, SIZE, spec, { along: 1, across: 1 }) === null);
}
