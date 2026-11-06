import { check } from "./check";
import { getIsland } from "../src/island";
import { footprintCells, Layout, type Rotation } from "../src/placement";


const SIZE = 40;
const spec = getIsland("classic");
const key = (cells: { i: number; j: number }[]) => cells.map((c) => `${c.i},${c.j}`).join(" ");

check("rot 0 footprint runs along +i", key(footprintCells({ i: 20, j: 20 }, 0)) === "20,20 21,20");
check("rot 1 footprint runs along +j", key(footprintCells({ i: 20, j: 20 }, 1)) === "20,20 20,21");
check("rot 2 footprint runs along -i", key(footprintCells({ i: 20, j: 20 }, 2)) === "20,20 19,20");
check("rot 3 footprint runs along -j", key(footprintCells({ i: 20, j: 20 }, 3)) === "20,20 20,19");

{
  const layout = new Layout();
  const id = layout.place({ i: 20, j: 20 }, 0, SIZE, spec);
  check("place on buildable land", id !== null);
  check("overlap refused", layout.place({ i: 21, j: 20 }, 1, SIZE, spec) === null);
  check("adjacent without overlap allowed", layout.place({ i: 22, j: 20 }, 0, SIZE, spec) !== null);
  check("water refused", layout.place({ i: 0, j: 0 }, 0, SIZE, spec) === null);
  check("out of bounds refused", layout.place({ i: 39, j: 20 }, 0, SIZE, spec) === null);
  check("rotated into water refused", layout.place({ i: 20, j: 0 }, 1, SIZE, spec) === null);

  check("move onto own cells allowed", layout.move(id!, { i: 20, j: 20 }, 1, SIZE, spec));
  check("moved footprint recorded", key(footprintCells(layout.get(id!)!.anchor, layout.get(id!)!.rot)) === "20,20 20,21");
  check("old cell freed after move", layout.place({ i: 21, j: 20 }, 3, SIZE, spec) !== null);
  check("move onto occupied refused", !layout.move(id!, { i: 22, j: 20 }, 0, SIZE, spec));
  check("refused move keeps building in place", key(footprintCells(layout.get(id!)!.anchor, layout.get(id!)!.rot)) === "20,20 20,21");

  layout.remove(id!);
  check("remove frees its cells", layout.place({ i: 20, j: 21 }, 0, SIZE, spec) !== null);
  layout.clear();
  check("clear empties the layout", layout.list().length === 0);
}

{
  const layout = new Layout();
  const rots: Rotation[] = [0, 1, 2, 3];
  for (const r of rots) {
    const id = layout.place({ i: 20, j: 20 }, r, SIZE, spec);
    check(`rotation ${r} places on open land`, id !== null);
    layout.clear();
  }
}

