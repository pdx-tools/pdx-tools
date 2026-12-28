import { renderToStaticMarkup } from "react-dom/server";
import { expect, it, vi } from "vitest";
import { HistoryPicker } from "./HistoryPicker";

it("renders trigger button and disables when no items exist", () => {
  const active = renderToStaticMarkup(
    <HistoryPicker
      label="Compare markets"
      trigger="Markets (2)"
      searchPlaceholder="Search markets..."
      items={[
        { id: 1, name: "Paris" },
        { id: 2, name: "Lübeck" },
      ]}
      selected={[1, 2]}
      limit={6}
      onChange={vi.fn()}
    />,
  );
  expect(active).toContain('aria-label="Compare markets"');
  expect(active).toContain("Markets (2)");
  expect(active).not.toContain("disabled");

  const empty = renderToStaticMarkup(
    <HistoryPicker
      label="Compare markets"
      trigger="Markets"
      searchPlaceholder="Search markets..."
      items={[]}
      selected={[]}
      limit={6}
      onChange={vi.fn()}
    />,
  );
  expect(empty).toContain("disabled");
});
