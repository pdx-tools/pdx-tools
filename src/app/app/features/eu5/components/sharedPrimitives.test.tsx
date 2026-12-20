import { renderToStaticMarkup } from "react-dom/server";
import { expect, test } from "vitest";
import { Select } from "@/components/Select";
import { Tabs } from "@/components/Tabs";
import { GameSelect } from "./Select";
import { GameTabs } from "./Tabs";

// One session can open saves of several games, which loads both sets of components.
test("EU5's select and tabs leave the ones of the other games as they are", () => {
  const trigger = renderToStaticMarkup(
    <Select>
      <Select.Trigger asChild>
        <button>Figure</button>
      </Select.Trigger>
    </Select>,
  );
  expect(trigger).toContain("Figure</button>");

  const gameTrigger = renderToStaticMarkup(
    <GameSelect>
      <GameSelect.Trigger>Market</GameSelect.Trigger>
    </GameSelect>,
  );
  expect(gameTrigger).toMatch(/Market<svg/);

  expect(Tabs.List).not.toBe(GameTabs.List);
});
