import { expect, it } from "vitest";

export const check = (name: string, ok: boolean, detail = "") => {
  it(name, () => {
    expect(ok, detail || name).toBe(true);
  });
};
