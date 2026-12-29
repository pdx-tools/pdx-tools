import { renderToStaticMarkup } from "react-dom/server";
import { MemoryRouter } from "react-router";
import { expect, it } from "vitest";
import { ErrorDisplay } from "./ErrorDisplay";

const page = (message: string) =>
  renderToStaticMarkup(
    <MemoryRouter>
      <ErrorDisplay title="Failed to load saves" error={new Error(message)} />
    </MemoryRouter>,
  );

it("offers a reload only for code that did not load", () => {
  const removed = page("Failed to fetch dynamically imported module: /assets/Eu5Ui-a.js");
  expect(removed).toContain("Reload</button>");
  expect(removed).not.toContain("Failed to load saves");

  const serverError = page("failed to fetch (500): database is down");
  expect(serverError).toContain("Failed to load saves");
  expect(serverError).not.toContain("Reload");
});
