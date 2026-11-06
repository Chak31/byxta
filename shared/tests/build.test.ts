import { check } from "./check";
import { cellAt, cellKey } from "../src/build";


const SIZE = 40;

check("cell at centre", JSON.stringify(cellAt(0, 0, SIZE)) === JSON.stringify({ i: 20, j: 20 }));
check("cell at corner edge", JSON.stringify(cellAt(-20, -20, SIZE)) === JSON.stringify({ i: 0, j: 0 }));
check("cell outside map is null", cellAt(20.5, 0, SIZE) === null && cellAt(0, -21, SIZE) === null);
check("cell key format", cellKey({ i: 3, j: 7 }) === "3,7");

