import { renderToStaticMarkup } from "react-dom/server";
import { expect, test } from "vitest";
import { DataTable } from "./DataTable";
import { Tooltip } from "./Tooltip";

type Row = { name: string };

test("pressable rows are one tab stop, named, and a tooltip on a value is no control", () => {
  const html = renderToStaticMarkup(
    <Tooltip.Provider>
      <DataTable<Row>
        columns={[
          {
            id: "name",
            cell: ({ row }) => (
              <Tooltip>
                <Tooltip.Trigger asChild>
                  <span>{row.original.name}</span>
                </Tooltip.Trigger>
                <Tooltip.Content>Why</Tooltip.Content>
              </Tooltip>
            ),
          },
        ]}
        data={[{ name: "Scotland" }, { name: "England" }, { name: "Wales" }]}
        onRow={{ press: () => {}, label: (row) => `${row.name}, income 69` }}
      />
    </Tooltip.Provider>,
  );
  const rows = [...html.matchAll(/<tr [^>]*tabindex="(-?\d)"[^>]*>/g)];
  expect(rows.map((x) => x[1])).toEqual(["0", "-1", "-1"]);
  expect(rows[0][0]).toContain('aria-label="Scotland, income 69"');
  // A press on the value reaches the row: nothing in a cell takes it
  const body = html.slice(html.indexOf("<tbody"));
  expect(body).not.toMatch(/<(a|button|input|select|textarea|label)\b|role="button"/);
  expect(body).toContain('data-state="closed"');
});
