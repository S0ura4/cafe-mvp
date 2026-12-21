import { expect, it } from "vitest";
import { encode } from "./escpos";

it("starts with init, ends with a cut, and keeps ASCII text", () => {
  const b = encode("KOT 0005", "2 × Buff momo\nNOTE: less spicy");
  expect([...b.subarray(0, 2)]).toEqual([0x1b, 0x40]);
  expect([...b.subarray(-4)]).toEqual([0x1d, 0x56, 0x41, 0x00]);
  expect(b.toString("latin1")).toContain("2 x Buff momo");
  expect(b.toString("latin1")).toContain("NOTE: less spicy");
});
it("repeats for several copies", () => expect(encode("A", "b", { copies: 2 }).length).toBe(encode("A", "b").length * 2));
