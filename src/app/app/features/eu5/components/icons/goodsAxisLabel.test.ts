import { describe, expect, it } from "vitest";
import { goodsAxisLabel } from "./goodsAxisLabel";

describe("goodsAxisLabel", () => {
  it("puts each category's own icon before its name, with room held before the atlas loads", () => {
    const label = goodsAxisLabel(null, ["wine", "fish"]);
    expect(label.formatter("Fish", 1)).toBe("{g1|}{name|Fish}");
    expect(label.rich.g1).toEqual({ width: 16, height: 16 });
  });
});
