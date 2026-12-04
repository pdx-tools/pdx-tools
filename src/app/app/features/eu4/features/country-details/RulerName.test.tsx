import { renderToStaticMarkup } from "react-dom/server";
import { expect, it } from "vitest";
import { RulerName } from "./RulerName";

const text = (element: React.ReactElement) =>
  renderToStaticMarkup(element)
    .replace(/<[^>]*>/g, "")
    .replace(/\s+/g, " ")
    .trim();

it("names a regency council and marks other regents", () => {
  const regent = { kind: "regent", estate: undefined } as const;
  expect(text(<RulerName name="" dynasty="Vukcic" regency={regent} />)).toBe("Regency Council");
  expect(text(<RulerName name="(Regency Council)" regency={regent} />)).toBe("Regency Council");
  expect(text(<RulerName name="Native Council" regency={regent} />)).toBe("Native Council REGENT");
  expect(text(<RulerName name="Enguerrand" regency={{ kind: "regent", estate: "nobles" }} />)).toBe(
    "Enguerrand REGENT (NOBLES)",
  );
  expect(text(<RulerName name="Anna" regency={{ kind: "consort" }} />)).toBe("Anna CONSORT REGENT");
  expect(text(<RulerName name="" />)).toBe("");
});
