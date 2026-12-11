import { renderToStaticMarkup } from "react-dom/server";
import { expect, test } from "vitest";
import { StatPopover } from "./StatPopover";

test("what replaces a total settles its range, even 0", () => {
  const value = (replacement?: number) =>
    renderToStaticMarkup(
      <StatPopover
        stat="Expand infrastructure cost"
        subject="Andalusia"
        total={45}
        range={[43, 45]}
        load={() => Promise.reject(new Error("closed"))}
        adjustment={{ effect: "replace", value: replacement, onChange: () => {} }}
      />,
    ).replaceAll(/<[^>]*>/g, "");

  expect(value()).toBe("43–4543 to 45");
  expect(value(0)).toBe("Adjusted 0");
});
