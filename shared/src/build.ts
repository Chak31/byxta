export interface Cell {
  i: number;
  j: number;
}

export function cellAt(x: number, z: number, size: number): Cell | null {
  const half = size / 2;
  const i = Math.floor(x + half);
  const j = Math.floor(z + half);
  if (i < 0 || j < 0 || i >= size || j >= size) return null;
  return { i, j };
}

export function cellKey(c: Cell): string {
  return `${c.i},${c.j}`;
}
